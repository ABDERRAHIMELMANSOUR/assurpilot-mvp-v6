// scripts/check-wa-after-call.ts — checks the pure rules of the automatic WhatsApp message
// after a call is qualified (src/lib/whatsapp/afterCallRules.ts). Run: npx tsx scripts/check-wa-after-call.ts
import assert from "node:assert/strict";
import {
  AFTER_CALL_NRP_BUTTONS, AFTER_CALL_POLES, afterCallBlocker, afterCallPoleActive, afterCallKindFor, afterCallParams, afterCallTemplateBody,
  frenchMobileWaId, inSendingHours, nationalOf,
} from "../src/lib/whatsapp/afterCallRules";
import { WELCOME_BUTTONS, parseWelcomeChoice } from "../src/lib/whatsapp/welcomeRules";
import { renderTemplate } from "../src/lib/whatsapp/rules";

// Qualifications of the production database.
assert.equal(afterCallKindFor("CONTRATS"), "CONTRAT");
assert.equal(afterCallKindFor("NRP"), "NRP");
assert.equal(afterCallKindFor("ORIENTATION"), "ORIENTATION");
assert.equal(afterCallKindFor("HORS_CIBLE"), "ORIENTATION");
for (const v of ["INFORMATION", "DEVIS_REALISE", "DEVIS_ENVOYE", "RAPPEL_PREVU", "NON_INTERESSE", "REFUS_ARGUMENTE", "FAUX_NUMERO", "CLIENT_CABINET", "", "x"]) {
  assert.equal(afterCallKindFor(v), null, v);
}

// Numbers as the imports store them.
assert.equal(frenchMobileWaId("33612345678"), "33612345678");
assert.equal(frenchMobileWaId("0712345678"), "33712345678");
assert.equal(frenchMobileWaId("+33 6 12 34 56 78"), "33612345678");
assert.equal(frenchMobileWaId("0033612345678"), "33612345678");
assert.equal(frenchMobileWaId("33180873462"), null); // landline
assert.equal(frenchMobileWaId("0988288362"), null);
assert.equal(frenchMobileWaId("anonymous"), null);
assert.equal(frenchMobileWaId("212612345678"), null); // foreign
assert.equal(nationalOf("33612345678"), "0612345678");

// Sending hours, Paris: Saturday 12 Dec 2026 10:00 Paris = 09:00 UTC; Sunday never; 20:30 no.
assert.equal(inSendingHours(new Date("2026-12-12T09:00:00Z")), true);
assert.equal(inSendingHours(new Date("2026-12-13T10:00:00Z")), false);
assert.equal(inSendingHours(new Date("2026-12-14T19:30:00Z")), false);
assert.equal(inSendingHours(new Date("2026-12-14T06:59:00Z")), false);
assert.equal(inSendingHours(new Date("2026-12-14T07:00:00Z")), true);

// Guards.
const now = new Date("2026-12-14T10:00:00Z");
const base = {
  resultat: "NRP", callStartedAt: new Date("2026-12-14T09:00:00Z"), callerNumber: "33612345678",
  adviserId: "u1", adviserName: "Julie Martin", pole: "AUTO_ALM" as const, poleHasNumber: true, standard: "09 88 28 83 62",
};
assert.equal(afterCallBlocker(base, now), null);
assert.match(afterCallBlocker({ ...base, adviserId: null }, now) ?? "", /conseiller/);
assert.match(afterCallBlocker({ ...base, callStartedAt: new Date("2026-12-12T09:00:00Z") }, now) ?? "", /48 h/);
assert.match(afterCallBlocker({ ...base, callerNumber: "0180873462" }, now) ?? "", /mobile/);
assert.match(afterCallBlocker({ ...base, pole: "SANTE_CPA", poleHasNumber: false }, now) ?? "", /numéro WhatsApp/);
assert.match(afterCallBlocker(base, new Date("2026-12-13T10:00:00Z")) ?? "", /heures/);

// Texts: every placeholder filled, the pôle product in Orientation.
const v = { adviser: "Julie Martin", adviserPhone: "01 23 45 67 89", standard: "09 88 28 83 62" };
for (const kind of ["CONTRAT", "NRP", "ORIENTATION"] as const) {
  const text = renderTemplate(afterCallTemplateBody(kind, "AUTO_ALM"), afterCallParams(kind, v));
  assert.doesNotMatch(text, /\{\{/, kind);
  console.log(`--- ${kind}\n${text}\n`);
}
assert.match(afterCallTemplateBody("ORIENTATION", "AUTO_ALM"), /assurance auto/);
assert.match(afterCallTemplateBody("ORIENTATION", "SANTE_ALM"), /complémentaire santé/);
assert.deepEqual(afterCallParams("CONTRAT", { ...v, adviserPhone: "" }), ["Julie Martin", "09 88 28 83 62"]);

// The NRP buttons are read by the welcome exactly like its own.
assert.deepEqual([...AFTER_CALL_NRP_BUTTONS], WELCOME_BUTTONS.map((b) => b.title));
assert.equal(parseWelcomeChoice(AFTER_CALL_NRP_BUTTONS[0]), "MESSAGES");
assert.equal(parseWelcomeChoice(AFTER_CALL_NRP_BUTTONS[1]), "CALL");

console.log("check-wa-after-call: OK");

// ALM only: CPA lines are ignored until WhatsApp CPA is set up.
assert.deepEqual([...AFTER_CALL_POLES].sort(), ["AUTO_ALM", "SANTE_ALM"]);
assert.equal(afterCallPoleActive("SANTE_ALM"), true);
assert.equal(afterCallPoleActive("AUTO_ALM"), true);
assert.equal(afterCallPoleActive("SANTE_CPA"), false);
assert.equal(afterCallPoleActive("AUTO_CPA"), false);
assert.equal(afterCallPoleActive(null), false);
console.log("ALM seulement : OK");
