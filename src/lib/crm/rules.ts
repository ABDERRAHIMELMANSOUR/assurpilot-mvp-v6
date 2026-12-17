// src/lib/crm/rules.ts
//
// The CRM of the website leads (Relation client › CRM) as pure functions: no database, no
// network, so the request format, the anti-duplicate key, the calendar of the automatic
// messages and their guards can be checked on their own (scripts/check-crm.ts).
//
// Request format (POST /api/leads/web), version "assurpilot.lead.v1":
//   headers  X-Lead-Site: <site code>      X-Lead-Timestamp: <unix seconds>
//            X-Lead-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + raw body)>
//   body     { schema, lead_ref, societe, site, page, produit, civilite, prenom, nom, telephone,
//              email, code_postal, date_naissance, consentement_whatsapp: { valeur, horodatage,
//              texte }, tracking: { utm_*, gclid, fbclid }, details: { ... } }
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SOCIETES = ["ALM", "CPA"] as const;
export type Societe = (typeof SOCIETES)[number];
export const PRODUITS = ["SANTE", "AUTO"] as const;
export type Produit = (typeof PRODUITS)[number];
export const PRODUIT_LABEL: Record<Produit, string> = { SANTE: "Santé", AUTO: "Auto" };

export const LEAD_SCHEMA = "assurpilot.lead.v1";
/** A request signed more than this away from our clock is refused (replay, wrong clock). */
export const SIGNATURE_MAX_SKEW_S = 300;
/** Rate limits: leads per minute per site, and per phone number (all sites). */
export const RATE_PER_SITE_PER_MIN = 60;
export const RATE_PER_PHONE_PER_MIN = 5;

export function isSociete(v: unknown): v is Societe {
  return v === "ALM" || v === "CPA";
}
export function isProduit(v: unknown): v is Produit {
  return v === "SANTE" || v === "AUTO";
}

// ── Signature ──────────────────────────────────────────────────────────────────────────

export function signBody(secret: string, timestamp: string, rawBody: string): string {
  return "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/** "ok", or why the signature is refused. Constant-time comparison. */
export function checkSignature(
  secret: string,
  headers: { timestamp: string | null; signature: string | null },
  rawBody: string,
  nowMs: number = Date.now()
): "ok" | "horodatage" | "signature" {
  const ts = (headers.timestamp ?? "").trim();
  if (!/^\d{9,11}$/.test(ts) || Math.abs(nowMs / 1000 - Number(ts)) > SIGNATURE_MAX_SKEW_S) return "horodatage";
  const given = Buffer.from((headers.signature ?? "").trim().toLowerCase());
  const expected = Buffer.from(signBody(secret, ts, rawBody));
  return given.length === expected.length && timingSafeEqual(given, expected) ? "ok" : "signature";
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// ── Phone ──────────────────────────────────────────────────────────────────────────────

export type LineType = "MOBILE" | "FIXE" | "AUTRE";

/** National form 0XXXXXXXXX, or "" when it is not a French number. */
export function nationalPhone(raw: unknown): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("0033")) d = d.slice(4);
  else if (d.startsWith("33") && (d.length === 11 || d.length === 12)) d = d.slice(2);
  else if (d.startsWith("0") && d.length === 10) d = d.slice(1);
  else if (d.length !== 9) return "";
  // "+33 (0)6 ..." leaves a 0 in front of the nine digits.
  if (d.length === 10 && d.startsWith("0")) d = d.slice(1);
  return /^[1-9]\d{8}$/.test(d) ? `0${d}` : "";
}

export function lineTypeOf(national: string): LineType {
  if (/^0[67]\d{8}$/.test(national)) return "MOBILE";
  if (/^0[1-59]\d{8}$/.test(national)) return "FIXE";
  return "AUTRE";
}

/** Meta's number (33612345678) for a French mobile, "" otherwise. */
export function waIdOf(national: string): string {
  return lineTypeOf(national) === "MOBILE" ? `33${national.slice(1)}` : "";
}

/** "06 •• •• 56 78": the list shows this, the fiche shows the whole number. */
export function maskPhone(national: string): string {
  if (!/^\d{10}$/.test(national)) return national ? "••••" : "";
  return `${national.slice(0, 2)} •• •• ${national.slice(6, 8)} ${national.slice(8, 10)}`;
}

// ── Dates (Paris) ──────────────────────────────────────────────────────────────────────

export type ParisClock = { ymd: string; year: number; month: number; day: number; hour: number; minute: number; weekday: number };

/** Wall clock in Paris. weekday: 0 = Sunday ... 6 = Saturday. */
export function parisClock(at: Date = new Date()): ParisClock {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { ymd: `${get("year")}-${get("month")}-${get("day")}`, year, month, day, hour: Number(get("hour")), minute: Number(get("minute")), weekday };
}

/** Weekday of a calendar date (0 = Sunday), whatever the server's time zone. */
export function weekdayOf(ymd: string): number {
  return new Date(`${ymd}T12:00:00Z`).getUTCDay();
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** AAAA-MM-JJ from "AAAA-MM-JJ" or "JJ/MM/AAAA", or null when it is not a real past date. */
export function birthDate(raw: unknown, today: string = parisClock().ymd): string | null {
  let s = String(raw ?? "").trim();
  const fr = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (fr) s = `${fr[3]}-${fr[2]}-${fr[1]}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  const year = Number(s.slice(0, 4));
  if (year < 1900 || s >= today) return null;
  return s;
}

// ── Sending hours ──────────────────────────────────────────────────────────────────────

/** Monday to Saturday, [from, to) Paris time. */
export const CRM_HOURS = { from: 9, to: 20 } as const;
/** Fêtes and birthdays leave from this hour of their day. */
export const OCCASION_HOUR = 10;
/** A welcome not sent within this time after the lead is given up (stale). */
export const WELCOME_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** No fête / birthday message if a person wrote to this number in this period. */
export const RECENT_HUMAN_MS = 3 * 24 * 60 * 60 * 1000;
/** Retention: a lead whose last contact is older than this is deleted (CNIL, insurance). */
export const RETENTION_DAYS = 3 * 365;
/** The receipt journal is kept this long. */
export const RECEIPT_RETENTION_DAYS = 90;

export function inCrmHours(at: Date = new Date()): boolean {
  const c = parisClock(at);
  return c.weekday !== 0 && c.hour >= CRM_HOURS.from && c.hour < CRM_HOURS.to;
}

// ── Fêtes and birthdays ────────────────────────────────────────────────────────────────

export const FETES = ["NOEL", "NOUVEL_AN"] as const;
export type Fete = (typeof FETES)[number];
export const FETE_LABEL: Record<Fete, string> = { NOEL: "Noël", NOUVEL_AN: "Nouvel An" };
const FETE_DATE: Record<Fete, string> = { NOEL: "12-25", NOUVEL_AN: "01-01" };

export const CRM_TEMPLATE = {
  ANNIVERSAIRE: "crm_anniversaire",
  NOEL: "crm_voeux_noel",
  NOUVEL_AN: "crm_voeux_nouvel_an",
} as const;

/** Texts submitted to Meta (validated by the user before submission). {{1}} = first name. */
export const CRM_TEMPLATE_BODY: Record<keyof typeof CRM_TEMPLATE, string> = {
  ANNIVERSAIRE:
    "Bonjour {{1}}, toute l'équipe d'Assurances Les Mandarins vous souhaite un très joyeux anniversaire ! " +
    "Nous vous souhaitons une belle année, pleine de sérénité. Nous restons à votre écoute ici si vous avez une question.\n\nAssurances Les Mandarins",
  NOEL:
    "Bonjour {{1}}, toute l'équipe d'Assurances Les Mandarins vous souhaite un joyeux Noël et de belles fêtes de fin d'année auprès de vos proches.\n\nAssurances Les Mandarins",
  NOUVEL_AN:
    "Bonjour {{1}}, toute l'équipe d'Assurances Les Mandarins vous présente ses meilleurs vœux pour la nouvelle année : " +
    "santé, bonheur et sérénité pour vous et vos proches.\n\nAssurances Les Mandarins",
};
export const CRM_TEMPLATE_FOOTER = "Répondez STOP pour ne plus recevoir nos messages";

/**
 * Day a fête is sent in `year`: the day itself, or the Saturday before when it falls on a
 * Sunday. The key names the occasion (NOEL-2026), so a fête is sent once a year.
 */
export function feteSendDay(fete: Fete, year: number): { day: string; occasion: string } {
  const day = `${year}-${FETE_DATE[fete]}`;
  return { day: weekdayOf(day) === 0 ? addDays(day, -1) : day, occasion: `${fete}-${year}` };
}

/**
 * Day a birthday is sent in `year`: the birthday (29 February -> 28 in other years), or the
 * Monday after when it falls on a Sunday.
 */
export function birthdaySendDay(birth: string, year: number): { day: string; occasion: string } {
  let md = birth.slice(5);
  if (md === "02-29" && !isLeap(year)) md = "02-28";
  const day = `${year}-${md}`;
  return { day: weekdayOf(day) === 0 ? addDays(day, 1) : day, occasion: `ANNIV-${year}` };
}

export type Occasion = { kind: "FETE" | "ANNIVERSAIRE"; fete?: Fete; day: string; occasion: string; template: string };

/** Occasions whose send day is in [from, to] (inclusive), for one lead's birth date. */
export function occasionsBetween(from: string, to: string, birth: string | null, fetes: readonly Fete[] = FETES): Occasion[] {
  const out: Occasion[] = [];
  const y0 = Number(from.slice(0, 4)) - 1;
  const y1 = Number(to.slice(0, 4)) + 1;
  for (let y = y0; y <= y1; y++) {
    for (const f of fetes) {
      const s = feteSendDay(f, y);
      if (s.day >= from && s.day <= to) out.push({ kind: "FETE", fete: f, ...s, template: CRM_TEMPLATE[f] });
    }
    if (birth) {
      const s = birthdaySendDay(birth, y);
      if (s.day >= from && s.day <= to) out.push({ kind: "ANNIVERSAIRE", ...s, template: CRM_TEMPLATE.ANNIVERSAIRE });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * One automatic message a day per person: when a birthday and a fête fall on the same day,
 * the birthday goes and the fête is skipped.
 */
export function pickForDay(occasions: Occasion[]): Occasion | null {
  return occasions.find((o) => o.kind === "ANNIVERSAIRE") ?? occasions[0] ?? null;
}

// ── STOP ───────────────────────────────────────────────────────────────────────────────

/** Whether an inbound text asks to stop the messages (STOP, Arrêt, Désinscription...). */
export function isStopRequest(text: string): boolean {
  const t = text.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase().replace(/[.!\s]+$/g, "");
  return /^(stop|stop promo|arret|arreter|desinscription|desinscrire|desabonner|unsubscribe|arreter les promotions|stop promotions|ne plus recevoir)$/.test(t);
}

export const STOP_CONFIRMATION =
  "C'est noté : vous ne recevrez plus de messages automatiques de notre part. Vous pouvez toujours nous écrire ici si besoin.";

// ── WhatsApp status of a lead ──────────────────────────────────────────────────────────

export { WA_STATUS_LABEL } from "@/lib/crm/labels";

/** Status of a sent message (wa_messages.status) -> status of the lead. */
export function leadStatusFromMessage(status: string): string {
  switch (status) {
    case "sent": return "ENVOYE";
    case "delivered": return "DELIVRE";
    case "read": return "LU";
    case "failed": return "ECHEC";
    default: return "ENVOYE";
  }
}

// ── Template parameters (the old CRM's keys, never empty) ──────────────────────────────

const VALUE_LABELS: Record<string, Record<string, string>> = {
  situation_mutuelle: {
    aucune: "Non, je n'ai aucune mutuelle santé",
    trop_chere: "Oui, mais elle est trop chère",
    mal_rembourse: "Oui, mais je suis mal remboursé(e)",
    fin_entreprise: "Ma mutuelle d'entreprise s'arrête (retraite)",
  },
  echeance_souscription: {
    immediat: "Immédiatement (sous 15 jours)",
    "1_mois": "Dans le mois",
    "1_3_mois": "Dans 1 à 3 mois",
    plus_3_mois: "Dans plus de 3 mois",
  },
  regime: {
    general: "Régime général (salarié / retraité)",
    agricole: "Régime agricole (MSA)",
    tns: "Indépendant / TNS",
    alsace_moselle: "Alsace-Moselle",
  },
  besoins: {
    hospitalisation: "Hospitalisation",
    dentaire: "Dentaire (prothèses, implants)",
    optique: "Optique (lunettes, lentilles)",
    audition: "Audition (appareils auditifs)",
    medecines_douces: "Médecines douces (ostéo, kiné)",
    complete: "Une couverture complète",
  },
  civilite: { MR: "Monsieur", M: "Monsieur", MME: "Madame" },
};

export function labelFor(field: string, value: unknown): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (field === "besoins") return v.split(/[,;]/).map((x) => x.trim()).filter(Boolean).map((x) => VALUE_LABELS.besoins[x] ?? x).join(", ");
  return VALUE_LABELS[field]?.[v] ?? VALUE_LABELS[field]?.[v.toUpperCase()] ?? v;
}

/** One Meta parameter: one line, at most 200 characters, never empty. */
export function templateParam(value: unknown, fallback: string): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 200) : fallback;
}

export type ParamLead = { civilite: string; prenom: string; nom: string; dateNaissance: string | null; details: Record<string, unknown> | null };

/** The parameter keys an administrator can map to a welcome template's {{1}}, {{2}}... */
export const PARAM_KEYS = [
  "nom_whatsapp", "civilite_nom_whatsapp", "birthdate_whatsapp", "situation_mutuelle_whatsapp",
  "echeance_souscription_whatsapp", "regime_whatsapp", "besoins_whatsapp",
] as const;

export function paramValue(key: string, lead: ParamLead): string {
  const d = lead.details ?? {};
  const first = lead.prenom || lead.nom;
  switch (key) {
    case "nom_whatsapp": return templateParam(first, "Client");
    case "civilite_nom_whatsapp": return templateParam([labelFor("civilite", lead.civilite), first].filter(Boolean).join(" "), "Client");
    case "birthdate_whatsapp": {
      const b = lead.dateNaissance;
      return templateParam(b ? `${b.slice(8, 10)}/${b.slice(5, 7)}/${b.slice(0, 4)}` : "", "non communiquée");
    }
    case "situation_mutuelle_whatsapp": return templateParam(labelFor("situation_mutuelle", d.situation_mutuelle), "Non renseigné");
    case "echeance_souscription_whatsapp": return templateParam(labelFor("echeance_souscription", d.echeance_souscription ?? d.echeance), "Non renseigné");
    case "regime_whatsapp": return templateParam(labelFor("regime", d.regime), "Non renseigné");
    case "besoins_whatsapp": return templateParam(labelFor("besoins", d.besoins), "Non renseigné");
    default: return templateParam("", "Non renseigné");
  }
}

// ── The request body ───────────────────────────────────────────────────────────────────

export type LeadInput = {
  leadRef: string;
  societe: Societe;
  produit: Produit;
  site: string;
  page: string;
  civilite: string;
  prenom: string;
  nom: string;
  phone: string;
  lineType: LineType;
  waId: string;
  email: string;
  codePostal: string;
  dateNaissance: string | null;
  consent: boolean;
  consentAt: Date | null;
  consentText: string;
  utm: Record<string, string>;
  gclid: string;
  details: Record<string, string>;
};

export type LeadCheck = { ok: true; lead: LeadInput } | { ok: false; fields: Record<string, string> };

/** One line of plain text: no control characters, no markup, collapsed spaces. */
export function clean(v: unknown, max: number): string {
  if (v === null || v === undefined || typeof v === "object") return "";
  return String(v).replace(/[\u0000-\u001f\u007f<>{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid"] as const;

export function readLead(body: unknown, today: string = parisClock().ymd): LeadCheck {
  const b = obj(body);
  const fields: Record<string, string> = {};
  if (b.schema !== undefined && b.schema !== LEAD_SCHEMA) fields.schema = `attendu « ${LEAD_SCHEMA} »`;

  const leadRef = clean(b.lead_ref, 80);
  if (!leadRef) fields.lead_ref = "obligatoire (identifiant unique de l'envoi, ex. UUID)";
  else if (!/^[A-Za-z0-9._:-]{8,80}$/.test(leadRef)) fields.lead_ref = "8 à 80 caractères : lettres, chiffres, . _ : -";

  const societe = clean(b.societe, 10).toUpperCase();
  if (!isSociete(societe)) fields.societe = "ALM ou CPA";
  const produit = clean(b.produit, 10).toUpperCase().replace("É", "E");
  if (!isProduit(produit)) fields.produit = "SANTE ou AUTO";

  const site = clean(b.site, 120).toLowerCase();
  if (!site) fields.site = "obligatoire (domaine du site, ex. mutuelle-sante.fr)";

  const rawPhone = clean(b.telephone, 30);
  const phone = nationalPhone(rawPhone);
  if (!rawPhone) fields.telephone = "obligatoire";
  else if (!phone) fields.telephone = "numéro français invalide (ex. 0612345678 ou +33612345678)";

  const email = clean(b.email, 160).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) fields.email = "adresse e-mail invalide";

  const codePostal = clean(b.code_postal, 10).replace(/\s/g, "");
  if (codePostal && !/^\d{5}$/.test(codePostal)) fields.code_postal = "5 chiffres";

  const rawBirth = clean(b.date_naissance, 20);
  const dateNaissance = rawBirth ? birthDate(rawBirth, today) : null;
  if (rawBirth && !dateNaissance) fields.date_naissance = "date réelle passée, AAAA-MM-JJ ou JJ/MM/AAAA";

  const c = obj(b.consentement_whatsapp);
  let consent: boolean | null = null;
  if (typeof c.valeur === "boolean") consent = c.valeur;
  else if (c.valeur !== undefined) {
    const v = String(c.valeur).trim().toLowerCase();
    if (/^(1|true|oui|yes|on)$/.test(v)) consent = true;
    else if (/^(0|false|non|no|off|)$/.test(v)) consent = false;
  }
  if (consent === null) fields["consentement_whatsapp.valeur"] = "obligatoire : true ou false";
  let consentAt: Date | null = null;
  if (consent) {
    const at = new Date(clean(c.horodatage, 40));
    if (!c.horodatage || Number.isNaN(at.getTime())) fields["consentement_whatsapp.horodatage"] = "obligatoire quand valeur = true (ISO 8601)";
    else consentAt = at;
  }

  const t = obj(b.tracking);
  const utm: Record<string, string> = {};
  for (const k of UTM_KEYS) {
    const v = clean(t[k], 200);
    if (v) utm[k] = v;
  }
  const details: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(b.details)).slice(0, 40)) {
    const key = k.replace(/[^A-Za-z0-9_]/g, "").slice(0, 40);
    const val = Array.isArray(v) ? v.map((x) => clean(x, 80)).filter(Boolean).join(",") : clean(v, 300);
    if (key && val) details[key] = val;
  }

  if (Object.keys(fields).length) return { ok: false, fields };
  return {
    ok: true,
    lead: {
      leadRef, societe: societe as Societe, produit: produit as Produit, site,
      page: clean(b.page, 300), civilite: clean(b.civilite, 10).toUpperCase(),
      prenom: clean(b.prenom, 80), nom: clean(b.nom, 80),
      phone, lineType: lineTypeOf(phone), waId: waIdOf(phone),
      email, codePostal, dateNaissance,
      consent: consent === true, consentAt, consentText: consent ? clean(c.texte, 300) : "",
      utm, gclid: clean(t.gclid, 200), details,
    },
  };
}

/** Example body, shown in the settings and in the integration notes. */
export function exampleBody(): Record<string, unknown> {
  return {
    schema: LEAD_SCHEMA,
    lead_ref: "9b2f6c1e-4a7d-4f0e-9a51-0c7e2d3b8a10",
    societe: "ALM",
    site: "mutuelle-sante.fr",
    page: "https://mutuelle-sante.fr/devis",
    produit: "SANTE",
    civilite: "MME",
    prenom: "Prénom",
    nom: "Nom",
    telephone: "06 12 34 56 78",
    email: "exemple@exemple.fr",
    code_postal: "75011",
    date_naissance: "1960-03-17",
    consentement_whatsapp: { valeur: true, horodatage: "2026-12-16T10:41:12+01:00", texte: "J'accepte d'être recontacté par WhatsApp" },
    tracking: { utm_source: "google", utm_medium: "cpc", utm_campaign: "mutuelle-senior", utm_term: "", utm_content: "", gclid: "", fbclid: "" },
    details: { situation_mutuelle: "trop_chere", regime: "general", besoins: "dentaire,optique" },
  };
}
