// scripts/check-wa-welcome.ts — checks the pure rules of the automatic WhatsApp welcome
// (src/lib/whatsapp/welcomeRules.ts). Run: npx tsx scripts/check-wa-welcome.ts
import assert from "node:assert/strict";
import {
  WELCOME_BUTTONS, askAgainText, askSlotText, asksIfAutomated, cleanSlot, clientFirstName, confirmText, formatAdviserPhone, greetingText, hourAnswer, parseWelcomeChoice, readSlot, tidyName,
} from "../src/lib/whatsapp/welcomeRules";

const cases: [string, "MESSAGES" | "CALL" | null][] = [
  [WELCOME_BUTTONS[0].title, "MESSAGES"],
  [WELCOME_BUTTONS[1].title, "CALL"],
  ["1", "MESSAGES"], ["2", "CALL"], ["2.", "CALL"], [" 1 ", "MESSAGES"],
  ["Par message svp", "MESSAGES"],
  ["je préfère qu'on s'écrive", "MESSAGES"],
  ["Plutôt un rendez-vous téléphonique", "CALL"],
  ["appelez-moi", "CALL"],
  ["Un RDV", "CALL"],
  ["Non, je préfère un rendez-vous", "CALL"],
  ["pas besoin d'appel, par écrit c'est bien", "MESSAGES"],
  ["pas d'appel merci", "MESSAGES"],
  ["Je ne suis pas dispo maintenant, appelez-moi demain", "CALL"],
  ["Bonjour je voudrais un devis mutuelle", null],
  ["Je veux un devis pour 2 personnes", null],
  ["", null],
];
for (const [text, want] of cases) assert.equal(parseWelcomeChoice(text), want, `parseWelcomeChoice(${JSON.stringify(text)})`);

assert.equal(cleanSlot("  mardi   14h "), "mardi 14h");
assert.equal(cleanSlot("[Image]"), null);
assert.equal(cleanSlot("[unsupported]"), null);
assert.equal(cleanSlot(""), null);
assert.equal(cleanSlot("x".repeat(300))!.length, 200);

assert.equal(formatAdviserPhone("0374470362"), "03 74 47 03 62");
assert.equal(formatAdviserPhone("+33 3 74 47 03 62"), "03 74 47 03 62");
assert.equal(formatAdviserPhone(""), "");
assert.equal(formatAdviserPhone("+212 600"), "+212 600");

assert.equal(clientFirstName("jean dupont"), "Jean");
assert.equal(clientFirstName("🌸🌸"), "");
assert.equal(clientFirstName(""), "");

assert.equal(tidyName("Anita morel"), "Anita Morel");
assert.equal(tidyName("SARAH  LAURENT"), "Sarah Laurent");
assert.equal(tidyName("jean-luc d'arc"), "Jean-Luc D'Arc");

// Answers to "je vous appelle quand ?" (the first ten are real ones, December 2026).
const slots: [string, string, string?][] = [
  ["Dés maintenant si possible", "SLOT", "dès que possible"],
  ["Mardi 14h c'est parfait", "SLOT", "mardi vers 14h"],
  ["Oui mardi à 14 h", "SLOT", "mardi vers 14h"],
  ["Plutôt par message alors je dois aller chercher le véhicule lundi", "MESSAGES"],
  ["Ok demain", "DAY", "demain"],
  ["Aujourd hui", "DAY", "aujourd'hui"],
  ["Impeccable", "ACK"],
  ["Samedi 13h", "SLOT", "samedi vers 13h"],
  ["Je fini mon travail à 15h", "SLOT", "à ce moment-là"],
  ["Ok ça marche", "ACK"],
  ["👍", "ACK"], ["Oui merci", "ACK"], ["D’accord", "ACK"],
  ["demain 14h30", "SLOT", "demain vers 14h30"], ["demain 9:00", "SLOT", "demain vers 9h"],
  ["mardi après-midi", "SLOT", "mardi après-midi"], ["Demain matin", "SLOT", "demain matin"],
  ["après-demain à 10 heures", "SLOT", "après-demain vers 10h"],
  ["lundi ou mardi vers 14h", "SLOT", "à ce moment-là"], ["mardi après 17h", "SLOT", "à ce moment-là"],
  ["ce soir", "SLOT", "à ce moment-là"], ["quand vous voulez", "SLOT", "dès que possible"],
  ["Je ne suis pas disponible mardi", "OTHER"], ["demain je peux pas", "OTHER"], ["Non", "OTHER"],
  ["C'est pour quoi ?", "OTHER"], ["ok ?", "OTHER"], ["Merci, bonne journée", "ACK"],
  ["par message, je travaille jusqu'à 17h", "OTHER"], ["[Message vocal]", "OTHER"],
  ["RDV téléphonique", "OTHER"], ["J'ai mon permis de 1983", "OTHER"],
];
for (const [text, kind, when] of slots) {
  const got = readSlot(text);
  assert.equal(got.kind, kind, `readSlot(${JSON.stringify(text)})`);
  if (when) assert.equal("when" in got ? got.when : "", when, `readSlot(${JSON.stringify(text)}).when`);
}
assert.equal(hourAnswer("vers 14"), "14h");
assert.equal(hourAnswer("à 9"), "9h");
assert.equal(hourAnswer("45"), "45");

for (const t of ["Vous êtes intelligente artificielle ?", "c'est un robot ?", "Vous êtes une IA", "je parle à une vraie personne ?", "vous êtes humain ?", "c'est un message automatique ?"])
  assert.ok(asksIfAutomated(t), t);
for (const t of ["c'est une boîte automatique", "voiture automatique", "Ok ça marche", "mardi 14h"]) assert.ok(!asksIfAutomated(t), t);

const g = greetingText({ adviser: "SARAH falion", client: "Jean" });
assert.ok(g.startsWith("Bonjour Jean, c'est Sarah Falion"));
assert.ok(greetingText({ adviser: "A B", client: "" }).startsWith("Bonjour, c'est"));
assert.ok(g.length <= 1024, "interactive body ≤ 1024 characters");
for (const b of WELCOME_BUTTONS) assert.ok(b.title.length <= 20, "button title ≤ 20 characters");
assert.equal(confirmText("mardi vers 14h", "03 74 47 03 62"), "C'est noté, je vous appelle mardi vers 14h depuis le 03 74 47 03 62.");
assert.ok(!confirmText("mardi vers 14h", "").includes("depuis"));
const all = [g, askSlotText(), askAgainText(null), askAgainText("demain"), confirmText("demain", "")].join(" ");
assert.ok(!/\p{Extended_Pictographic}|«|!/u.test(all), "no emoji, quote or exclamation mark");
console.log(`OK: ${cases.length} choix et ${slots.length} créneaux lus, textes et formats vérifiés.`);
