// src/lib/whatsapp/afterCall.ts
//
// Automatic WhatsApp message after an adviser qualifies a call (wording, mapping and pure
// guards: src/lib/whatsapp/afterCallRules.ts). Called by POST /api/calls/[id]/result once
// the qualification is saved; it runs after the response (waitUntil) and never throws, so it
// can not break the qualification, the import, Keyyo or anything else.
//
// For one call:
//   1. switch on (setting:whatsappAfterCallEnabled, OFF by default), this message ticked,
//      no emergency stop (WHATSAPP_AFTER_CALL_DISABLED=1);
//   2. one row in wa_after_call per call (callId unique): whoever inserts it sends, a second
//      qualification of the same call never sends again;
//   3. guards: adviser known, call < 48 h, French mobile, pôle with a WhatsApp number,
//      standard number known, Mon-Sat 8 h-20 h Paris; at most one automatic message per
//      client in 7 days; nothing if the WhatsApp conversation with this client had a message
//      in 7 days, is in the automatic welcome, or belongs to another adviser; the template
//      must be APPROVED in the sending number's WhatsApp Business Account;
//   4. the template leaves from the pôle's number, on behalf of the call's adviser, in a
//      conversation assigned to that adviser (created if needed, like "Nouvelle
//      conversation": no AZZUR fiche, no welcome);
//   5. NRP: the conversation is put in the welcome's "ASKED" step, so the client's tap on
//      [Par messages] / [RDV téléphonique] is handled by src/lib/whatsapp/welcome.ts
//      (slot asked, confirmed with the adviser's name and line), even when the welcome of
//      new clients is switched off.
import { waitUntil } from "@vercel/functions";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { routeKeyFor, ROUTE_KEYS, type RouteKey } from "@/lib/azzurRouting";
import { entityOfTeamName } from "@/lib/entity";
import { entityOfPole } from "@/lib/whatsapp/access";
import { DEFAULT_POLE } from "@/lib/whatsapp/azzur";
import { accessToken, poleNumber, sendingNumberForPole, templateLanguage, waNumber, type WaNumber } from "@/lib/whatsapp/config";
import { sendMessage } from "@/lib/whatsapp/graph";
import { preview, renderTemplate } from "@/lib/whatsapp/rules";
import { isOptedOut } from "@/lib/whatsapp/optout";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { fetchFromMeta } from "@/lib/whatsapp/templates";
import { formatAdviserPhone, isActiveWelcome } from "@/lib/whatsapp/welcomeRules";
import {
  AFTER_CALL_CLIENT_GAP_MS, AFTER_CALL_POLES, afterCallPoleActive, AFTER_CALL_KINDS, AFTER_CALL_RECENT_CONVERSATION_MS, AFTER_CALL_TEMPLATE,
  afterCallBlocker, afterCallKindFor, afterCallParams, afterCallTemplateBody, frenchMobileWaId, nationalOf,
  type AfterCallKind,
} from "@/lib/whatsapp/afterCallRules";

const ENABLED_KEY = "setting:whatsappAfterCallEnabled";
const KINDS_KEY = "setting:whatsappAfterCallKinds";
const STANDARD_PREFIX = "setting:whatsappAfterCallStandard:";

/** Marks a welcome journey started by the NRP message (wa_conversations.welcomeSource). */
export const AFTER_CALL_SOURCE = "AFTER_CALL";

/** WHATSAPP_AFTER_CALL_DISABLED=1 (or true): the emergency stop, whatever the switch says. */
export function afterCallKilled(): boolean {
  const v = (process.env.WHATSAPP_AFTER_CALL_DISABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export type AfterCallSettings = {
  enabled: boolean;
  kinds: AfterCallKind[];
  /** Standard number per pôle set by the administrator ("" = the line the client called). */
  standards: Partial<Record<RouteKey, string>>;
};

export async function loadAfterCallSettings(): Promise<AfterCallSettings> {
  const rows = await prisma.azzurRoute.findMany({ where: { key: { startsWith: "setting:whatsappAfterCall" } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.url ?? null;
  const rawKinds = get(KINDS_KEY);
  const kinds = rawKinds === null
    ? [...AFTER_CALL_KINDS]
    : AFTER_CALL_KINDS.filter((k) => rawKinds.split(",").map((s) => s.trim()).includes(k));
  const standards: Partial<Record<RouteKey, string>> = {};
  for (const pole of ROUTE_KEYS) {
    const v = get(STANDARD_PREFIX + pole);
    if (v) standards[pole] = v;
  }
  return { enabled: get(ENABLED_KEY) === "true", kinds, standards };
}

async function put(key: string, url: string, by: string) {
  await prisma.azzurRoute.upsert({ where: { key }, create: { key, url, updatedById: by }, update: { url, updatedById: by } });
}

export async function saveAfterCallSettings(
  patch: { enabled?: boolean; kinds?: AfterCallKind[]; standards?: Partial<Record<RouteKey, string>> },
  by: string
): Promise<void> {
  if (patch.enabled !== undefined) await put(ENABLED_KEY, patch.enabled ? "true" : "false", by);
  if (patch.kinds) await put(KINDS_KEY, patch.kinds.join(","), by);
  for (const [pole, value] of Object.entries(patch.standards ?? {})) {
    const v = formatAdviserPhone(value);
    if (v) await put(STANDARD_PREFIX + pole, v, by);
    else await prisma.azzurRoute.deleteMany({ where: { key: STANDARD_PREFIX + pole } });
  }
}

/** Switch on and not stopped: whether the NRP follow-up of the welcome may go on too. */
export async function afterCallActive(): Promise<boolean> {
  if (afterCallKilled()) return false;
  return (await loadAfterCallSettings()).enabled;
}

export { AFTER_CALL_POLES, afterCallPoleActive };

/** A pôle can send: its own number, or the main number for Santé ALM (the first in service). */
export function poleCanSend(pole: RouteKey | null): boolean {
  if (!pole || !afterCallPoleActive(pole)) return false;
  if (poleNumber(pole).configured) return true;
  return pole === DEFAULT_POLE && waNumber("PRIMARY").configured;
}

// ── Template status, read from Meta per WhatsApp Business Account (5 minutes) ──────────

type TemplateState = { status: string; body: string | null; language: string };
const templateCache = new Map<string, { at: number; list: Map<string, TemplateState> | null }>();
const TEMPLATE_CACHE_MS = 5 * 60 * 1000;

/** name -> status and body in this account, or null when Meta could not be asked. */
export async function afterCallTemplates(wabaId: string): Promise<Map<string, TemplateState> | null> {
  const hit = templateCache.get(wabaId);
  if (hit && hit.list && Date.now() - hit.at < TEMPLATE_CACHE_MS) return hit.list;
  const meta = await fetchFromMeta(wabaId);
  if (!meta) return null;
  const lang = templateLanguage();
  const out = new Map<string, TemplateState>();
  for (const name of Object.values(AFTER_CALL_TEMPLATE)) {
    const candidates = meta.filter((m) => m.name === name);
    const m = candidates.find((c) => c.language === lang) ?? candidates[0];
    if (!m) continue;
    out.set(name, {
      status: m.status ?? "",
      body: m.components?.find((c) => c.type === "BODY")?.text ?? null,
      language: m.language ?? lang,
    });
  }
  templateCache.set(wabaId, { at: Date.now(), list: out });
  return out;
}

// ── One call ─────────────────────────────────────────────────────────────────────────

async function finish(id: string, state: "SENT" | "SKIPPED" | "FAILED", detail: string | null, extra: Record<string, unknown> = {}) {
  await prisma.waAfterCall.update({ where: { id }, data: { state, detail: detail ? detail.slice(0, 300) : null, ...extra } });
}

async function runOne(callId: string, settings: AfterCallSettings): Promise<void> {
  const call = await prisma.call.findUnique({
    where: { id: callId },
    select: {
      id: true, callerNumber: true, startedAt: true, assignedUserId: true,
      result: { select: { resultat: true } },
      phoneLine: { select: { label: true, numeroMasque: true, team: { select: { nom: true } } } },
      assignedUser: { select: { id: true, prenom: true, nom: true, phoneNumber: true, team: { select: { nom: true } } } },
    },
  });
  if (!call?.result) return;
  const kind = afterCallKindFor(call.result.resultat);
  if (!kind || !settings.kinds.includes(kind)) return;

  const adviser = call.assignedUser;
  const adviserName = adviser ? `${adviser.prenom} ${adviser.nom}`.replace(/\s+/g, " ").trim() : "";
  // The client's pôle: the team of the line they called, else the adviser's team.
  const pole = routeKeyFor(call.phoneLine?.team?.nom ?? adviser?.team?.nom ?? null, call.phoneLine?.label ?? null);
  // CPA and any other pôle outside ALM: ignored silently (nothing written, nothing sent).
  if (!afterCallPoleActive(pole)) return;
  const standard = (pole && settings.standards[pole]) || formatAdviserPhone(call.phoneLine?.numeroMasque);
  const waId = frenchMobileWaId(call.callerNumber) ?? "";

  // The claim: one row per call, whoever inserts it goes on.
  let claim: { id: string };
  try {
    claim = await prisma.waAfterCall.create({
      data: { callId, kind, resultat: call.result.resultat, waId, adviserId: adviser?.id ?? null, pole, state: "PENDING" },
      select: { id: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
    throw error;
  }

  const blocker = afterCallBlocker({
    resultat: call.result.resultat, callStartedAt: call.startedAt, callerNumber: call.callerNumber,
    adviserId: adviser?.id ?? null, adviserName, pole, poleHasNumber: poleCanSend(pole), standard,
  });
  if (blocker || !adviser || !pole) return finish(claim.id, "SKIPPED", blocker ?? "conseiller ou pôle inconnu");
  // The conversation would belong to someone who may not open this company's WhatsApp.
  if (entityOfTeamName(adviser.team?.nom) !== entityOfPole(pole)) return finish(claim.id, "SKIPPED", `conseiller hors équipes ${entityOfPole(pole)}`);
  if (!accessToken()) return finish(claim.id, "SKIPPED", "WHATSAPP_ACCESS_TOKEN manquant");
  if (await isOptedOut(waId)) return finish(claim.id, "SKIPPED", "STOP du client");

  const since = new Date(Date.now() - AFTER_CALL_CLIENT_GAP_MS);
  const already = await prisma.waAfterCall.count({ where: { waId, state: "SENT", createdAt: { gte: since }, id: { not: claim.id } } });
  if (already) return finish(claim.id, "SKIPPED", "message automatique déjà envoyé à ce client ces 7 derniers jours");

  const existing = await prisma.waConversation.findUnique({
    where: { waId },
    select: { id: true, ownerUserId: true, lastMessageAt: true, welcomeState: true },
  });
  if (existing) {
    const messages = await prisma.waMessage.count({ where: { conversationId: existing.id } });
    if (messages > 0 && Date.now() - existing.lastMessageAt.getTime() < AFTER_CALL_RECENT_CONVERSATION_MS) {
      return finish(claim.id, "SKIPPED", "conversation WhatsApp active ces 7 derniers jours", { conversationId: existing.id });
    }
    if (isActiveWelcome(existing.welcomeState)) return finish(claim.id, "SKIPPED", "accueil automatique en cours", { conversationId: existing.id });
    if (existing.ownerUserId && existing.ownerUserId !== adviser.id) {
      return finish(claim.id, "SKIPPED", "conversation suivie par un autre conseiller", { conversationId: existing.id });
    }
  }

  const number: WaNumber = await sendingNumberForPole(pole);
  if (!number.configured) return finish(claim.id, "SKIPPED", `${number.label} : Phone Number ID non configuré`);
  const templates = await afterCallTemplates(number.wabaId);
  const templateName = AFTER_CALL_TEMPLATE[kind];
  const template = templates?.get(templateName);
  if (!templates) return finish(claim.id, "SKIPPED", "Meta injoignable : statut du modèle inconnu");
  if (template?.status !== "APPROVED") {
    return finish(claim.id, "SKIPPED", `modèle ${templateName} ${template ? `« ${template.status} »` : "absent"} sur ${number.label}`);
  }

  const params = afterCallParams(kind, { adviser: adviserName, adviserPhone: formatAdviserPhone(adviser.phoneNumber), standard });
  const body = renderTemplate(template.body ?? afterCallTemplateBody(kind, pole), params);
  const now = new Date();

  const conv = existing
    ? await prisma.waConversation.update({
        where: { id: existing.id },
        data: existing.ownerUserId ? {} : { ownerUserId: adviser.id, assignedAt: now, assignedById: null },
        select: { id: true },
      })
    : await prisma.waConversation.create({
        data: {
          waId, clientPhone: nationalOf(waId), ownerUserId: adviser.id, assignedAt: now, initiatedById: adviser.id,
          lastMessageAt: now, lastMessagePreview: preview(body),
        },
        select: { id: true },
      });

  const saved = await prisma.waMessage.create({
    data: {
      conversationId: conv.id, direction: "OUT", type: "template", body, templateName,
      templateLanguage: template.language, templateParams: params, phoneNumberId: number.phoneNumberId,
      status: "pending", autoStep: `after_call_${kind.toLowerCase()}`,
    },
    select: { id: true },
  });
  const result = await sendMessage(number.phoneNumberId, waId, { kind: "template", name: templateName, language: template.language, params });
  const sentAt = new Date();
  await prisma.waMessage.update({
    where: { id: saved.id },
    data: result.ok
      ? { waMessageId: result.waMessageId, status: "sent", statusAt: sentAt }
      : { status: "failed", statusAt: sentAt, errorCode: result.code, errorTitle: result.title },
  });
  await prisma.waConversation.update({
    where: { id: conv.id },
    data: {
      lastMessageAt: sentAt, lastMessagePreview: preview(body),
      // NRP: the client's answer to the buttons is handled by the welcome (welcome.ts).
      ...(result.ok && kind === "NRP"
        ? { welcomeState: "ASKED", welcomeAt: sentAt, welcomeDetail: "après appel NRP", welcomeSource: AFTER_CALL_SOURCE }
        : {}),
    },
  });
  // Contrat / Orientation: a later client message must not start the welcome of new clients.
  if (result.ok && kind !== "NRP") {
    await prisma.waConversation.updateMany({
      where: { id: conv.id, welcomeState: null },
      data: { welcomeState: "SKIPPED", welcomeAt: sentAt, welcomeDetail: "message après appel" },
    });
  }
  if (result.ok) await finish(claim.id, "SENT", null, { conversationId: conv.id, messageId: saved.id });
  else await finish(claim.id, "FAILED", `${result.code} ${result.title}`, { conversationId: conv.id, messageId: saved.id });
}

/** Runs the after-call message for this call now (POST /api/calls/[id]/result goes through scheduleAfterCall). */
export async function runAfterCall(callId: string): Promise<void> {
  try {
    if (afterCallKilled()) return;
    const settings = await loadAfterCallSettings();
    if (!settings.enabled || settings.kinds.length === 0) return;
    await withWhatsAppTables(() => runOne(callId, settings));
  } catch (error) {
    console.error(`[whatsapp] after call ${callId}:`, error instanceof Error ? error.message : error);
  }
}

/** After the response (waitUntil); returns at once. Only for a qualification that sends something. */
export function scheduleAfterCall(callId: string, resultat: string): void {
  if (!afterCallKindFor(resultat)) return;
  const work = runAfterCall(callId);
  try {
    waitUntil(work);
  } catch {
    // Outside a Vercel request (local dev): the promise still runs.
  }
}
