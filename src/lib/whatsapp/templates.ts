// src/lib/whatsapp/templates.ts
//
// The approved templates as Meta knows them: status, category, language and the
// body text with its {{1}}, {{2}} ... placeholders, so the app can show the
// exact message before it is sent.
//
// Only the templates of templateDefs() (src/lib/whatsapp/rules.ts) can be sent
// from the app. Meta is asked for their details through the WhatsApp Business
// Account of the number their pôle sends from (a template exists only in the account
// it was approved in: the Auto number's account for Auto templates, the main number's
// for Santé); the answers are kept 5 minutes. A template Meta does not list in that
// account (not created, or deleted) cannot be sent. If Meta cannot be
// reached (no token yet, network), the list falls back to the static names with
// the variable counts of WHATSAPP_TEMPLATE_PARAMS and no body text.
import { accessToken, graphVersion, poleNumber, templateLanguage, waNumber } from "@/lib/whatsapp/config";
import { countPlaceholders, templateDefs, templateParamCounts, type TemplatePole } from "@/lib/whatsapp/rules";

export { renderTemplate } from "@/lib/whatsapp/rules";

export type TemplateInfo = {
  name: string;
  label: string;
  /** "APPROVED", "PENDING", "REJECTED", ... or null when Meta was not asked. */
  status: string | null;
  /** "UTILITY", "MARKETING", ... or null. */
  category: string | null;
  language: string;
  /** Body text with {{n}} placeholders, or null when unknown. */
  body: string | null;
  /** Number of body variables, or null when unknown. */
  params: number | null;
  /** 1-based index of the variable the server fills with the adviser's "Prénom Nom", or null. */
  adviserParam: number | null;
  /** 1-based index of the variable holding the adviser's own text ("Message libre"), or null. */
  freeParam: number | null;
  /** Sendable: approved by Meta, or Meta's status is unknown. */
  sendable: boolean;
  /** The pôles whose advisers may use it (src/lib/whatsapp/rules.ts). */
  poles: TemplatePole[];
  /** The WhatsApp Business Account it is read from and sent through. */
  wabaId: string;
};

const CACHE_MS = 5 * 60 * 1000;
let cache: { at: number; list: TemplateInfo[]; fromMeta: boolean } | null = null;

/**
 * Which variable holds the adviser's name, per template. In the three ALM
 * templates {{1}} is the client (civilité + nom) and {{2}} the adviser
 * (prénom + nom). WHATSAPP_TEMPLATE_ADVISER_PARAM (JSON) may override it,
 * e.g. {"alm_appel_manque":2}; 0 turns it off for a template.
 */
export function adviserParamIndexes(raw = process.env.WHATSAPP_TEMPLATE_ADVISER_PARAM ?? ""): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(templateDefs().map((t) => [t.name, t.adviserParam ?? 2]));
  if (!raw.trim()) return out;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 0 && n <= 20) out[k] = n;
    }
  } catch {
    console.error("[whatsapp] WHATSAPP_TEMPLATE_ADVISER_PARAM is not valid JSON; ignored");
  }
  return out;
}

type MetaComponent = { type?: string; text?: string };
type MetaTemplate = { name?: string; status?: string; category?: string; language?: string; components?: MetaComponent[] };

/** The account a pôle's templates live in: its dedicated number's, else the main number's. */
export function wabaForPole(pole: TemplatePole | null | undefined): string {
  const dedicated = pole ? poleNumber(pole) : null;
  return dedicated?.configured ? dedicated.wabaId : waNumber("PRIMARY").wabaId;
}

export async function fetchFromMeta(waba: string): Promise<MetaTemplate[] | null> {
  const token = accessToken();
  if (!token || !waba) return null;
  const url =
    `https://graph.facebook.com/${graphVersion()}/${encodeURIComponent(waba)}/message_templates` +
    `?fields=name,status,category,language,components&limit=200`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => null)) as { data?: MetaTemplate[]; error?: { code?: number; message?: string } } | null;
    if (!res.ok || !data?.data) {
      // Meta's message only, never the token.
      console.error("[whatsapp] templates: Meta refused", res.status, data?.error?.code ?? "", data?.error?.message ?? "");
      return null;
    }
    return data.data;
  } catch (error) {
    console.error("[whatsapp] templates: Meta unreachable", error instanceof Error ? error.name : "");
    return null;
  }
}

function build(metaByWaba: Map<string, MetaTemplate[] | null>): TemplateInfo[] {
  const counts = templateParamCounts();
  const adviser = adviserParamIndexes();
  const lang = templateLanguage();
  return templateDefs().map((t) => {
    const wabaId = wabaForPole(t.poles[0]);
    const meta = metaByWaba.get(wabaId) ?? null;
    // Several languages may exist for one name: the configured one first.
    const candidates = (meta ?? []).filter((m) => m.name === t.name);
    const m = candidates.find((c) => c.language === lang) ?? candidates[0];
    const body = m?.components?.find((c) => c.type === "BODY")?.text ?? null;
    const params = body !== null ? countPlaceholders(body) : counts[t.name] ?? null;
    const idx = adviser[t.name] ?? 0;
    // Meta answered and does not have it in this account: not created there (yet).
    const status = m?.status ?? (meta ? "ABSENT" : null);
    return {
      name: t.name,
      label: t.label,
      status,
      category: m?.category ?? null,
      language: m?.language ?? lang,
      body,
      params,
      adviserParam: idx > 0 && (params === null || idx <= params) ? idx : null,
      freeParam: t.freeParam ?? null,
      sendable: status === null || status === "APPROVED",
      poles: t.poles,
      wabaId,
    };
  });
}

/** The sendable templates' details (cached 5 minutes when Meta answered). */
export async function loadTemplates(): Promise<{ templates: TemplateInfo[]; fromMeta: boolean }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return { templates: cache.list, fromMeta: cache.fromMeta };
  const wabas = [...new Set(templateDefs().map((t) => wabaForPole(t.poles[0])).filter(Boolean))];
  const answers = await Promise.all(wabas.map(async (w) => [w, await fetchFromMeta(w)] as const));
  const metaByWaba = new Map(answers);
  const list = build(metaByWaba);
  const allAnswered = answers.length > 0 && answers.every(([, m]) => m !== null);
  // A failed call is retried at the next request instead of being cached for 5 minutes.
  if (allAnswered) cache = { at: Date.now(), list, fromMeta: true };
  return { templates: list, fromMeta: allAnswered };
}

export async function findTemplate(name: string): Promise<TemplateInfo | null> {
  return (await loadTemplates()).templates.find((t) => t.name === name) ?? null;
}
