// src/lib/whatsapp/azzur.ts
//
// WhatsApp -> AZZUR: when a CLIENT writes on WhatsApp and the conversation has an
// adviser of the right pôle, a fiche is created in AZZUR through the MER web service,
// filed under that adviser (their AZZUR id_user), with the provenance of the pôle's link.
//
// Routing is by WhatsApp number, pôle and entity, not tied to one number:
//   - each business number (Meta phone_number_id) belongs to a pôle: SANTE_ALM, AUTO_ALM,
//     SANTE_CPA or AUTO_CPA — a pôle's dedicated number (WHATSAPP_<PÔLE>_PHONE_NUMBER_ID) to
//     that pôle, the PRIMARY / BACKUP numbers by row whatsapp:pole:<phone_number_id> in
//     azzur_routes (none: Santé ALM, the first number in service);
//   - a conversation's pôle is the pôle of the number the client first wrote to;
//   - each pôle has its own MER link (row whatsapp:azzur:<PÔLE>: full URL with id_prov and
//     cle_ws, pasted by an administrator; the key never reaches the code, the logs or the
//     browser). A pôle without a link creates nothing;
//   - the adviser must belong to that pôle (team "Équipe sante ALM" for SANTE_ALM, ...).
// It reuses the call pipeline of src/lib/azzur.ts (same payload, same id_user rules, same
// journal azzur_sends, route WHATSAPP_<PÔLE>). One switch (setting:whatsappAzzurEnabled,
// OFF by default) covers every pôle, and the master AZZUR switch of /admin/azzur must be on.
//
// Rules (agreed 04/12):
//   - only a conversation the client started (not "Nouvelle conversation");
//   - only once it has an adviser (dispatching, call history, or an admin's assignment);
//   - only an adviser of the conversation's pôle;
//   - one fiche per conversation (wa_conversations.azzurSentAt), never resent automatically.
// A conversation that wrote while the switch was off, its pôle's link missing, or before it
// had an adviser of its pôle is listed on /admin/whatsapp/config ("Clients sans fiche
// AZZUR") with the reason, and an administrator can create the missing fiches from there.
// Nothing here can slow down or break the webhook: it runs after the answer (waitUntil)
// and never throws.
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { formatParisDate, pushCallToAzzur, redactSecrets, type AzzurCallEvent } from "@/lib/azzur";
import { numberForPhoneNumberId } from "@/lib/whatsapp/config";
import {
  ROUTE_KEYS, ROUTE_LABEL, allowedHosts, describeUrl, isRouteKey, parseRouteValue, resolveEndpoint, routeKeyFor, type RouteKey,
} from "@/lib/azzurRouting";

const ENABLED_KEY = "setting:whatsappAzzurEnabled";
const LINK_PREFIX = "whatsapp:azzur:";
const POLE_PREFIX = "whatsapp:pole:";
/** Pôle of a number nobody has set: the first WhatsApp number in service is Santé ALM. */
export const DEFAULT_POLE: RouteKey = "SANTE_ALM";
export const WA_AZZUR_FALLBACK_NAME = "Whatsapp Assurpilot";

/** Route name written in the AZZUR journal for a pôle's fiches. */
export function waAzzurRoute(pole: RouteKey): string {
  return `WHATSAPP_${pole}`;
}

export type WaAzzurSettings = {
  enabled: boolean;
  /** MER link of each pôle that has one. */
  links: Partial<Record<RouteKey, string>>;
  /** Pôle of each business number (phone_number_id) an administrator has set. */
  poles: Record<string, RouteKey>;
};

export async function loadWaAzzurSettings(): Promise<WaAzzurSettings> {
  const rows = await prisma.azzurRoute.findMany({
    where: { OR: [{ key: ENABLED_KEY }, { key: { startsWith: LINK_PREFIX } }, { key: { startsWith: POLE_PREFIX } }] },
  });
  const out: WaAzzurSettings = { enabled: false, links: {}, poles: {} };
  for (const r of rows) {
    if (r.key === ENABLED_KEY) out.enabled = r.url === "true";
    else if (r.key.startsWith(LINK_PREFIX)) {
      const pole = r.key.slice(LINK_PREFIX.length);
      if (isRouteKey(pole) && r.url.trim()) out.links[pole] = r.url.trim();
    } else {
      const id = r.key.slice(POLE_PREFIX.length);
      if (id && isRouteKey(r.url)) out.poles[id] = r.url;
    }
  }
  return out;
}

/**
 * The pôle of a business number: a pôle's dedicated number (WHATSAPP_<PÔLE>_PHONE_NUMBER_ID,
 * src/lib/whatsapp/config.ts) belongs to that pôle; otherwise the administrator's setting,
 * else Santé ALM.
 */
export function poleOfNumber(phoneNumberId: string | null | undefined, poles: Record<string, RouteKey>): RouteKey {
  const dedicated = numberForPhoneNumberId(phoneNumberId)?.pole;
  if (dedicated) return dedicated;
  return (phoneNumberId && poles[phoneNumberId]) || DEFAULT_POLE;
}

export async function saveWaAzzurEnabled(enabled: boolean, by: string): Promise<void> {
  const url = enabled ? "true" : "false";
  await prisma.azzurRoute.upsert({ where: { key: ENABLED_KEY }, create: { key: ENABLED_KEY, url, updatedById: by }, update: { url, updatedById: by } });
}

export async function saveNumberPole(phoneNumberId: string, pole: RouteKey, by: string): Promise<void> {
  const key = POLE_PREFIX + phoneNumberId;
  await prisma.azzurRoute.upsert({ where: { key }, create: { key, url: pole, updatedById: by }, update: { url: pole, updatedById: by } });
}

/** Validates and stores a pôle's MER link (empty = remove). Returns what may be shown of it. */
export async function saveWaAzzurLink(pole: RouteKey, raw: string, by: string): Promise<string | null> {
  const key = LINK_PREFIX + pole;
  const value = raw.trim();
  if (!value) {
    await prisma.azzurRoute.deleteMany({ where: { key } });
    return null;
  }
  const parsed = parseRouteValue(value, allowedHosts());
  if (!parsed.ok) throw new Error(parsed.error);
  const ep = resolveEndpoint(pole, { [pole]: parsed.value });
  if (ep.kind !== "mer" || !ep.url) throw new Error("Lien AZZUR MER attendu : https://www.gestfiches.com/…/ws/index.php?ws=mer&id_prov=…&cle_ws=…");
  await prisma.azzurRoute.upsert({ where: { key }, create: { key, url: parsed.value, updatedById: by }, update: { url: parsed.value, updatedById: by } });
  return describeUrl(ep.url);
}

/** Host, path and id_prov of a stored link: never the key. */
export function describeLink(link: string | null | undefined): string | null {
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
  createdAt: Date;
  ownerUserId: string | null;
  initiatedById: string | null;
  azzurSentAt: Date | null;
  azzurOutcome: string | null;
};

/** The client's first message: when, to which business number, and its text. */
export type FirstInbound = {
  at: Date;
  phoneNumberId: string;
  body: string;
  /** Our first message in the conversation (template of "Nouvelle conversation"...), if any. */
  firstOutAt: Date | null;
};

/** A "pending" claim older than this was cut off (the function stopped): it may be taken again. */
export const STALE_PENDING_MS = 10 * 60 * 1000;

/**
 * A client who answers an adviser's "Nouvelle conversation" does so after the conversation
 * was created. Meta's timestamps are whole seconds and its clock may differ slightly from
 * ours, hence the margin; nobody reads and answers a WhatsApp message within it.
 */
const CLIENT_FIRST_MARGIN_MS = 2_000;

/**
 * Did our message come before the client's first one? Our first message is the best
 * clue (its time is ours, to the millisecond); the conversation's creation time is
 * the fallback when it has none (its send was refused before being recorded).
 */
function startedByUs(conv: { createdAt: Date }, first: FirstInbound): boolean {
  if (first.firstOutAt) return first.firstOutAt.getTime() < first.at.getTime() + CLIENT_FIRST_MARGIN_MS;
  return first.at.getTime() > conv.createdAt.getTime() + CLIENT_FIRST_MARGIN_MS;
}

export function isStalePending(conv: { azzurOutcome: string | null; azzurSentAt: Date | null }, now = new Date()): boolean {
  return conv.azzurOutcome === "pending" && !!conv.azzurSentAt && now.getTime() - conv.azzurSentAt.getTime() > STALE_PENDING_MS;
}

/** The first inbound message of each conversation. */
export async function firstInboundOf(conversationIds: string[]): Promise<Map<string, FirstInbound>> {
  const out = new Map<string, FirstInbound>();
  if (!conversationIds.length) return out;
  const rows = await prisma.waMessage.findMany({
    where: { conversationId: { in: conversationIds }, direction: "IN" },
    orderBy: { createdAt: "asc" },
    distinct: ["conversationId"],
    select: { conversationId: true, createdAt: true, phoneNumberId: true, body: true },
  });
  const outs = await prisma.waMessage.groupBy({
    by: ["conversationId"],
    where: { conversationId: { in: conversationIds }, direction: "OUT" },
    _min: { createdAt: true },
  });
  const firstOut = new Map(outs.map((o) => [o.conversationId, o._min.createdAt]));
  for (const r of rows) {
    out.set(r.conversationId, { at: r.createdAt, phoneNumberId: r.phoneNumberId ?? "", body: r.body ?? "", firstOutAt: firstOut.get(r.conversationId) ?? null });
  }
  return out;
}

/**
 * Why this conversation does not (yet) get a fiche, or null when it should. `pole` is the
 * pôle of the number the client first wrote to.
 *
 * "Started by the adviser" means the conversation was created by "Nouvelle conversation"
 * before the client ever wrote. An adviser who later reaches a client who had already
 * written (e.g. from a Meta ad, once the 24 h window closed) does not change that.
 */
export function whyNoFiche(conv: ConvForAzzur, ownerTeam: string | null | undefined, first: FirstInbound | undefined, pole: RouteKey): string | null {
  if (conv.azzurSentAt && !isStalePending(conv)) return "fiche déjà traitée";
  if (!first) return "le client n'a pas encore écrit";
  if (conv.initiatedById && startedByUs(conv, first)) return "conversation lancée par un conseiller";
  if (!conv.ownerUserId) return "pas encore de conseiller";
  if (routeKeyFor(ownerTeam ?? null, null) !== pole) return `conseiller hors pôle ${ROUTE_LABEL[pole]}`;
  return null;
}

/** Why nothing can leave right now for a pôle, whatever the conversation. */
function blockedFor(settings: WaAzzurSettings, masterReady: boolean, pole: RouteKey): string | null {
  if (!settings.enabled) return "création des fiches WhatsApp désactivée";
  if (!settings.links[pole]) return `lien MER du pôle ${ROUTE_LABEL[pole]} non enregistré`;
  if (!masterReady) return "intégration AZZUR coupée (/admin/azzur)";
  return null;
}

async function mark(id: string, data: { azzurSentAt?: Date | null; azzurOutcome: string | null; azzurFicheId?: string | null; azzurDetail?: string | null }) {
  await prisma.waConversation.update({ where: { id }, data });
}

/** Creates the AZZUR fiche of one conversation if every rule allows it. Never throws. */
export async function pushConversationToAzzur(conversationId: string): Promise<void> {
  try {
    const settings = await loadWaAzzurSettings();
    if (!settings.enabled) return;

    const conv = await prisma.waConversation.findUnique({
      where: { id: conversationId },
      include: { owner: { select: { id: true, email: true, nom: true, prenom: true, isActive: true, team: { select: { nom: true } } } } },
    });
    if (!conv || !conv.owner?.isActive) return;
    const first = (await firstInboundOf([conv.id])).get(conv.id);
    const pole = poleOfNumber(first?.phoneNumberId, settings.poles);
    const link = settings.links[pole];
    if (!link) return;
    if (whyNoFiche(conv, conv.owner.team?.nom, first, pole)) return;

    // Claim it: two webhooks (or a webhook and an assignment) must not create two fiches.
    // A claim left "pending" by a stopped function may be taken again (AZZUR's phone
    // dedup answers DOUBLON if that first attempt did reach it).
    const claimed = await prisma.waConversation.updateMany({
      where: {
        id: conv.id,
        OR: [{ azzurSentAt: null }, { azzurOutcome: "pending", azzurSentAt: { lt: new Date(Date.now() - STALE_PENDING_MS) } }],
      },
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

    const at = first?.at ?? conv.lastInboundAt ?? new Date();
    const event: AzzurCallEvent = {
      reference: `wa:${conv.id}`,
      callerNumber: conv.waId,
      startedAt: at,
      isMissed: false,
      lineLabel: null,
      conseiller: { id: conv.owner.id, email: conv.owner.email, nom: conv.owner.nom, prenom: conv.owner.prenom },
      teamName: conv.owner.team?.nom ?? null,
      externalId: conv.id.slice(-24),
      fiche: { ...ficheName(conv.clientName), observation: ficheObservation(at, first?.body ?? "") },
    };

    const result = await pushCallToAzzur(event, { config, routes: { [pole]: link }, ignoreMaxAge: true });
    result.route = waAzzurRoute(pole);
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

export type WaitingConversation = {
  id: string;
  waId: string;
  clientName: string;
  lastInboundAt: Date | null;
  pole: RouteKey;
  owner: { id: string; nom: string; prenom: string; team: string | null } | null;
  outcome: string | null;
  detail: string | null;
  /** Why no fiche yet; null when it can be created now. */
  reason: string | null;
};

/** Days of client conversations the administrator's "missing fiches" list covers. */
export const WAITING_DAYS = 30;

/**
 * Client conversations of the last WAITING_DAYS days without an AZZUR fiche (never sent,
 * skipped, failed or cut off), with the reason. Conversations an adviser started are left
 * out: they never get a fiche.
 */
export async function listWaitingConversations(limit = 100): Promise<WaitingConversation[]> {
  const since = new Date(Date.now() - WAITING_DAYS * 24 * 3600 * 1000);
  const convs = await prisma.waConversation.findMany({
    where: {
      lastInboundAt: { gte: since },
      OR: [{ azzurOutcome: null }, { azzurOutcome: { in: ["skipped", "failed", "pending"] } }],
    },
    orderBy: { lastInboundAt: "desc" },
    take: limit,
    select: {
      id: true, waId: true, clientName: true, createdAt: true, lastInboundAt: true, ownerUserId: true, initiatedById: true,
      azzurSentAt: true, azzurOutcome: true, azzurDetail: true,
      owner: { select: { id: true, nom: true, prenom: true, isActive: true, team: { select: { nom: true } } } },
    },
  });
  const firsts = await firstInboundOf(convs.map((c) => c.id));
  const settings = await loadWaAzzurSettings();
  const { loadEffectiveConfig } = await import("@/lib/azzurRoutesStore");
  const { config } = await loadEffectiveConfig();
  const out: WaitingConversation[] = [];
  for (const c of convs) {
    const first = firsts.get(c.id);
    const pole = poleOfNumber(first?.phoneNumberId, settings.poles);
    // A failed or skipped attempt is not "done": the administrator may create it.
    const retryable = c.azzurOutcome === "failed" || c.azzurOutcome === "skipped";
    let reason = c.azzurOutcome === "pending" && !isStalePending(c)
      ? "envoi en cours"
      : whyNoFiche({ ...c, azzurSentAt: retryable ? null : c.azzurSentAt }, c.owner?.team?.nom, first, pole);
    if (reason === "conversation lancée par un conseiller" || reason === "le client n'a pas encore écrit") continue;
    if (!reason && c.owner && !c.owner.isActive) reason = "conseiller désactivé";
    out.push({
      id: c.id,
      waId: c.waId,
      clientName: c.clientName,
      lastInboundAt: c.lastInboundAt,
      pole,
      owner: c.owner ? { id: c.owner.id, nom: c.owner.nom, prenom: c.owner.prenom, team: c.owner.team?.nom ?? null } : null,
      outcome: c.azzurOutcome,
      detail: c.azzurDetail,
      reason: reason ?? blockedFor(settings, config.ready, pole),
    });
  }
  return out;
}

/** Creates the missing fiches that can be created now (administrator's catch-up). */
export async function catchUpWaitingFiches(max = 50): Promise<{ tried: number; sent: number; duplicate: number; failed: number; other: number }> {
  const ready = (await listWaitingConversations(200)).filter((c) => !c.reason).slice(0, max);
  const out = { tried: 0, sent: 0, duplicate: 0, failed: 0, other: 0 };
  for (const c of ready) {
    out.tried++;
    await retryConversationAzzur(c.id);
    const after = await prisma.waConversation.findUnique({ where: { id: c.id }, select: { azzurOutcome: true } });
    if (after?.azzurOutcome === "sent") out.sent++;
    else if (after?.azzurOutcome === "duplicate") out.duplicate++;
    else if (after?.azzurOutcome === "failed") out.failed++;
    else out.other++;
  }
  return out;
}

/** Administrator's retry after a failure: forgets the previous attempt and tries again. */
export async function retryConversationAzzur(conversationId: string): Promise<void> {
  await prisma.waConversation.update({
    where: { id: conversationId },
    data: { azzurSentAt: null, azzurOutcome: null, azzurFicheId: null, azzurDetail: null },
  });
  await pushConversationToAzzur(conversationId);
}

export { ROUTE_KEYS as WA_POLES };
