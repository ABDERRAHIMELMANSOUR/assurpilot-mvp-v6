// src/lib/crm/whatsapp.ts
//
// The CRM's automatic WhatsApp messages to web leads (rules: src/lib/crm/rules.ts):
//   BIENVENUE     right after the lead arrives, or at the next sending slot (Mon-Sat 9 h-20 h
//                 Paris); given up after 24 h;
//   FETE          Noël, Nouvel An at 10 h on the day (the Saturday before when it is a Sunday);
//   ANNIVERSAIRE  at 10 h on the birthday (the Monday after when it is a Sunday).
// Three switches, all OFF by default (Config in the CRM's Réglages tab), plus the emergency
// stop CRM_WHATSAPP_DISABLED=1.
//
// Before every message: WhatsApp consent = yes, French mobile, not on the STOP list, ALM
// (CPA has no WhatsApp number yet: ignored, no error), not a TEST lead, no other automatic
// message to this number the same day (CRM, welcome, after call), template APPROVED in the
// sending number's WhatsApp Business Account. Fêtes and birthdays also wait when a person
// wrote to this number in the last 3 days. One row per lead + kind + occasion (crm_wa_sends):
// whoever inserts it sends, so a message never leaves twice.
//
// The message is stored in the client's WhatsApp conversation (created like a client's first
// message, so the dispatching gives it to an adviser of the number's pôle): it shows in "Tous
// les chats", and the client's answer is handled as usual.
import { waitUntil } from "@vercel/functions";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { RouteKey } from "@/lib/azzurRouting";
import { withCrmTables } from "@/lib/crm/tables";
import {
  CRM_TEMPLATE, FETES, inCrmHours, OCCASION_HOUR, occasionsBetween, paramValue, parisClock, pickForDay,
  RECENT_HUMAN_MS, WELCOME_MAX_AGE_MS, type Fete, type Occasion, type Produit, type Societe,
} from "@/lib/crm/rules";
import { afterCallPoleActive, poleCanSend } from "@/lib/whatsapp/afterCall";
import { accessToken, sendingNumberForPole, templateLanguage } from "@/lib/whatsapp/config";
import { sendMessage } from "@/lib/whatsapp/graph";
import { isOptedOut } from "@/lib/whatsapp/optout";
import { preview, renderTemplate } from "@/lib/whatsapp/rules";
import { conversationFor } from "@/lib/whatsapp/store";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { fetchFromMeta } from "@/lib/whatsapp/templates";

// ── Settings ───────────────────────────────────────────────────────────────────────────

const K = {
  welcome: "setting:crmWelcomeEnabled",
  fetes: "setting:crmFetesEnabled",
  birthdays: "setting:crmBirthdaysEnabled",
  feteList: "setting:crmFetes",
  welcomeTemplate: "setting:crmWelcomeTemplate:", // + SANTE | AUTO
} as const;

export type WelcomeTemplate = { name: string; params: string[] };

export type CrmSettings = {
  welcome: boolean;
  fetes: boolean;
  birthdays: boolean;
  feteList: Fete[];
  welcomeTemplate: Record<Produit, WelcomeTemplate | null>;
};

export function crmWhatsAppKilled(): boolean {
  const v = (process.env.CRM_WHATSAPP_DISABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function parseTemplate(raw: string | null): WelcomeTemplate | null {
  if (!raw) return null;
  try {
    const t = JSON.parse(raw) as WelcomeTemplate;
    if (typeof t.name === "string" && /^[a-z0-9_]{1,512}$/.test(t.name)) return { name: t.name, params: Array.isArray(t.params) ? t.params.map(String) : [] };
  } catch { /* ignored */ }
  return null;
}

export async function loadCrmSettings(): Promise<CrmSettings> {
  const rows = await prisma.azzurRoute.findMany({ where: { key: { startsWith: "setting:crm" } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.url ?? null;
  const list = get(K.feteList);
  return {
    welcome: get(K.welcome) === "true",
    fetes: get(K.fetes) === "true",
    birthdays: get(K.birthdays) === "true",
    feteList: list === null ? [...FETES] : FETES.filter((f) => list.split(",").includes(f)),
    welcomeTemplate: { SANTE: parseTemplate(get(K.welcomeTemplate + "SANTE")), AUTO: parseTemplate(get(K.welcomeTemplate + "AUTO")) },
  };
}

async function put(key: string, url: string, by: string) {
  await prisma.azzurRoute.upsert({ where: { key }, create: { key, url, updatedById: by }, update: { url, updatedById: by } });
}

export async function saveCrmSettings(
  patch: Partial<{ welcome: boolean; fetes: boolean; birthdays: boolean; feteList: Fete[]; welcomeTemplate: Partial<Record<Produit, WelcomeTemplate | null>> }>,
  by: string
): Promise<void> {
  if (patch.welcome !== undefined) await put(K.welcome, String(patch.welcome), by);
  if (patch.fetes !== undefined) await put(K.fetes, String(patch.fetes), by);
  if (patch.birthdays !== undefined) await put(K.birthdays, String(patch.birthdays), by);
  if (patch.feteList) await put(K.feteList, patch.feteList.join(","), by);
  for (const [p, t] of Object.entries(patch.welcomeTemplate ?? {})) {
    if (t) await put(K.welcomeTemplate + p, JSON.stringify(t), by);
    else await prisma.azzurRoute.deleteMany({ where: { key: K.welcomeTemplate + p } });
  }
}

// ── Template status at Meta (5 minutes cache per account) ──────────────────────────────

type TemplateState = { status: string; body: string | null; language: string };
const cache = new Map<string, { at: number; list: Map<string, TemplateState> }>();

export async function templatesOf(wabaId: string): Promise<Map<string, TemplateState> | null> {
  const hit = cache.get(wabaId);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.list;
  const meta = await fetchFromMeta(wabaId);
  if (!meta) return null;
  const lang = templateLanguage();
  const out = new Map<string, TemplateState>();
  for (const m of meta) {
    if (!m.name) continue;
    const prev = out.get(m.name);
    if (prev && prev.language === lang) continue;
    out.set(m.name, { status: m.status ?? "", body: m.components?.find((c) => c.type === "BODY")?.text ?? null, language: m.language ?? lang });
  }
  cache.set(wabaId, { at: Date.now(), list: out });
  return out;
}

// ── Helpers ────────────────────────────────────────────────────────────────────────────

/** The pôle a lead is written from: ALM only (CPA has no WhatsApp number yet). */
export function poleOfLead(societe: string, produit: string): RouteKey | null {
  const pole = `${produit}_${societe}` as RouteKey;
  return afterCallPoleActive(pole) ? pole : null;
}

/** Whether an automatic message already went to this number today (Paris), any automation. */
export async function automaticMessageToday(waId: string, now: Date = new Date()): Promise<boolean> {
  const today = parisClock(now).ymd;
  const since = new Date(now.getTime() - 26 * 60 * 60 * 1000);
  const conv = await prisma.waConversation.findUnique({ where: { waId }, select: { id: true } });
  const msgs = conv
    ? await prisma.waMessage.findMany({
        where: { conversationId: conv.id, direction: "OUT", autoStep: { not: null }, createdAt: { gte: since }, status: { not: "failed" } },
        select: { createdAt: true, autoStep: true },
      })
    : [];
  return msgs.some((m) => m.autoStep !== "stop_confirm" && parisClock(m.createdAt).ymd === today);
}

/** Whether a person (adviser, coach, admin) wrote to this number recently. */
async function humanWroteRecently(waId: string): Promise<boolean> {
  const conv = await prisma.waConversation.findUnique({ where: { waId }, select: { id: true } });
  if (!conv) return false;
  const n = await prisma.waMessage.count({
    where: { conversationId: conv.id, direction: "OUT", autoStep: null, createdAt: { gte: new Date(Date.now() - RECENT_HUMAN_MS) } },
  });
  return n > 0;
}

type LeadForSend = {
  id: string; societe: string; produit: string; waId: string; lineType: string; consentWhatsapp: boolean;
  isTest: boolean; civilite: string; prenom: string; nom: string; dateNaissance: string | null; details: Prisma.JsonValue;
  createdAt: Date;
};

const LEAD_SELECT = {
  id: true, societe: true, produit: true, waId: true, lineType: true, consentWhatsapp: true, isTest: true,
  civilite: true, prenom: true, nom: true, dateNaissance: true, details: true, createdAt: true,
} as const;

/** Why this lead can never get an automatic message (status + reason), or null. */
export function permanentBlocker(lead: Pick<LeadForSend, "isTest" | "consentWhatsapp" | "lineType" | "waId" | "societe" | "produit">): { status: string; detail: string } | null {
  if (lead.isTest) return { status: "TEST", detail: "lead TEST : aucun message" };
  if (!lead.consentWhatsapp) return { status: "SANS_CONSENTEMENT", detail: "pas de consentement WhatsApp" };
  if (lead.lineType !== "MOBILE" || !lead.waId) return { status: "FIXE", detail: "pas un mobile français" };
  if (!poleOfLead(lead.societe, lead.produit)) return { status: "CPA_SANS_NUMERO", detail: "CPA : pas encore de numéro WhatsApp" };
  return null;
}

type SendKind = "BIENVENUE" | "FETE" | "ANNIVERSAIRE";
type Outcome = { state: "SENT" | "SKIPPED" | "FAILED" | "TAKEN"; detail: string | null };

/**
 * Sends one automatic message to one lead, once per (lead, kind, occasion).
 * Returns TAKEN when another run already claimed it.
 */
async function sendOne(lead: LeadForSend, kind: SendKind, occasion: string, template: WelcomeTemplate): Promise<Outcome> {
  let claimId: string;
  try {
    const c = await prisma.crmWaSend.create({
      data: { leadId: lead.id, kind, occasion, waId: lead.waId, templateName: template.name, state: "PENDING" },
      select: { id: true },
    });
    claimId = c.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { state: "TAKEN", detail: null };
    throw error;
  }
  const finish = async (state: "SENT" | "SKIPPED" | "FAILED", detail: string | null, extra: Record<string, unknown> = {}): Promise<Outcome> => {
    await prisma.crmWaSend.update({ where: { id: claimId }, data: { state, detail: detail?.slice(0, 300) ?? null, ...extra } });
    return { state, detail };
  };

  const blocked = permanentBlocker(lead);
  if (blocked) return finish("SKIPPED", blocked.detail);
  if (await isOptedOut(lead.waId)) return finish("SKIPPED", "STOP");
  if (!accessToken()) return finish("SKIPPED", "WHATSAPP_ACCESS_TOKEN manquant");
  if (await automaticMessageToday(lead.waId)) return finish("SKIPPED", "déjà un message automatique aujourd'hui");
  if (kind !== "BIENVENUE" && (await humanWroteRecently(lead.waId))) return finish("SKIPPED", "un conseiller a écrit ces 3 derniers jours");

  const pole = poleOfLead(lead.societe, lead.produit);
  if (!pole || !poleCanSend(pole)) return finish("SKIPPED", "pas de numéro WhatsApp pour ce pôle");
  const number = await sendingNumberForPole(pole);
  if (!number.configured) return finish("SKIPPED", `${number.label} : Phone Number ID non configuré`);
  const templates = await templatesOf(number.wabaId);
  if (!templates) return finish("SKIPPED", "Meta injoignable : statut du modèle inconnu");
  const t = templates.get(template.name);
  if (t?.status !== "APPROVED") return finish("SKIPPED", `modèle ${template.name} ${t ? `« ${t.status} »` : "absent"} sur ${number.label}`);

  const params = template.params.map((key) =>
    paramValue(key, { civilite: lead.civilite, prenom: lead.prenom, nom: lead.nom, dateNaissance: lead.dateNaissance, details: (lead.details ?? null) as Record<string, unknown> | null })
  );
  const body = renderTemplate(t.body ?? template.name, params);
  const name = [lead.prenom, lead.nom].filter(Boolean).join(" ");
  const conv = await withWhatsAppTables(() => conversationFor(lead.waId, name, number.phoneNumberId));
  const saved = await prisma.waMessage.create({
    data: {
      conversationId: conv.id, direction: "OUT", type: "template", body, templateName: template.name,
      templateLanguage: t.language, templateParams: params, phoneNumberId: number.phoneNumberId,
      status: "pending", autoStep: `crm_${kind.toLowerCase()}`,
    },
    select: { id: true },
  });
  const result = await sendMessage(number.phoneNumberId, lead.waId, { kind: "template", name: template.name, language: t.language, params });
  const at = new Date();
  await prisma.waMessage.update({
    where: { id: saved.id },
    data: result.ok
      ? { waMessageId: result.waMessageId, status: "sent", statusAt: at }
      : { status: "failed", statusAt: at, errorCode: result.code, errorTitle: result.title },
  });
  await prisma.waConversation.update({ where: { id: conv.id }, data: { lastMessageAt: at, lastMessagePreview: preview(body) } });
  // A later client message must not start the welcome of new clients (PR 24) on top.
  await prisma.waConversation.updateMany({
    where: { id: conv.id, welcomeState: null },
    data: { welcomeState: "SKIPPED", welcomeAt: at, welcomeDetail: "message automatique du CRM" },
  });
  return result.ok
    ? finish("SENT", null, { messageId: saved.id, sentAt: at })
    : finish("FAILED", `${result.code} ${result.title}`, { messageId: saved.id });
}

// ── Welcome ────────────────────────────────────────────────────────────────────────────

/** Status of a new lead before any send (shown in the list). */
export async function initialWaStatus(lead: Pick<LeadForSend, "isTest" | "consentWhatsapp" | "lineType" | "waId" | "societe" | "produit">): Promise<string> {
  const blocked = permanentBlocker(lead);
  if (blocked) return blocked.status;
  if (await isOptedOut(lead.waId)) return "STOP";
  if (crmWhatsAppKilled()) return "COUPE";
  const s = await loadCrmSettings();
  if (!s.welcome) return "COUPE";
  return "EN_ATTENTE";
}

/** Sends the welcome of this lead now when it is time; leaves it waiting otherwise. */
export async function processWelcome(leadId: string, now: Date = new Date()): Promise<void> {
  try {
    if (crmWhatsAppKilled()) return;
    const settings = await loadCrmSettings();
    if (!settings.welcome) return;
    const lead = await withCrmTables(() => prisma.webLead.findUnique({ where: { id: leadId }, select: { ...LEAD_SELECT, waStatus: true } }));
    if (!lead || lead.waStatus !== "EN_ATTENTE") return;
    if (now.getTime() - lead.createdAt.getTime() > WELCOME_MAX_AGE_MS) {
      await prisma.webLead.update({ where: { id: lead.id }, data: { waStatus: "IGNORE", waStatusAt: now } });
      return;
    }
    if (!inCrmHours(now)) return;
    const template = settings.welcomeTemplate[lead.produit as Produit];
    if (!template) return; // waits until the administrator sets the welcome template
    const out = await withWhatsAppTables(() => sendOne(lead, "BIENVENUE", "BIENVENUE", template));
    if (out.state === "TAKEN") return;
    const status = out.state === "SENT" ? "ENVOYE" : out.state === "FAILED" ? "ECHEC" : out.detail === "STOP" ? "STOP" : "IGNORE";
    await prisma.webLead.update({ where: { id: lead.id }, data: { waStatus: status, waStatusAt: new Date() } });
  } catch (error) {
    console.error(`[crm] welcome ${leadId}:`, error instanceof Error ? error.message : error);
  }
}

export function scheduleWelcome(leadId: string): void {
  const work = processWelcome(leadId);
  try {
    waitUntil(work);
  } catch {
    // Outside a Vercel request (local dev): the promise still runs.
  }
}

// ── The scheduled run (every 10 minutes, /api/cron/crm) ────────────────────────────────

const BATCH = 200;

export type CronReport = { welcomes: number; occasions: number; skipped: number; expired: number; purged?: number; receiptsPurged?: number };

export async function runCrmCron(now: Date = new Date()): Promise<CronReport> {
  const report: CronReport = { welcomes: 0, occasions: 0, skipped: 0, expired: 0 };
  if (crmWhatsAppKilled()) return report;
  const settings = await loadCrmSettings();

  // Welcomes waiting for the slot; older than 24 h: given up.
  const expired = await withCrmTables(() =>
    prisma.webLead.updateMany({
      where: { waStatus: "EN_ATTENTE", createdAt: { lt: new Date(now.getTime() - WELCOME_MAX_AGE_MS) } },
      data: { waStatus: "IGNORE", waStatusAt: now },
    })
  );
  report.expired = expired.count;
  if (!inCrmHours(now)) return report;

  if (settings.welcome) {
    const waiting = await prisma.webLead.findMany({ where: { waStatus: "EN_ATTENTE" }, orderBy: { createdAt: "asc" }, take: BATCH, select: { id: true } });
    for (const l of waiting) {
      await processWelcome(l.id, now);
      report.welcomes++;
    }
  }

  const clock = parisClock(now);
  if (clock.hour < OCCASION_HOUR || (!settings.fetes && !settings.birthdays)) return report;
  const today = clock.ymd;
  const fetes = settings.fetes ? settings.feteList : [];
  const fetesToday = occasionsBetween(today, today, null, fetes);

  // Birth dates whose send day is today: the day itself, Sunday's on Monday, 29/02 on 28/02.
  const mds = new Set<string>();
  if (settings.birthdays) {
    for (const back of [0, 1]) {
      const d = new Date(`${today}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - back);
      mds.add(d.toISOString().slice(5, 10));
    }
    mds.add("02-29");
  }

  const base: Prisma.WebLeadWhereInput = {
    consentWhatsapp: true, lineType: "MOBILE", isTest: false, societe: "ALM", waId: { not: "" }, waStatus: { not: "STOP" },
  };
  const candidates = new Map<string, LeadForSend & { waStatus: string }>();
  if (mds.size) {
    const rows = await prisma.webLead.findMany({
      where: { ...base, OR: [...mds].map((md) => ({ dateNaissance: { endsWith: md } })) },
      orderBy: { lastContactAt: "desc" },
      take: BATCH * 5,
      select: { ...LEAD_SELECT, waStatus: true },
    });
    for (const r of rows) candidates.set(r.id, r);
  }
  if (fetesToday.length) {
    const rows = await prisma.webLead.findMany({
      where: { ...base, sends: { none: { occasion: { in: fetesToday.map((f) => f.occasion) } } } },
      orderBy: { lastContactAt: "desc" },
      take: BATCH * 5,
      select: { ...LEAD_SELECT, waStatus: true },
    });
    for (const r of rows) candidates.set(r.id, r);
  }

  // One message per person: the most recent lead of a number speaks for it.
  const seen = new Set<string>();
  let sent = 0;
  for (const lead of candidates.values()) {
    if (sent >= BATCH) break;
    if (seen.has(lead.waId)) continue;
    seen.add(lead.waId);
    const birth = settings.birthdays ? lead.dateNaissance : null;
    const todays: Occasion[] = [...occasionsBetween(today, today, birth, []), ...fetesToday];
    const pick = pickForDay(todays);
    if (!pick) continue;
    const out = await withWhatsAppTables(() => sendOne(lead, pick.kind, pick.occasion, { name: pick.template, params: ["nom_whatsapp"] }));
    if (out.state === "TAKEN") continue;
    sent++;
    if (out.state === "SENT") report.occasions++;
    else report.skipped++;
  }
  return report;
}

export { CRM_TEMPLATE };
export type { Societe };
