// src/lib/whatsapp/adPrefill.ts
//
// A client who taps a Meta "click to WhatsApp" ad opens WhatsApp with a message already
// written (the ad's prefilled message). Meta should also attach the ad (referral, ctwa_clid)
// to that message, but it often does not, so the client would not be counted as coming
// from an ad. This recognises the prefilled messages themselves: the first message of a
// conversation started by the client that matches one of them marks the conversation as
// "from a Meta ad" (column adPrefill). The referral, when Meta sends it, stays the main
// signal: it alone carries the click id the Conversions API needs (src/lib/whatsapp/capi.ts).
//
// Extra prefilled messages (new ads) can be declared without a deploy in the env var
// WHATSAPP_AD_PREFILLS, a JSON array of strings: ["Bonjour, je veux un devis auto.", ...].

/** Meta's default prefilled messages, and those of the ALM ads (Santé, Auto). */
const BUILT_IN = [
  // Meta defaults (the ad has no custom message).
  "Hello! Can I get more info on this?",
  "Bonjour ! Puis-je en savoir plus à ce sujet ?",
  "Bonjour ! Puis-je obtenir plus d'informations à ce sujet ?",
  // ALM Santé ads.
  "Bonjour, je voudrais un devis gratuit pour une mutuelle senior.",
  "Bonjour, je voudrais un devis gratuit pour une mutuelle après 55 ans.",
  "Bonjour, je voudrais un devis gratuit pour mieux couvrir mes frais dentaires.",
  "Bonjour, Ma cotisation augmente. Puis-je avoir un devis gratuit ?",
  // ALM Auto ads.
  "Bonjour, j'ai le permis mais je n'ai jamais été assuré.",
];

/** Beginnings shared by the ALM ads' messages ("Bonjour, je voudrais un devis gratuit pour …"). */
const BUILT_IN_PREFIXES = ["je voudrais un devis gratuit", "puis-je avoir un devis gratuit"];

/** Lower case, no accents, letters and digits only: typos in punctuation or spacing don't matter. */
export function normalizePrefill(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Drops a leading greeting ("bonjour", "bounjour", "hello"…) so it is not part of the match. */
function withoutGreeting(normalized: string): string {
  return normalized.replace(/^(bonjour|bounjour|bonsoir|hello|hi|salut)\s+/, "");
}

function extraPrefills(): string[] {
  const raw = process.env.WHATSAPP_AD_PREFILLS;
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string" && s.trim() !== "") : [];
  } catch {
    console.error("[whatsapp] WHATSAPP_AD_PREFILLS is not a JSON array of strings: ignored");
    return [];
  }
}

let cache: { raw: string | undefined; known: Set<string> } | null = null;

function knownPrefills(): Set<string> {
  const raw = process.env.WHATSAPP_AD_PREFILLS;
  if (!cache || cache.raw !== raw) {
    cache = { raw, known: new Set([...BUILT_IN, ...extraPrefills()].map((t) => withoutGreeting(normalizePrefill(t)))) };
  }
  return cache.known;
}

/**
 * True when `body` is a Meta ad's prefilled message (exactly, give or take punctuation,
 * accents and the greeting, or one of the ALM ads' shared beginnings).
 */
export function isAdPrefill(body: string | null | undefined): boolean {
  if (!body) return false;
  const n = withoutGreeting(normalizePrefill(body));
  if (!n) return false;
  if (knownPrefills().has(n)) return true;
  return BUILT_IN_PREFIXES.some((p) => n.startsWith(normalizePrefill(p)));
}
