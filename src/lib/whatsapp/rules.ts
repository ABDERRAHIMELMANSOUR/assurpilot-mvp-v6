// src/lib/whatsapp/rules.ts
//
// The WhatsApp rules the app enforces, as pure functions (no database, no
// network) so they behave the same in every route and in the UI.

/** Meta's customer-service window: free-form messages only within 24 h of the client's last message. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type WindowState = {
  open: boolean;
  /** When the window closes (null when it was never opened on this number). */
  closesAt: Date | null;
};

/**
 * Is free text allowed from `sendingPhoneNumberId` right now?
 *
 * The window belongs to one business number: a client who wrote to the main
 * number has opened nothing on the backup. So after a switch to the backup, a
 * client can only receive a template until they answer on the backup.
 */
export function serviceWindow(
  conv: { lastInboundAt: Date | string | null; lastInboundPhoneNumberId: string | null },
  sendingPhoneNumberId: string,
  now: Date = new Date()
): WindowState {
  if (!conv.lastInboundAt) return { open: false, closesAt: null };
  const closesAt = new Date(new Date(conv.lastInboundAt).getTime() + SERVICE_WINDOW_MS);
  const sameNumber = !!sendingPhoneNumberId && conv.lastInboundPhoneNumberId === sendingPhoneNumberId;
  return { open: sameNumber && closesAt.getTime() > now.getTime(), closesAt: sameNumber ? closesAt : null };
}

/**
 * What the adviser may send now:
 *   - "open"              : the client's 24-hour window is open: text, files, voice, templates;
 *   - "awaiting_reply"    : the adviser sent a template while the window was closed (first
 *                           message, or relaunch), less than 24 h ago: nothing more until
 *                           the client answers, so a client who has not replied is never
 *                           sent a second message;
 *   - "template_required" : the window is closed and nothing is pending: one template only.
 * `lastOutAt` is the adviser's last message that did not fail.
 */
export type ComposerState = "open" | "awaiting_reply" | "template_required";

export function composerState(
  conv: { lastInboundAt: Date | string | null; lastInboundPhoneNumberId: string | null },
  lastOutAt: Date | string | null,
  sendingPhoneNumberId: string,
  now: Date = new Date()
): { state: ComposerState; window: WindowState; awaitingUntil: Date | null } {
  const window = serviceWindow(conv, sendingPhoneNumberId, now);
  if (window.open) return { state: "open", window, awaitingUntil: null };
  if (lastOutAt) {
    const out = new Date(lastOutAt).getTime();
    const lastIn = conv.lastInboundAt ? new Date(conv.lastInboundAt).getTime() : null;
    const until = out + SERVICE_WINDOW_MS;
    // Only a message sent while the window was closed (a first template, or a relaunch after
    // 24 h without reply) waits for the client; a reply sent inside the window does not.
    const sentWindowClosed =
      lastIn === null || out >= lastIn + SERVICE_WINDOW_MS || conv.lastInboundPhoneNumberId !== sendingPhoneNumberId;
    if (sentWindowClosed && until > now.getTime()) {
      return { state: "awaiting_reply", window, awaitingUntil: new Date(until) };
    }
  }
  return { state: "template_required", window, awaitingUntil: null };
}

export const COMPOSER_LABEL: Record<ComposerState, string> = {
  open: "24 h ouverte",
  awaiting_reply: "En attente du client",
  template_required: "Modèle requis",
};

// ─── Message statuses ────────────────────────────────────────────────────────
//
// Outgoing: pending (saved, not yet accepted by Meta) -> sent -> delivered -> read,
// or failed. Meta's status webhooks can arrive out of order (a "delivered" after
// the "read"), so a status only ever moves forward; "failed" wins over anything
// short of "read".
export const OUT_STATUSES = ["pending", "sent", "delivered", "read", "failed"] as const;
export type OutStatus = (typeof OUT_STATUSES)[number];

const RANK: Record<string, number> = { pending: 0, sent: 1, delivered: 2, failed: 3, read: 4 };

export function isKnownStatus(s: string): s is OutStatus {
  return (OUT_STATUSES as readonly string[]).includes(s);
}

/** The status to keep when `incoming` arrives for a message currently at `current`. */
export function nextStatus(current: string, incoming: string): string {
  if (!isKnownStatus(incoming)) return current;
  const a = RANK[current] ?? -1;
  return RANK[incoming] > a ? incoming : current;
}

export const STATUS_LABEL: Record<string, string> = {
  received: "Reçu",
  pending: "En cours d'envoi",
  sent: "Envoyé",
  delivered: "Distribué",
  read: "Lu",
  failed: "Échec",
};

// ─── Templates ──────────────────────────────────────────────────────────────
//
// The approved templates. Their variables are filled in at send time; how many
// each one takes is in WHATSAPP_TEMPLATE_PARAMS (JSON, e.g.
// {"alm_confirmation_demande":2}) until the final wording is known.
//
// Each template belongs to one or more pôles (SANTE_ALM, AUTO_ALM, SANTE_CPA,
// AUTO_CPA): an adviser only sees and sends the templates of their own pôle (their
// team). The three ALM templates are Santé ALM; alm_auto_premier_contact is Auto ALM.
// WHATSAPP_TEMPLATES (JSON array) adds templates approved later in Meta, or changes the
// pôles of an existing one, without a code change:
//   [{"name":"alm_auto_confirmation","label":"Confirmation (Auto)","poles":["AUTO_ALM"]}]
export const TEMPLATE_POLES = ["SANTE_ALM", "AUTO_ALM", "SANTE_CPA", "AUTO_CPA"] as const;
export type TemplatePole = (typeof TEMPLATE_POLES)[number];

export type TemplateDef = {
  name: string;
  label: string;
  poles: TemplatePole[];
  /** 1-based variable the server fills with the adviser's name (default 2). */
  adviserParam?: number;
  /**
   * 1-based variable holding the text the adviser types: the template is only a frame around
   * it, so a client whose 24-hour window is closed can be written to in one's own words.
   */
  freeParam?: number;
};

export const TEMPLATES: readonly TemplateDef[] = [
  { name: "alm_confirmation_demande", label: "Confirmation de demande", poles: ["SANTE_ALM"] },
  { name: "alm_appel_sans_reponse", label: "Appel sans réponse", poles: ["SANTE_ALM"] },
  { name: "alm_appel_manque", label: "Appel manqué", poles: ["SANTE_ALM"] },
  // Auto ALM (number +33 7 80 90 05 34): to be created and approved in that number's account.
  { name: "alm_auto_premier_contact", label: "Premier contact (Auto)", poles: ["AUTO_ALM"] },
  // The message box of a closed conversation (FREE_TEMPLATE_BODY), one per account.
  { name: "alm_message_conseiller", label: "Message libre", poles: ["SANTE_ALM"], adviserParam: 1, freeParam: 2 },
  { name: "alm_message_conseiller_auto", label: "Message libre (Auto)", poles: ["AUTO_ALM"], adviserParam: 1, freeParam: 2 },
];

/** The text to submit to Meta for the two "Message libre" templates. {{1}}: adviser, {{2}}: what they typed. */
export const FREE_TEMPLATE_BODY =
  "Bonjour, c'est {{1}}, votre conseiller ALM Assurances.\n\n{{2}}\n\nVous pouvez me répondre directement ici, sur WhatsApp.";

/**
 * Who gets the message box of a closed conversation: administrators only, and only for a client
 * who has already written to us (never a first contact). Their message may also follow a template
 * the client has not answered yet: Meta allows it, "awaiting_reply" is the app's own rule.
 */
export function mayWriteFree(role: string, conv: { lastInboundAt: Date | string | null }): boolean {
  return role === "ADMINISTRATEUR" && conv.lastInboundAt !== null;
}

/** Longest free message: Meta limits the whole template, frame included, to 1024 characters. */
export const FREE_TEXT_MAX = 800;

const NAME_RE = /^[a-z0-9_]{1,512}$/;

/** The templates the app knows: the built-in ones, completed by WHATSAPP_TEMPLATES. */
export function templateDefs(raw = process.env.WHATSAPP_TEMPLATES ?? ""): TemplateDef[] {
  const out = new Map<string, TemplateDef>(TEMPLATES.map((t) => [t.name, { ...t, poles: [...t.poles] }]));
  if (!raw.trim()) return [...out.values()];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) throw new Error("not an array");
    for (const item of parsed as Record<string, unknown>[]) {
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      if (!NAME_RE.test(name)) continue;
      const poles = Array.isArray(item.poles)
        ? (item.poles as unknown[]).filter((p): p is TemplatePole => (TEMPLATE_POLES as readonly unknown[]).includes(p))
        : out.get(name)?.poles ?? [];
      if (!poles.length) continue;
      const label = typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 80) : out.get(name)?.label ?? name;
      out.set(name, { ...out.get(name), name, label, poles });
    }
  } catch {
    console.error("[whatsapp] WHATSAPP_TEMPLATES is not a valid JSON array; ignored");
  }
  return [...out.values()];
}

export function isTemplateName(name: string): boolean {
  return templateDefs().some((t) => t.name === name);
}

/**
 * May this template be sent in a conversation of an adviser of `pole`? An adviser whose
 * team names no pôle (or an unassigned conversation) is not restricted.
 */
export function templateAllowedFor(t: { poles: readonly string[] }, pole: string | null): boolean {
  return !pole || t.poles.includes(pole);
}

/** Expected number of body variables per template, from the environment (default 0 = unknown, free). */
export function templateParamCounts(raw = process.env.WHATSAPP_TEMPLATE_PARAMS ?? ""): Record<string, number> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 0 && n <= 20) out[k] = n;
    }
    return out;
  } catch {
    console.error("[whatsapp] WHATSAPP_TEMPLATE_PARAMS is not valid JSON; ignored");
    return {};
  }
}

/** Highest {{n}} in a body text (Meta numbers variables 1..n without gaps). */
export function countPlaceholders(body: string): number {
  let max = 0;
  for (const m of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** The body with {{n}} replaced by params[n-1]; a missing value stays as {{n}}. */
export function renderTemplate(body: string, params: string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => {
    const v = params[Number(n) - 1];
    return v ? v : whole;
  });
}

/** Short text for the conversation list. */
export function preview(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
}

/**
 * A client number typed by an adviser -> WhatsApp id (country code + number,
 * digits only), or "" when it cannot be a valid number.
 *   "06 12 34 56 78" / "+33 6 12 34 56 78" / "0033612345678" / "33612345678" -> "33612345678"
 *   "+32 470 12 34 56" / "0032470123456"                                     -> "32470123456"
 * A national number (one leading 0) is read as French.
 */
export function toWaId(input: string): string {
  const raw = String(input ?? "").trim();
  if (!/^[+\d\s().\-/]+$/.test(raw)) return "";
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) {
    // already international
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (/^0[1-9]\d{8}$/.test(digits)) {
    digits = "33" + digits.slice(1);
  } else if (/^[67]\d{8}$/.test(digits)) {
    digits = "33" + digits; // a mobile typed without its leading 0
  }
  // French numbers: exactly 33 + 9 digits, never "330...".
  if (digits.startsWith("33") && !/^33[1-9]\d{8}$/.test(digits)) return "";
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : "";
}

// ─── Lead qualification (clients who came from a Meta ad) ───────────────────
export const LEAD_STATUSES = ["INTERESSE", "CURIEUX", "PAS_INTERESSE"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_LABEL: Record<LeadStatus, string> = {
  INTERESSE: "Intéressé",
  CURIEUX: "Curieux",
  PAS_INTERESSE: "Pas intéressé",
};
export function isLeadStatus(v: unknown): v is LeadStatus {
  return typeof v === "string" && (LEAD_STATUSES as readonly string[]).includes(v);
}

/** A client who came from a Meta ad: Meta's referral, or an ad's prefilled first message. */
export function isFromAd(c: { ctwaClid: string | null; adSourceId: string | null; adPrefillAt: Date | null }): boolean {
  return !!(c.ctwaClid || c.adSourceId || c.adPrefillAt);
}
