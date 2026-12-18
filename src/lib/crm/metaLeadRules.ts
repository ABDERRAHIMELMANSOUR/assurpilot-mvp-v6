// src/lib/crm/metaLeadRules.ts
//
// Pure rules of the Meta Lead Ads import (no database, no network: checked by
// scripts/check-crm-meta.ts). Turns one lead as the Graph API gives it (GET /{lead-id}) and its
// form (GET /{form-id}) into the CRM's fields.
//
//   - Name, phone, e-mail, post code, birth date: Meta's standard questions (field_data).
//   - Answers: every other question of the form, with the question's own wording and the
//     chosen option's wording, in the form's order.
//   - Consent to be called: the form's custom disclaimer checkbox (custom_disclaimer_responses).
//     A lead whose form had no checkbox, or who left it unchecked, has NO consent: never call.
//   - Consent to WhatsApp: a checkbox whose text names WhatsApp, ticked. Without it, no
//     automatic WhatsApp is ever sent to the lead.
//   - Product: from the campaign, then the form, then the ad set / ad names (Santé / Auto).
//   - SMS verification: only when Meta says so on the lead; Meta does not always give it.
import { birthDate, clean, lineTypeOf, nationalPhone, parisClock, sha256, waIdOf, type LineType } from "@/lib/crm/rules";

export const META_SITE_CODE = "meta";
export const META_SITE_LABEL = "Meta (formulaires instantanés)";

export type MetaFieldData = { name: string; values?: string[] };
export type MetaDisclaimerResponse = { checkbox_key?: string; is_checked?: string | boolean | number };

/** A lead as GET /{lead-id} returns it (fields asked in src/lib/crm/metaLeads.ts). */
export type MetaLeadRaw = {
  id: string;
  created_time?: string;
  field_data?: MetaFieldData[];
  custom_disclaimer_responses?: MetaDisclaimerResponse[];
  form_id?: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  platform?: string;
  is_organic?: boolean | string | number;
  // Any other key Meta adds (kept in the raw copy, read for the SMS verification).
  [key: string]: unknown;
};

export type MetaQuestion = { key?: string; label?: string; type?: string; options?: { key?: string; value?: string }[] };
export type MetaCheckbox = { key?: string; text?: string; is_required?: boolean };

/** A form as GET /{form-id} returns it, reduced to what the import reads. */
export type MetaForm = {
  id: string;
  name?: string;
  questions?: MetaQuestion[];
  checkboxes?: MetaCheckbox[];
  disclaimerTitle?: string;
};

export type Produit3 = "SANTE" | "AUTO" | "AUTRE";

export type MetaLeadInput = {
  metaLeadId: string;
  createdAt: Date;
  receivedDay: string;
  produit: Produit3;
  prenom: string;
  nom: string;
  /** 0612345678 for a French number, "+<digits>" for another country, "" when none. */
  phone: string;
  lineType: LineType;
  waId: string;
  email: string;
  codePostal: string;
  dateNaissance: string | null;
  consentCall: boolean;
  consentCallText: string;
  /** The form's WhatsApp checkbox (its text mentions WhatsApp) was ticked. */
  consentWhatsapp: boolean;
  consentWhatsappText: string;
  phoneVerified: "VERIFIE" | "IGNORE" | "";
  answers: { question: string; answer: string }[];
  form: { id: string; name: string };
  campaign: { id: string; name: string };
  adset: { id: string; name: string };
  ad: { id: string; name: string };
  platform: string;
  isOrganic: boolean;
};

// Meta's standard question keys (field_data[].name), lower-cased.
const STANDARD = new Set([
  "full_name", "first_name", "last_name", "phone_number", "email", "post_code", "zip_code", "zip", "postal_code", "date_of_birth",
  "dob", "city", "state", "province", "country", "street_address", "gender", "job_title", "company_name", "work_email", "work_phone_number",
]);

const first = (f: MetaFieldData | undefined) => (f?.values ?? []).map((v) => String(v ?? "").trim()).filter(Boolean).join(", ");

function truthy(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v === 1;
  const s = String(v ?? "").trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "oui";
}

/** A form checkbox about WhatsApp messages (its text names WhatsApp), not about calls. */
export function isWhatsAppBox(text: string | undefined): boolean {
  return /whats\s*app/i.test(text ?? "");
}

/** "Marie-Claire Dupont Martin" -> prénom "Marie-Claire", nom "Dupont Martin". */
export function splitFullName(full: string): { prenom: string; nom: string } {
  const parts = full.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!parts.length) return { prenom: "", nom: "" };
  return { prenom: parts[0], nom: parts.slice(1).join(" ") };
}

/** A Meta phone ("+33612345678", "0612345678", "+212 6 ...") in the CRM's form. */
export function metaPhone(raw: string): { phone: string; lineType: LineType; waId: string } {
  const national = nationalPhone(raw);
  if (national) return { phone: national, lineType: lineTypeOf(national), waId: waIdOf(national) };
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 8 && digits.length <= 15) return { phone: `+${digits.replace(/^00/, "")}`, lineType: "AUTRE", waId: "" };
  return { phone: "", lineType: "AUTRE", waId: "" };
}

/** Santé / Auto from the names Meta gives (campaign first: it is the one the user chooses). */
export function produitOf(names: (string | undefined)[]): Produit3 {
  for (const n of names) {
    const s = (n ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (!s) continue;
    if (/\b(sante|mutuelle|dentaire|hospi|optique|senior)/.test(s)) return "SANTE";
    if (/\b(auto|voiture|vtc|permis|vehicule|moto|malus|conducteur)/.test(s)) return "AUTO";
  }
  return "AUTRE";
}

/** Meta gives birth dates as MM/DD/YYYY (US); a first number above 12 can only be a day. */
export function metaBirthDate(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return birthDate(raw);
  const [a, b] = [Number(m[1]), Number(m[2])];
  const [day, month] = a > 12 ? [a, b] : [b, a];
  return birthDate(`${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
}

/** Machine key of a custom question ("quelle_est_votre_situation_?") as a readable fallback. */
function humanKey(key: string): string {
  const s = key.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : key;
}

/** The option's wording when Meta gives the option's key, else the value itself. */
function optionText(q: MetaQuestion | undefined, value: string): string {
  const o = q?.options?.find((x) => x.key === value || x.value === value);
  return o?.value?.trim() || value.replace(/_/g, " ");
}

/**
 * SMS verification, when Meta puts it on the lead. Meta has no documented field for it; it is
 * looked for under the names its exports use, else "" ("not given by Meta").
 */
export function phoneVerificationOf(raw: MetaLeadRaw): "VERIFIE" | "IGNORE" | "" {
  const candidates: unknown[] = [];
  for (const [k, v] of Object.entries(raw)) if (/verif/i.test(k)) candidates.push(v);
  for (const f of raw.field_data ?? []) if (/verif/i.test(f.name)) candidates.push(first(f));
  for (const v of candidates) {
    const s = String(v ?? "").trim().toLowerCase();
    if (!s) continue;
    if (truthy(v) || /^(verified|verifie|vérifié|success)/.test(s)) return "VERIFIE";
    if (/^(0|false|no|non|skip|skipped|ignor|unverified|not_verified)/.test(s)) return "IGNORE";
  }
  return "";
}

export function readMetaLead(raw: MetaLeadRaw, form: MetaForm | null): MetaLeadInput | null {
  const id = String(raw.id ?? "").trim();
  if (!/^\d{5,25}$/.test(id)) return null;
  const created = raw.created_time ? new Date(raw.created_time) : new Date();
  const createdAt = Number.isNaN(created.getTime()) ? new Date() : created;

  const fields = new Map<string, MetaFieldData>();
  for (const f of raw.field_data ?? []) if (f && typeof f.name === "string") fields.set(f.name.toLowerCase(), f);
  const get = (...keys: string[]) => {
    for (const k of keys) {
      const v = first(fields.get(k));
      if (v) return v;
    }
    return "";
  };

  let { prenom, nom } = splitFullName(get("full_name"));
  if (get("first_name") || get("last_name")) {
    prenom = get("first_name") || prenom;
    nom = get("last_name") || nom;
  }
  const phone = metaPhone(get("phone_number", "work_phone_number"));

  // The form's own questions, in its order; then any field the form no longer lists.
  const questions = (form?.questions ?? []).filter((q) => q.key && !STANDARD.has(q.key.toLowerCase()) && (q.type ?? "CUSTOM") === "CUSTOM");
  const answers: { question: string; answer: string }[] = [];
  const done = new Set<string>();
  for (const q of questions) {
    const f = fields.get(q.key!.toLowerCase());
    if (!f) continue;
    done.add(q.key!.toLowerCase());
    const values = (f.values ?? []).map((v) => optionText(q, String(v ?? "").trim())).filter(Boolean);
    if (values.length) answers.push({ question: clean(q.label || humanKey(q.key!), 200), answer: clean(values.join(", "), 500) });
  }
  for (const [k, f] of fields) {
    if (done.has(k) || STANDARD.has(k) || /verif/i.test(k)) continue;
    const v = first(f);
    if (v) answers.push({ question: clean(humanKey(f.name), 200), answer: clean(v.replace(/_/g, " "), 500) });
  }

  // Consents: a checkbox whose text mentions WhatsApp is the WhatsApp consent; every other
  // checkbox is about calls. Consent to be called: every required call checkbox ticked (all of
  // them when none is marked required).
  const responses = raw.custom_disclaimer_responses ?? [];
  const boxes = form?.checkboxes ?? [];
  const ticked = new Set(responses.filter((r) => truthy(r.is_checked)).map((r) => String(r.checkbox_key ?? "")));
  const waKeys = new Set(boxes.filter((b) => isWhatsAppBox(b.text)).map((b) => String(b.key ?? "")));
  const callBoxes = boxes.filter((b) => !waKeys.has(String(b.key ?? "")));
  const callResponses = responses.filter((r) => !waKeys.has(String(r.checkbox_key ?? "")));
  const callTicked = new Set([...ticked].filter((k) => !waKeys.has(k)));
  const required = callBoxes.filter((b) => b.is_required !== false);
  const consentCall = callResponses.length > 0 && (required.length
    ? required.every((b) => callTicked.has(String(b.key ?? "")) || (required.length === 1 && callTicked.size > 0))
    : callTicked.size === callResponses.length);
  const tickedText = callBoxes.filter((b) => callTicked.has(String(b.key ?? ""))).map((b) => (b.text ?? "").trim()).filter(Boolean);
  const consentCallText = consentCall ? clean(tickedText.join(" / ") || "Case d'accord d'appel cochée dans le formulaire Meta", 600) : "";
  const waTicked = boxes.filter((b) => waKeys.has(String(b.key ?? "")) && ticked.has(String(b.key ?? "")));
  const consentWhatsapp = waTicked.length > 0;
  const consentWhatsappText = consentWhatsapp ? clean(waTicked.map((b) => (b.text ?? "").trim()).join(" / "), 600) : "";

  const formName = clean(form?.name ?? "", 200);
  return {
    metaLeadId: id,
    createdAt,
    receivedDay: parisClock(createdAt).ymd,
    produit: produitOf([raw.campaign_name, formName, raw.adset_name, raw.ad_name]),
    prenom: clean(prenom, 80),
    nom: clean(nom, 80),
    ...phone,
    email: clean(get("email", "work_email").toLowerCase(), 160),
    codePostal: clean(get("post_code", "zip_code", "zip", "postal_code"), 12),
    dateNaissance: metaBirthDate(get("date_of_birth", "dob")),
    consentCall,
    consentCallText,
    consentWhatsapp,
    consentWhatsappText,
    phoneVerified: phoneVerificationOf(raw),
    answers,
    form: { id: String(raw.form_id ?? form?.id ?? ""), name: formName },
    campaign: { id: String(raw.campaign_id ?? ""), name: clean(raw.campaign_name ?? "", 200) },
    adset: { id: String(raw.adset_id ?? ""), name: clean(raw.adset_name ?? "", 200) },
    ad: { id: String(raw.ad_id ?? ""), name: clean(raw.ad_name ?? "", 200) },
    platform: clean(String(raw.platform ?? ""), 20).toLowerCase(),
    isOrganic: truthy(raw.is_organic),
  };
}

/** Key of a prospect deleted on request (GDPR), by number: a later import never brings them back. */
export function deletedPhoneKey(phone: string): string {
  return `d:${sha256(`deleted:${phone}`)}`;
}
