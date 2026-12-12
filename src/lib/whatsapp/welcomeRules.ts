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

export type WelcomeTexts = { adviser: string; client: string };

/** Step 1: thanks, the adviser introduces themselves, and asks messages or phone appointment. */
export function greetingText({ adviser, client }: WelcomeTexts, withButtons: boolean): string {
  const hello = client ? `Bonjour ${client},` : "Bonjour,";
  const ask = withButtons
    ? "Pour faciliter nos échanges, préférez-vous continuer par messages ici sur WhatsApp, ou fixer un rendez-vous téléphonique ?"
    : "Pour faciliter nos échanges, préférez-vous :\n1️⃣ continuer par messages ici sur WhatsApp\n2️⃣ fixer un rendez-vous téléphonique\n\nRépondez simplement 1 ou 2.";
  return `${hello}\n\nMerci pour votre confiance ! Je suis ${adviser}, votre conseiller.\n\n${ask}`;
}

/** Step 2: which day and time suits the client for the call. */
export function askSlotText(): string {
  return "Avec plaisir ! Quel jour et à quelle heure préférez-vous que je vous appelle ? (par exemple : « mardi vers 14 h »)";
}

/** Step 3: the appointment confirmed with the adviser's full name and the number they will call from. */
export function confirmText(adviser: string, slot: string, phone: string): string {
  const from = phone
    ? `Je suis ${adviser} et je vous appellerai depuis le ${phone}. Pensez à enregistrer ce numéro pour reconnaître mon appel.`
    : `Je suis ${adviser} et je vous appellerai à ce moment-là.`;
  return `C'est noté ✅ Rendez-vous téléphonique : « ${slot} ».\n\n${from}\n\nÀ très vite !`;
}
