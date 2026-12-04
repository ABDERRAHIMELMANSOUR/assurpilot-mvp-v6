// src/lib/whatsapp/azzur.ts
//
// WhatsApp -> AZZUR (ALM Santé): when a CLIENT writes on WhatsApp and the
// conversation has an adviser of a Santé ALM team, a fiche is created in AZZUR
// through the MER web service, filed under that adviser (their AZZUR id_user),
// with the WhatsApp provenance (id_prov=54, in the link).
//
// It reuses the call pipeline of src/lib/azzur.ts (same payload, same id_user
// rules, same journal azzur_sends) with its own:
//   - switch (setting:whatsappAzzurEnabled, OFF by default) — the master AZZUR
//     switch of /admin/azzur must be on too;
//   - link (whatsapp:azzur:SANTE_ALM in azzur_routes): the full MER URL with
//     id_prov and cle_ws, pasted by an administrator. The key never reaches the
//     code, the logs or the browser;
//   - fiche name: the client's WhatsApp profile name, else "Whatsapp Assurpilot".
//
// Rules (agreed 04/12):
//   - only a conversation the client started (not "Nouvelle conversation");
//   - only once it has an adviser (dispatching, call history, or an admin's assignment);
//   - only an adviser whose team is Santé ALM; Auto advisers create nothing for now;
//   - one fiche per conversation (wa_conversations.azzurSentAt), never resent automatically.
// Nothing here can slow down or break the webhook: it runs after the answer (waitUntil)
// and never throws.
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { formatParisDate, pushCallToAzzur, redactSecrets, type AzzurCallEvent } from "@/lib/azzur";
import { allowedHosts, describeUrl, parseRouteValue, resolveEndpoint, routeKeyFor } from "@/lib/azzurRouting";

const ENABLED_KEY = "setting:whatsappAzzurEnabled";
const LINK_KEY = "whatsapp:azzur:SANTE_ALM";
/** Route name written in the AZZUR journal for these fiches. */
export const WA_AZZUR_ROUTE = "WHATSAPP_SANTE_ALM";
export const WA_AZZUR_FALLBACK_NAME = "Whatsapp Assurpilot";

export type WaAzzurSettings = { enabled: boolean; link: string | null };

export async function loadWaAzzurSettings(): Promise<WaAzzurSettings> {
  const rows = await prisma.azzurRoute.findMany({ where: { key: { in: [ENABLED_KEY, LINK_KEY] } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.url ?? "";
  return { enabled: get(ENABLED_KEY) === "true", link: get(LINK_KEY).trim() || null };
}

export async function saveWaAzzurEnabled(enabled: boolean, by: string): Promise<void> {
  const url = enabled ? "true" : "false";
  await prisma.azzurRoute.upsert({ where: { key: ENABLED_KEY }, create: { key: ENABLED_KEY, url, updatedById: by }, update: { url, updatedById: by } });
}

/** Validates and stores the MER link (empty = remove). Returns what may be shown of it. */
export async function saveWaAzzurLink(raw: string, by: string): Promise<string | null> {
  const value = raw.trim();
  if (!value) {
    await prisma.azzurRoute.deleteMany({ where: { key: LINK_KEY } });
    return null;
  }
  const parsed = parseRouteValue(value, allowedHosts());
  if (!parsed.ok) throw new Error(parsed.error);
  const ep = resolveEndpoint("SANTE_ALM", { SANTE_ALM: parsed.value });
  if (ep.kind !== "mer" || !ep.url) throw new Error("Lien AZZUR MER attendu : https://www.gestfiches.com/…/ws/index.php?ws=mer&id_prov=…&cle_ws=…");
  await prisma.azzurRoute.upsert({ where: { key: LINK_KEY }, create: { key: LINK_KEY, url: parsed.value, updatedById: by }, update: { url: parsed.value, updatedById: by } });
  return describeUrl(ep.url);
}

/** Host, path and id_prov of the stored link: never the key. */
export function describeLink(link: string | null): string | null {
  if (!link) return null;
  try {
    return describeUrl(new URL(link));
  } catch {
    return "lien invalide";
  }
}

/**
 * The client's WhatsApp profile name as AZZUR nom / prénom ("Jean Dupont" -> prénom Jean,
 * nom Dupont), or "Whatsapp Assurpilot" when there is no usable name (emojis only, empty...).
 */
export function ficheName(profileName: string): { nom: string; prenom: string } {
  const clean = profileName
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}' -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = clean.split(" ").filter((w) => /\p{L}/u.test(w));
  if (!words.length) return { nom: WA_AZZUR_FALLBACK_NAME, prenom: "" };
  if (words.length === 1) return { nom: words[0], prenom: "" };
  return { prenom: words[0], nom: words.slice(1).join(" ") };
}

/** The fiche comment: source, date and the start of the client's first message (255 characters max). */
export function ficheObservation(at: Date, firstMessage: string): string {
  const head = `WhatsApp du ${formatParisDate(at)} (Assurpilot)`;
  const tail = " - date de naissance et CP fictifs";
  const room = 255 - head.length - tail.length - 6;
  const text = firstMessage.replace(/\s+/g, " ").trim();
  if (!text || room < 10) return (head + tail).slice(0, 255);
  const excerpt = text.length > room ? text.slice(0, room - 1) + "…" : text;
  return `${head} : « ${excerpt} »${tail}`.slice(0, 255);
}

type ConvForAzzur = {
  id: string;
  waId: string;
  clientName: string;
  ownerUserId: string | null;
  initiatedById: string | null;
  lastInboundAt: Date | null;
  azzurSentAt: Date | null;
};

/** Why this conversation does not (yet) get a fiche, or null when it should. */
export function whyNoFiche(conv: ConvForAzzur, ownerTeam: string | null | undefined): string | null {
  if (conv.azzurSentAt) return "fiche déjà traitée";
  if (conv.initiatedById) return "conversation lancée par un conseiller";
  if (!conv.lastInboundAt) return "le client n'a pas encore écrit";
  if (!conv.ownerUserId) return "pas encore de conseiller";
  if (routeKeyFor(ownerTeam ?? null, null) !== "SANTE_ALM") return "conseiller hors équipe Santé ALM";
  return null;
}

async function mark(id: string, data: { azzurSentAt?: Date | null; azzurOutcome: string | null; azzurFicheId?: string | null; azzurDetail?: string | null }) {
  await prisma.waConversation.update({ where: { id }, data });
}

/** Creates the AZZUR fiche of one conversation if every rule allows it. Never throws. */
export async function pushConversationToAzzur(conversationId: string): Promise<void> {
  try {
    const settings = await loadWaAzzurSettings();
    if (!settings.enabled || !settings.link) return;

    const conv = await prisma.waConversation.findUnique({
      where: { id: conversationId },
      include: { owner: { select: { id: true, email: true, nom: true, prenom: true, isActive: true, team: { select: { nom: true } } } } },
    });
    if (!conv || !conv.owner?.isActive) return;
    if (whyNoFiche(conv, conv.owner.team?.nom)) return;

    // Claim it: two webhooks (or a webhook and an assignment) must not create two fiches.
    const claimed = await prisma.waConversation.updateMany({
      where: { id: conv.id, azzurSentAt: null },
      data: { azzurSentAt: new Date(), azzurOutcome: "pending", azzurFicheId: null, azzurDetail: null },
    });
    if (claimed.count === 0) return;

    const { loadEffectiveConfig } = await import("@/lib/azzurRoutesStore");
    const { config } = await loadEffectiveConfig();
    if (!config.ready) {
      // The master AZZUR switch is off: nothing sent, the conversation stays eligible.
      await mark(conv.id, { azzurSentAt: null, azzurOutcome: "skipped", azzurDetail: "intégration AZZUR désactivée (/admin/azzur)" });
      return;
    }

    const first = await prisma.waMessage.findFirst({
      where: { conversationId: conv.id, direction: "IN" },
      orderBy: { createdAt: "asc" },
      select: { body: true, createdAt: true },
    });
    const at = first?.createdAt ?? conv.lastInboundAt ?? new Date();
    const name = ficheName(conv.clientName);
    const event: AzzurCallEvent = {
      reference: `wa:${conv.id}`,
      callerNumber: conv.waId,
      startedAt: at,
      isMissed: false,
      lineLabel: null,
      conseiller: { id: conv.owner.id, email: conv.owner.email, nom: conv.owner.nom, prenom: conv.owner.prenom },
      teamName: conv.owner.team?.nom ?? null,
      externalId: conv.id.slice(-24),
      fiche: { ...name, observation: ficheObservation(at, first?.body ?? "") },
    };

    const result = await pushCallToAzzur(event, { config, routes: { SANTE_ALM: settings.link }, ignoreMaxAge: true });
    result.route = WA_AZZUR_ROUTE;
    const { recordAzzurSends } = await import("@/lib/azzurSendsStore");
    await recordAzzurSends([result]);

    await mark(conv.id, {
      // A skipped send (e.g. no usable number) leaves the conversation eligible.
      azzurSentAt: result.outcome === "skipped" ? null : new Date(),
      azzurOutcome: result.outcome,
      azzurFicheId: result.azzurFicheId ?? null,
      azzurDetail: result.detail.slice(0, 500),
    });
  } catch (error) {
    console.error(redactSecrets(`[whatsapp] azzur: ${error instanceof Error ? error.message : String(error)}`));
  }
}

/** Runs the pushes after the response (waitUntil); returns at once. */
export function scheduleWhatsAppAzzur(conversationIds: string[]): void {
  const ids = Array.from(new Set(conversationIds));
  if (!ids.length) return;
  const work = (async () => {
    for (const id of ids) await pushConversationToAzzur(id);
  })();
  try {
    waitUntil(work);
  } catch {
    // Outside a Vercel request (local dev): the promise still runs.
  }
}

/** Administrator's retry after a failure: forgets the previous attempt and tries again. */
export async function retryConversationAzzur(conversationId: string): Promise<void> {
  await prisma.waConversation.update({
    where: { id: conversationId },
    data: { azzurSentAt: null, azzurOutcome: null, azzurFicheId: null, azzurDetail: null },
  });
  await pushConversationToAzzur(conversationId);
}
