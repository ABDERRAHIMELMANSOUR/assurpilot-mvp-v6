// src/lib/whatsapp/welcomeRules.ts
//
// The automatic WhatsApp welcome (src/lib/whatsapp/welcome.ts) as pure functions: no
// database, no network, so the wording and the reading of the client's answers can be
// checked on their own (scripts/check-wa-welcome.ts).
//
// The journey, once per conversation the CLIENT opened (state in wa_conversations.welcomeState):
//
//   (client's first message)
//        │  adviser assigned          no adviser yet
//        ▼                                  ▼
//      ASKED  ◄──────── assigned soon ── WAITING_OWNER ── too late ──► SKIPPED
//        │  "Par messages" ──────────────────────────────────────────► MESSAGES (manual)
//        │  "RDV téléphonique"
//        ▼
//    ASKED_SLOT ── slot given ──► CALLBACK (manual, slot saved and shown to the adviser)
//        │  "ok", or a day without an hour: asked again, once
//        └─ a question, a refusal, "are you an AI?" ──► MANUAL (the adviser answers)
//
// Anything else ends the automation for good: MANUAL (the adviser wrote, or the client
// answered something else), EXPIRED (no answer within 24 h), FAILED (Meta refused).
// The journey never starts again: a state, once set, never goes back to null.

export const WELCOME_STATES = [
  "WAITING_OWNER", "ASKED", "ASKED_SLOT", "MESSAGES", "CALLBACK", "MANUAL", "EXPIRED", "FAILED", "SKIPPED",
] as const;
export type WelcomeState = (typeof WELCOME_STATES)[number];

/** States in which the automation may still write to the client. */
export const ACTIVE_WELCOME_STATES: WelcomeState[] = ["WAITING_OWNER", "ASKED", "ASKED_SLOT"];

export function isActiveWelcome(state: string | null | undefined): boolean {
  return !!state && (ACTIVE_WELCOME_STATES as string[]).includes(state);
}

export const WELCOME_LABEL: Record<WelcomeState, string> = {
  WAITING_OWNER: "Accueil auto : en attente d'un conseiller",
  ASKED: "Accueil auto : choix du client attendu",
  ASKED_SLOT: "Accueil auto : créneau d'appel attendu",
  MESSAGES: "Le client préfère les messages",
  CALLBACK: "Rendez-vous téléphonique demandé",
  MANUAL: "Accueil auto arrêté (mode manuel)",
  EXPIRED: "Accueil auto : pas de réponse du client",
  FAILED: "Accueil auto : envoi refusé par Meta",
  SKIPPED: "Pas d'accueil auto",
};

/** A conversation older than this at its first evaluation is not new: never greeted. */
export const WELCOME_NEW_CONVERSATION_MS = 30 * 60 * 1000;
/** A conversation that waited for an adviser is still greeted if assigned within this delay. */
export const WELCOME_ASSIGN_MAX_MS = 2 * 60 * 60 * 1000;
/** Without an answer from the client after this, the automation stops (Meta's window too). */
export const WELCOME_STEP_MAX_MS = 24 * 60 * 60 * 1000;

/** Reply buttons of the greeting (ids come back in Meta's interactive reply; titles ≤ 20 characters). */
export const WELCOME_BUTTONS = [
  { id: "wa_welcome_messages", title: "Par messages" },
  { id: "wa_welcome_call", title: "RDV téléphonique" },
] as const;

export type WelcomeChoice = "MESSAGES" | "CALL";

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The client's choice in their answer to the greeting, or null when it is not clearly one
 * of the two (the adviser then takes over). A tap on a button comes back as its title.
 */
export function parseWelcomeChoice(raw: string): WelcomeChoice | null {
  const t = fold(raw);
  if (!t) return null;
  if (t === fold(WELCOME_BUTTONS[0].title) || t === WELCOME_BUTTONS[0].id) return "MESSAGES";
  if (t === fold(WELCOME_BUTTONS[1].title) || t === WELCOME_BUTTONS[1].id) return "CALL";
  // The text fallback of the greeting asks for 1 or 2.
  const digit = /^[^\p{L}\d]*([12])[^\p{L}\d]*$/u.exec(t);
  if (digit) return digit[1] === "1" ? "MESSAGES" : "CALL";

  // "pas d'appel", "pas de rendez-vous", "pas besoin d'appeler": the client prefers writing.
  if (/\b(pas|sans) (besoin )?(d'|de |d )?(un |une |m'|me )?(appel|rdv|rendez|telephon)/.test(t)) return "MESSAGES";
  const call = /\b(appel\w*|rappel\w*|rdv|rendez[ -]?vous|telephon\w*|coup de fil|call)\b/.test(t);
  const write = /\b(messages?|whatsapp|ecri\w*|texto|sms|chat|par ici)\b/.test(t);
  if (call && !write) return "CALL";
  if (write && !call) return "MESSAGES";
  return null;
}

/** The slot as the client wrote it, kept as given (one line, 200 characters at most), or null. */
export function cleanSlot(raw: string): string | null {
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t || /^\[.*\]$/.test(t)) return null; // "[Image]", "[unsupported]"...: not a slot
  return t.length > 200 ? t.slice(0, 199) + "…" : t;
}

/** A French national number shown in pairs ("03 74 47 03 62"); anything else as given. */
export function formatAdviserPhone(raw: string | null | undefined): string {
  const t = String(raw ?? "").trim();
  if (!t) return "";
  let d = t.replace(/[^\d+]/g, "");
  if (d.startsWith("+33")) d = "0" + d.slice(3);
  else if (d.startsWith("0033")) d = "0" + d.slice(4);
  if (/^0\d{9}$/.test(d)) return d.replace(/(\d{2})(?=\d)/g, "$1 ");
  return t;
}

/** The client's first name from their WhatsApp profile name, or "" when it is not a plain name. */
export function clientFirstName(profileName: string): string {
  const words = profileName.normalize("NFC").trim().split(/\s+/);
  const first = words[0] ?? "";
  return /^[\p{L}][\p{L}'-]{1,29}$/u.test(first) ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : "";
}

/** "Anita morel", "SARAH LAURENT" -> "Anita Morel", "Sarah Laurent", as a person signs. */
export function tidyName(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

/**
 * The client asks whether they are talking to a machine. The automation never answers that:
 * it stops and the adviser replies in person. ("boîte automatique" is about their car.)
 */
export function asksIfAutomated(raw: string): boolean {
  const t = fold(raw);
  return (
    /\b(robots?|chat ?bot|bot|ia|chat ?gpt|intelligen\w* artif\w*)\b/.test(t) ||
    /\b(messages?|reponses?|repondeur) (est |sont |c'est )?(automati\w*|auto)\b/.test(t) ||
    /\b(vraie? personne|(un|une|etes|es) (vrai )?humaine?)\b/.test(t)
  );
}

export type SlotReading =
  /** Enough to call: an hour or a part of the day, or "now". `when` is said back to the client. */
  | { kind: "SLOT"; when: string }
  /** A day without an hour. */
  | { kind: "DAY"; when: string }
  /** "ok", "oui merci", a thumb up: agrees, but gives no time. */
  | { kind: "ACK" }
  /** Would rather write than be called. */
  | { kind: "MESSAGES" }
  /** Anything else: for the adviser. */
  | { kind: "OTHER" };

const DAY =
  /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|apres[- ]demain|demain|aujourd'? ?hui|ajd|week[- ]?end|semaine|\d{1,2}\/\d{1,2}|\d{1,2} (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))\b/g;
const HOUR = /\b([01]?\d|2[0-3]) ?(?:h(?:eures?)?|:)(?: ?([0-5]\d))?(?![\w:])/g;
const PART = /\b(matin(?:ee)?|apres[- ]?midi|aprem|soir(?:ee)?|midi|journee)\b/g;
const ANYTIME = /\b(maintenant|tout de suite|immediatement|des que possible|quand vous (?:voulez|pouvez)|n'importe quand)\b/;
const REFUSAL = /\b(pas (?:trop |encore )?(?:dispo\w*|possible|libre|la|demain|aujourd|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|maintenant)|(?:peux|peut|pourrai|veux) pas|impossible|non)\b/;
/** Words that change the meaning of the hour next to them: the slot is not said back. */
const NUANCE = /\b(avant|apres(?![- ]?(?:midi|demain))|entre|partir|jusqu\w*|fini\w*|ou|sauf|dans|depuis|travail\w*|prochaine?|semaine|week[- ]?end)\b/;
const ACK_WORDS = new Set(
  "ok okay oui d'accord daccord dac ca marche va c'est cest bon parfait impeccable nickel super tres bien merci beaucoup bonjour bonsoir entendu volontiers avec plaisir svp note".split(" ")
);

const DAY_SAID: Record<string, string> = { "apres demain": "après-demain", "apres-demain": "après-demain" };

/** What the client's answer to "when shall I call you?" says. */
export function readSlot(raw: string): SlotReading {
  const t = fold(raw).replace(/\bbonne (fin de )?(journee|soiree|matinee|apres[- ]?midi)\b/g, " ");
  // Media ("[Image]") and long explanations are for a person to read.
  if (/^\[.*\]$/.test(t) || t.length > 160) return { kind: "OTHER" };
  const days = t.match(DAY) ?? [];
  const hours = Array.from(t.matchAll(HOUR));
  const parts = t.match(PART) ?? [];
  const timed = hours.length > 0 || parts.length > 0;

  // "par message plutôt, je travaille jusqu'à 17 h": the hour is not one for a call.
  if (parseWelcomeChoice(raw) === "MESSAGES" && !/^\s*[12]\s*$/.test(t)) return timed ? { kind: "OTHER" } : { kind: "MESSAGES" };
  if (REFUSAL.test(t)) return { kind: "OTHER" };

  const day = days.length === 1 ? DAY_SAID[days[0]] ?? days[0] : "";
  const sayable = days.length <= 1 && !NUANCE.test(t) && !/^(ajd|\d)/.test(day);
  const dayText = /^aujourd/.test(day) ? "aujourd'hui" : day;
  if (timed) {
    let when = "";
    if (sayable && hours.length === 1 && parts.length === 0) {
      when = `${dayText} vers ${Number(hours[0][1])}h${hours[0][2] && hours[0][2] !== "00" ? hours[0][2] : ""}`.trim();
    } else if (sayable && dayText && dayText !== "aujourd'hui" && hours.length === 0 && parts.length === 1) {
      const p = parts[0];
      when = `${dayText} ${/^(apres|aprem)/.test(p) ? "après-midi" : /^matin/.test(p) ? "matin" : /^soir/.test(p) ? "soir" : p === "midi" ? "midi" : "dans la journée"}`;
    }
    return { kind: "SLOT", when: when || "à ce moment-là" };
  }
  if (ANYTIME.test(t)) return { kind: "SLOT", when: "dès que possible" };
  if (days.length) return { kind: "DAY", when: sayable ? dayText : "" };

  const words = t.replace(/[^\p{L}' ]/gu, " ").split(/\s+/).filter(Boolean);
  if (words.every((w) => ACK_WORDS.has(w)) && !/[?\d]/.test(t)) return { kind: "ACK" };
  return { kind: "OTHER" };
}

/** Does the text name a day ("jeudi", "demain", "12/01")? */
export function namesDay(raw: string): boolean {
  return (fold(raw).match(DAY) ?? []).length > 0;
}

/** "14" or "vers 14", once we asked "vers quelle heure ?": an hour like any other. */
export function hourAnswer(raw: string): string {
  const m = /^\s*(?:(?:vers|a|à)\s+)?(\d{1,2})\s*[.!]?\s*$/i.exec(raw);
  return m && Number(m[1]) >= 7 && Number(m[1]) <= 21 ? `${m[1]}h` : raw;
}

// The wording. It follows how the advisers themselves write to clients: one idea, one
// question, no emoji, no list, nothing repeated. The inbox marks each one as automatic for the
// team; none of them says it was typed by hand, and the client who asks gets the adviser.

export type WelcomeTexts = { adviser: string; client: string };

/** Step 1: who will take care of them, and messages or a call? Same text with or without the buttons. */
export function greetingText({ adviser, client }: WelcomeTexts): string {
  const hello = client ? `Bonjour ${client},` : "Bonjour,";
  return `${hello} c'est ${tidyName(adviser)}, je m'occupe de votre demande.\n\nOn continue par messages ici, ou vous préférez que je vous appelle ?`;
}

/** Step 2: which day and time suits the client for the call. */
export function askSlotText(): string {
  return "D'accord, je vous appelle quand ? Dites-moi le jour et vers quelle heure.";
}

/** Step 2 again, once: the client agreed but gave no time, or gave a day without an hour. */
export function askAgainText(day: string | null): string {
  if (day === null) return "Vous êtes disponible quel jour, et vers quelle heure ?";
  return day ? `Très bien pour ${day}, vers quelle heure ?` : "Très bien, vers quelle heure ?";
}

/** Step 3: when the adviser calls, and from which number. */
export function confirmText(when: string, phone: string): string {
  return `C'est noté, je vous appelle ${when}${phone ? ` depuis le ${phone}` : ""}.`;
}
