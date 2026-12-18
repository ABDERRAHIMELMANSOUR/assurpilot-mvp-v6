// src/lib/crm/metaLeads.ts
//
// Meta Lead Ads (instant forms) -> CRM. Each lead of the Page's forms becomes a lead of the
// CRM (web_leads, source META, site "meta"), shown with the website leads in Relation client >
// CRM. Rules of one lead: src/lib/crm/metaLeadRules.ts.
//
// Three ways in, all idempotent (one CRM lead per Meta lead id):
//   - the webhook (POST /api/meta/leads/webhook, Page field "leadgen"): the lead within seconds;
//   - the CRM cron (every 10 minutes): every form's leads created since the last run, so a
//     missed webhook is caught up;
//   - the administrator's "Rattraper" button (CRM > Réglages): the last 90 days, which is all
//     Meta keeps.
//
// No call is ever placed. A lead without the call consent checkbox is shown "Ne pas appeler".
// WhatsApp: only a lead who ticked the form's WhatsApp checkbox (its text names WhatsApp) gets
// the CRM's welcome message (src/lib/crm/whatsapp.ts: switch "Bienvenue" ON in CRM > Réglages,
// approved template per product, hours, STOP list, one automatic message a day). Every other
// Meta lead gets nothing (consentWhatsapp false).
//
// Environment (Vercel):
//   META_LEADS_PAGE_ID        the Facebook Page owning the forms (digits; default: the ALM Page)
//   META_LEADS_ACCESS_TOKEN   a Page or system-user token with leads_retrieval, pages_show_list,
//                             pages_read_engagement, pages_manage_ads, ads_read (default:
//                             META_ADS_ACCESS_TOKEN, then WHATSAPP_ACCESS_TOKEN)
//   META_LEADS_VERIFY_TOKEN   webhook verification (any long random text, also typed in Meta)
//   META_LEADS_APP_SECRET     signature of the webhook (falls back to WHATSAPP_APP_SECRET)
//   META_LEADS_SOCIETE        ALM (default) or CPA
//   META_LEADS_DISABLED=1     emergency stop of every import
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withCrmTables } from "@/lib/crm/tables";
import { sha256, type Societe } from "@/lib/crm/rules";
import { graphVersion } from "@/lib/whatsapp/config";
import { hashedOptoutKey } from "@/lib/whatsapp/optout";
import { initialWaStatus, scheduleWelcome } from "@/lib/crm/whatsapp";
import {
  deletedPhoneKey, META_SITE_CODE, META_SITE_LABEL, readMetaLead, type MetaForm, type MetaLeadRaw,
} from "@/lib/crm/metaLeadRules";

function env(name: string): string {
  return (process.env[name] ?? "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}

const DEFAULT_PAGE_ID = "249615772464448";

export function metaLeadsConfig() {
  // The ALM Page (forms of the Auto / Santé lead campaigns) unless set otherwise.
  const pageId = (env("META_LEADS_PAGE_ID") || DEFAULT_PAGE_ID).replace(/\D/g, "");
  // A token of its own when set; else the Meta tokens already in place, if Meta lets them read leads.
  const token = env("META_LEADS_ACCESS_TOKEN") || env("META_ADS_ACCESS_TOKEN") || env("WHATSAPP_ACCESS_TOKEN");
  const societe: Societe = env("META_LEADS_SOCIETE").toUpperCase() === "CPA" ? "CPA" : "ALM";
  const disabled = ["1", "true", "yes"].includes(env("META_LEADS_DISABLED").toLowerCase());
  return {
    pageId, token, societe, disabled,
    verifyToken: env("META_LEADS_VERIFY_TOKEN"),
    appSecret: env("META_LEADS_APP_SECRET") || env("WHATSAPP_APP_SECRET"),
    ownToken: !!env("META_LEADS_ACCESS_TOKEN"),
    configured: !!(pageId && token),
  };
}

// ── Graph API ──────────────────────────────────────────────────────────────────────────

export class MetaError extends Error {
  constructor(message: string, readonly code: number | null = null) {
    super(message);
  }
}

async function rawGraph<T>(token: string, path: string, params: Record<string, string> = {}, method: "GET" | "POST" = "GET"): Promise<T> {
  const url = path.startsWith("https://")
    ? path
    : `https://graph.facebook.com/${graphVersion()}/${path}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
  if (!res.ok || body.error) throw new MetaError(body.error?.message ?? `HTTP ${res.status}`, body.error?.code ?? null);
  return body;
}

// Meta answers "(#190) This method must be called with a Page Access Token" to a system-user
// token on the Page's forms and leads. The Page token is derived from the configured token
// (GET /{page}?fields=access_token, which needs the Page assigned to that system user) and kept
// in memory for 1 hour. When Meta gives none (the token already is a Page token, or the Page is
// not assigned), the configured token is used as it is.
let pageTokenCache: { key: string; at: number; token: string } | null = null;

export async function pageAccessToken(): Promise<string> {
  const cfg = metaLeadsConfig();
  const key = `${cfg.pageId}:${cfg.token.slice(-12)}`;
  if (pageTokenCache && pageTokenCache.key === key && Date.now() - pageTokenCache.at < 3600_000) return pageTokenCache.token;
  let token = cfg.token;
  try {
    const page = await rawGraph<{ access_token?: string }>(cfg.token, encodeURIComponent(cfg.pageId), { fields: "access_token" });
    if (page.access_token) token = page.access_token;
  } catch (error) {
    console.error("[meta-leads] page token:", error instanceof Error ? error.message : error);
  }
  pageTokenCache = { key, at: Date.now(), token };
  return token;
}

async function graph<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  return rawGraph<T>(await pageAccessToken(), path, params);
}

// ── Real-time delivery (Page subscription to the app's "leadgen" webhook) ──────────────
//
// Meta pushes each new lead to /api/meta/leads/webhook only when (1) the app has a Page webhook
// with field "leadgen" pointing there (App dashboard, done once by an admin) and (2) the Page is
// subscribed to the app: POST /{page}/subscribed_apps?subscribed_fields=leadgen with the Page
// token (needs pages_manage_metadata). The 10-minute import keeps running as a safety net.

export type PageSubscription = { subscribed: boolean; apps: string[]; error?: string };

export async function pageSubscription(): Promise<PageSubscription> {
  const cfg = metaLeadsConfig();
  if (!cfg.configured) return { subscribed: false, apps: [] };
  try {
    const r = await graph<{ data?: { name?: string; id?: string; subscribed_fields?: string[] }[] }>(`${cfg.pageId}/subscribed_apps`);
    const apps = (r.data ?? []).filter((a) => (a.subscribed_fields ?? []).includes("leadgen")).map((a) => a.name || a.id || "?");
    return { subscribed: apps.length > 0, apps };
  } catch (error) {
    return { subscribed: false, apps: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export async function subscribePage(): Promise<PageSubscription> {
  const cfg = metaLeadsConfig();
  await rawGraph<{ success?: boolean }>(await pageAccessToken(), `${cfg.pageId}/subscribed_apps`, { subscribed_fields: "leadgen" }, "POST");
  return pageSubscription();
}

const LEAD_FIELDS = "id,created_time,field_data,custom_disclaimer_responses,form_id,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,platform,is_organic";
const LEAD_FIELDS_MIN = "id,created_time,field_data,custom_disclaimer_responses,form_id,ad_id";

/** One lead; asks the short field list again when the token may not read the ad names. */
async function fetchLead(leadId: string): Promise<MetaLeadRaw> {
  try {
    return await graph<MetaLeadRaw>(encodeURIComponent(leadId), { fields: LEAD_FIELDS });
  } catch (error) {
    if (error instanceof MetaError && (error.code === 100 || error.code === 200 || error.code === 10)) {
      return graph<MetaLeadRaw>(encodeURIComponent(leadId), { fields: LEAD_FIELDS_MIN });
    }
    throw error;
  }
}

type RawForm = {
  id: string;
  name?: string;
  questions?: MetaForm["questions"];
  legal_content?: { custom_disclaimer?: { title?: string; checkboxes?: { key?: string; text?: string; is_required?: boolean }[] } };
};

const formCache = new Map<string, { at: number; form: MetaForm | null }>();

/** The form's name, questions and consent checkboxes (1 hour cache; null when unreadable). */
export async function fetchForm(formId: string): Promise<MetaForm | null> {
  if (!formId) return null;
  const hit = formCache.get(formId);
  if (hit && Date.now() - hit.at < 3600_000) return hit.form;
  let form: MetaForm | null = null;
  try {
    let raw: RawForm;
    try {
      raw = await graph<RawForm>(encodeURIComponent(formId), { fields: "id,name,questions,legal_content{custom_disclaimer{title,checkboxes}}" });
    } catch (error) {
      if (!(error instanceof MetaError && error.code === 100)) throw error;
      raw = await graph<RawForm>(encodeURIComponent(formId), { fields: "id,name,questions" });
    }
    const d = raw.legal_content?.custom_disclaimer;
    form = { id: raw.id, name: raw.name, questions: raw.questions ?? [], checkboxes: d?.checkboxes ?? [], disclaimerTitle: d?.title };
  } catch (error) {
    console.error(`[meta-leads] form ${formId}:`, error instanceof Error ? error.message : error);
  }
  formCache.set(formId, { at: Date.now(), form });
  return form;
}

// ── Import of one lead ─────────────────────────────────────────────────────────────────

export type ImportOutcome = "CREE" | "DEJA" | "FUSION" | "SUPPRIME" | "ILLISIBLE";

async function journal(outcome: string, status: number, leadId: string | null, detail: string, phone = "") {
  try {
    await prisma.webLeadReceipt.create({
      data: { siteCode: META_SITE_CODE, phoneHash: phone ? sha256(`phone:${phone}`) : "", status, outcome, leadId, detail: detail.slice(0, 300) },
    });
  } catch (error) {
    console.error("[meta-leads] journal:", error instanceof Error ? error.message : error);
  }
}

/** Stores one Meta lead (already read from Meta); starts its welcome only with WhatsApp consent. */
export async function importMetaLead(raw: MetaLeadRaw, form: MetaForm | null): Promise<ImportOutcome> {
  return withCrmTables(async () => {
    const cfg = metaLeadsConfig();
    const lead = readMetaLead(raw, form);
    if (!lead) return "ILLISIBLE";

    const known = await prisma.webLead.findUnique({ where: { metaLeadId: lead.metaLeadId }, select: { id: true } });
    if (known) return "DEJA";
    // A lead merged into another one earlier (same number, same day): its receipt says so.
    const merged = await prisma.webLeadReceipt.findFirst({ where: { siteCode: META_SITE_CODE, detail: `meta ${lead.metaLeadId}` }, select: { id: true } });
    if (merged) return "DEJA";

    // A prospect deleted on request (GDPR) is never brought back by a later import.
    const deletedKeys = [deletedPhoneKey(lead.phone), ...(lead.waId ? [hashedOptoutKey(lead.waId)] : [])];
    if (lead.phone && (await prisma.waOptout.count({ where: { waId: { in: deletedKeys }, source: "RGPD" } }))) {
      await journal("SUPPRIME", 200, null, `meta ${lead.metaLeadId}`);
      return "SUPPRIME";
    }

    const meta = {
      source: "META",
      consentCall: lead.consentCall,
      consentCallAt: lead.consentCall ? lead.createdAt : null,
      consentCallText: lead.consentCallText,
      phoneVerified: lead.phoneVerified,
      metaFormId: lead.form.id, metaFormName: lead.form.name,
      metaCampaignId: lead.campaign.id, metaCampaignName: lead.campaign.name,
      metaAdsetId: lead.adset.id, metaAdsetName: lead.adset.name,
      metaAdId: lead.ad.id, metaAdName: lead.ad.name,
      metaPlatform: lead.platform, metaIsOrganic: lead.isOrganic,
      answers: lead.answers.length ? (lead.answers as Prisma.InputJsonValue) : Prisma.JsonNull,
    };
    const phoneKey = lead.phone || `meta:${lead.metaLeadId}`;

    // Same société + number + Paris day as a lead already there (website or Meta): one lead,
    // like the websites' duplicates. A website lead gets the Meta details it lacks.
    const same = await prisma.webLead.findUnique({
      where: { societe_phone_receivedDay: { societe: cfg.societe, phone: phoneKey, receivedDay: lead.receivedDay } },
      select: { id: true, metaLeadId: true },
    });
    if (same) {
      await prisma.webLead.update({
        where: { id: same.id },
        data: {
          receivedCount: { increment: 1 }, lastReceivedAt: lead.createdAt, lastContactAt: new Date(),
          ...(same.metaLeadId ? {} : { ...meta, source: "SITE", metaLeadId: lead.metaLeadId }),
          ...(lead.consentCall ? { consentCall: true, consentCallAt: lead.createdAt, consentCallText: lead.consentCallText } : {}),
          // The consent is recorded; the lead already there keeps its own welcome state.
          ...(lead.consentWhatsapp ? { consentWhatsapp: true, consentAt: lead.createdAt, consentText: lead.consentWhatsappText } : {}),
        },
      });
      await journal("DOUBLON", 200, same.id, `meta ${lead.metaLeadId}`, lead.phone);
      return "FUSION";
    }

    const waStatus = await initialWaStatus({
      isTest: false, consentWhatsapp: lead.consentWhatsapp, lineType: lead.lineType, waId: lead.waId,
      societe: cfg.societe, produit: lead.produit,
    });
    try {
      const created = await prisma.webLead.create({
        data: {
          ...meta,
          metaLeadId: lead.metaLeadId,
          societe: cfg.societe, produit: lead.produit, siteCode: META_SITE_CODE, site: META_SITE_LABEL,
          page: lead.form.name, leadRef: `meta:${lead.metaLeadId}`,
          prenom: lead.prenom, nom: lead.nom, phone: phoneKey, waId: lead.waId, lineType: lead.lineType,
          email: lead.email, codePostal: lead.codePostal, dateNaissance: lead.dateNaissance,
          // WhatsApp only with the form's WhatsApp checkbox ticked.
          consentWhatsapp: lead.consentWhatsapp,
          consentAt: lead.consentWhatsapp ? lead.createdAt : null,
          consentText: lead.consentWhatsappText,
          receivedDay: lead.receivedDay, lastReceivedAt: lead.createdAt, createdAt: lead.createdAt,
          waStatus, waStatusAt: new Date(),
        },
        select: { id: true },
      });
      await journal("CREE", 201, created.id, `meta ${lead.metaLeadId}`, lead.phone);
      if (waStatus === "EN_ATTENTE") scheduleWelcome(created.id);
      return "CREE";
    } catch (error) {
      // The webhook and the cron at the same second: the other one stored it.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "DEJA";
      throw error;
    }
  });
}

/** The webhook's lead: read from Meta, then stored. */
export async function importMetaLeadById(leadId: string): Promise<ImportOutcome> {
  const raw = await fetchLead(leadId);
  const form = await fetchForm(String(raw.form_id ?? ""));
  return importMetaLead(raw, form);
}

// ── Sync of every form ─────────────────────────────────────────────────────────────────

const K = {
  since: "setting:crmMetaLeadsSince",
  last: "setting:crmMetaLeadsLastRun",
} as const;

export type SyncReport = {
  at: string;
  since: string;
  forms: number;
  read: number;
  created: number;
  merged: number;
  already: number;
  deleted: number;
  errors: string[];
  manual?: boolean;
};

type Paged<T> = { data?: T[]; paging?: { next?: string } };

async function allPages<T>(first: Paged<T>, max = 50): Promise<T[]> {
  const out = [...(first.data ?? [])];
  let next = first.paging?.next;
  for (let i = 0; next && i < max; i++) {
    const page = await graph<Paged<T>>(next);
    out.push(...(page.data ?? []));
    next = page.paging?.next;
  }
  return out;
}

async function put(key: string, value: string) {
  await prisma.azzurRoute.upsert({ where: { key }, create: { key, url: value }, update: { url: value } });
}

export async function lastSync(): Promise<SyncReport | null> {
  const row = await prisma.azzurRoute.findUnique({ where: { key: K.last } });
  try {
    return row?.url ? (JSON.parse(row.url) as SyncReport) : null;
  } catch {
    return null;
  }
}

/**
 * Reads every form's leads created since the last run (one hour of overlap, Meta can be late),
 * or since `days` days ago for the catch-up. Never more than 90 days: Meta keeps no more.
 */
export async function syncMetaLeads(opts: { days?: number; now?: Date } = {}): Promise<SyncReport | null> {
  const cfg = metaLeadsConfig();
  if (!cfg.configured || cfg.disabled) return null;
  const now = opts.now ?? new Date();
  const floor = now.getTime() - 90 * 86400_000;
  let since: number;
  if (opts.days) since = now.getTime() - Math.min(90, opts.days) * 86400_000;
  else {
    const row = await prisma.azzurRoute.findUnique({ where: { key: K.since } });
    // The very first run brings in everything Meta still keeps (90 days).
    since = row?.url ? Number(row.url) - 3600_000 : floor;
  }
  since = Math.max(floor, since);

  const report: SyncReport = { at: now.toISOString(), since: new Date(since).toISOString(), forms: 0, read: 0, created: 0, merged: 0, already: 0, deleted: 0, errors: [], manual: !!opts.days };
  try {
    const forms = await allPages(
      await graph<Paged<{ id: string; name?: string; status?: string; leads_count?: number }>>(`${cfg.pageId}/leadgen_forms`, {
        fields: "id,name,status,leads_count", limit: "100",
      })
    );
    // Forms with leads (Meta's count) only; archived forms still hold leads within 90 days.
    const withLeads = forms.filter((f) => (f.leads_count ?? 1) > 0);
    report.forms = withLeads.length;
    const filtering = JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: Math.floor(since / 1000) }]);
    for (const f of withLeads) {
      try {
        const form = await fetchForm(f.id);
        let leads: MetaLeadRaw[];
        try {
          leads = await allPages(await graph<Paged<MetaLeadRaw>>(`${f.id}/leads`, { fields: LEAD_FIELDS, filtering, limit: "100" }));
        } catch (error) {
          if (!(error instanceof MetaError && (error.code === 100 || error.code === 200 || error.code === 10))) throw error;
          leads = await allPages(await graph<Paged<MetaLeadRaw>>(`${f.id}/leads`, { fields: LEAD_FIELDS_MIN, filtering, limit: "100" }));
        }
        for (const raw of leads) {
          report.read++;
          const r = await importMetaLead({ ...raw, form_id: raw.form_id ?? f.id }, form);
          if (r === "CREE") report.created++;
          else if (r === "FUSION") report.merged++;
          else if (r === "SUPPRIME") report.deleted++;
          else report.already++;
        }
      } catch (error) {
        report.errors.push(`${f.name ?? f.id} : ${error instanceof Error ? error.message : String(error)}`.slice(0, 200));
      }
    }
    // The clock moves on only when every form was read.
    if (!report.errors.length && !opts.days) await put(K.since, String(now.getTime()));
  } catch (error) {
    report.errors.push((error instanceof Error ? error.message : String(error)).slice(0, 300));
  }
  report.errors = report.errors.slice(0, 10);
  await put(K.last, JSON.stringify(report)).catch(() => undefined);
  if (report.created || report.errors.length) console.info("[meta-leads] sync", JSON.stringify(report));
  return report;
}
