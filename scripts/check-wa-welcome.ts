// scripts/check-wa-welcome.ts — checks the pure rules of the automatic WhatsApp welcome
// (src/lib/whatsapp/welcomeRules.ts). Run: npx tsx scripts/check-wa-welcome.ts
import assert from "node:assert/strict";
import {
  WELCOME_BUTTONS, cleanSlot, clientFirstName, confirmText, formatAdviserPhone, greetingText, parseWelcomeChoice,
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

const g = greetingText({ adviser: "Sarah Falion", client: "Jean" }, true);
assert.ok(g.startsWith("Bonjour Jean,") && g.includes("Je suis Sarah Falion") && g.includes("rendez-vous téléphonique"));
assert.ok(greetingText({ adviser: "A B", client: "" }, false).includes("1 ou 2"));
assert.ok(g.length <= 1024, "interactive body ≤ 1024 characters");
for (const b of WELCOME_BUTTONS) assert.ok(b.title.length <= 20, "button title ≤ 20 characters");
assert.ok(confirmText("Sarah Falion", "mardi 14h", "03 74 47 03 62").includes("depuis le 03 74 47 03 62"));
assert.ok(!confirmText("Sarah Falion", "mardi 14h", "").includes("depuis"));
console.log(`OK: ${cases.length} réponses lues, textes et formats vérifiés.`);
