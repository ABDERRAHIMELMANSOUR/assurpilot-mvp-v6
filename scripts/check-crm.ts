// scripts/check-crm.ts — checks the pure rules of the CRM of website leads (src/lib/crm/rules.ts):
// request signature, phone numbers, request format, calendar of fêtes / birthdays, STOP.
// Run: npx tsx scripts/check-crm.ts
import assert from "node:assert/strict";
import {
  birthDate, birthdaySendDay, checkSignature, exampleBody, feteSendDay, inCrmHours, isStopRequest, lineTypeOf, maskPhone,
  nationalPhone, occasionsBetween, paramValue, pickForDay, readLead, signBody, waIdOf,
} from "../src/lib/crm/rules";

// Signature: HMAC-SHA256(secret, timestamp + "." + raw body), 5 minutes of clock skew.
const secret = "s3cret";
const raw = JSON.stringify({ a: 1 });
const now = Date.UTC(2026, 11, 16, 10, 0, 0);
const ts = String(now / 1000);
const sig = signBody(secret, ts, raw);
assert.match(sig, /^sha256=[0-9a-f]{64}$/);
assert.equal(checkSignature(secret, { timestamp: ts, signature: sig }, raw, now), "ok");
assert.equal(checkSignature(secret, { timestamp: ts, signature: sig.toUpperCase() }, raw, now), "ok");
assert.equal(checkSignature(secret, { timestamp: ts, signature: sig }, raw + " ", now), "signature");
assert.equal(checkSignature("other", { timestamp: ts, signature: sig }, raw, now), "signature");
assert.equal(checkSignature(secret, { timestamp: ts, signature: sig }, raw, now + 301_000), "horodatage");
assert.equal(checkSignature(secret, { timestamp: null, signature: sig }, raw, now), "horodatage");
assert.equal(checkSignature(secret, { timestamp: ts, signature: null }, raw, now), "signature");

// Phones.
for (const [input, out] of [
  ["06 12 34 56 78", "0612345678"], ["+33 6 12 34 56 78", "0612345678"], ["0033612345678", "0612345678"],
  ["33612345678", "0612345678"], ["612345678", "0612345678"], ["+33 (0)6 12 34 56 78", "0612345678"],
  ["0180873462", "0180873462"], ["12345", ""], ["", ""], ["0012345678", ""], ["+212612345678", ""],
] as const) assert.equal(nationalPhone(input), out, input);
assert.equal(lineTypeOf("0612345678"), "MOBILE");
assert.equal(lineTypeOf("0712345678"), "MOBILE");
assert.equal(lineTypeOf("0180873462"), "FIXE");
assert.equal(waIdOf("0612345678"), "33612345678");
assert.equal(waIdOf("0180873462"), "");
assert.equal(maskPhone("0612345678"), "06 •• •• 56 78");

// Birth dates.
assert.equal(birthDate("17/03/1960", "2026-12-16"), "1960-03-17");
assert.equal(birthDate("1960-03-17", "2026-12-16"), "1960-03-17");
assert.equal(birthDate("1961-02-29", "2026-12-16"), null);
assert.equal(birthDate("2030-01-01", "2026-12-16"), null);
assert.equal(birthDate("1800-01-01", "2026-12-16"), null);

// Request format: the example is valid; errors are listed per field.
const ok = readLead(exampleBody(), "2026-12-16");
assert.ok(ok.ok);
if (ok.ok) {
  assert.equal(ok.lead.phone, "0612345678");
  assert.equal(ok.lead.waId, "33612345678");
  assert.equal(ok.lead.consent, true);
  assert.equal(ok.lead.societe, "ALM");
  assert.equal(ok.lead.produit, "SANTE");
  assert.equal(ok.lead.utm.utm_source, "google");
  assert.equal(ok.lead.details.besoins, "dentaire,optique");
}
const bad = readLead({ lead_ref: "x", societe: "AXA", produit: "VIE", telephone: "123", email: "nope", code_postal: "7501", consentement_whatsapp: { valeur: true } }, "2026-12-16");
assert.ok(!bad.ok);
if (!bad.ok) {
  for (const k of ["lead_ref", "societe", "produit", "site", "telephone", "email", "code_postal", "consentement_whatsapp.horodatage"]) assert.ok(k in bad.fields, k);
}
const noConsent = readLead({ ...exampleBody(), consentement_whatsapp: { valeur: "non" } }, "2026-12-16");
assert.ok(noConsent.ok && noConsent.lead.consent === false && noConsent.lead.consentAt === null);
const missingConsent = readLead({ ...exampleBody(), consentement_whatsapp: undefined }, "2026-12-16");
assert.ok(!missingConsent.ok && "consentement_whatsapp.valeur" in missingConsent.fields);

// Sending hours: Monday to Saturday 9 h-20 h Paris (UTC+1 in winter).
assert.equal(inCrmHours(new Date("2026-12-16T08:00:00Z")), true); // Wed 9:00
assert.equal(inCrmHours(new Date("2026-12-16T07:59:00Z")), false); // Wed 8:59
assert.equal(inCrmHours(new Date("2026-12-16T19:00:00Z")), false); // Wed 20:00
assert.equal(inCrmHours(new Date("2026-12-19T12:00:00Z")), true); // Sat
assert.equal(inCrmHours(new Date("2026-12-20T12:00:00Z")), false); // Sun
assert.equal(inCrmHours(new Date("2026-07-15T07:00:00Z")), true); // summer: 9:00 Paris = 7:00 UTC

// Fêtes: Noël 2026 is a Friday; Nouvel An 2028 is a Saturday; Noël 2027 a Saturday; Nouvel An 2034 a Sunday -> Saturday 31/12/2033.
assert.deepEqual(feteSendDay("NOEL", 2026), { day: "2026-12-25", occasion: "NOEL-2026" });
assert.deepEqual(feteSendDay("NOUVEL_AN", 2027), { day: "2027-01-01", occasion: "NOUVEL_AN-2027" });
assert.equal(feteSendDay("NOUVEL_AN", 2034).day, "2033-12-31");

// Birthdays: Sunday -> Monday; 29 February -> 28 in other years.
assert.equal(birthdaySendDay("1960-12-20", 2026).day, "2026-12-21"); // 20/12/2026 is a Sunday
assert.equal(birthdaySendDay("1960-12-16", 2026).day, "2026-12-16");
assert.equal(birthdaySendDay("1960-02-29", 2027).day, "2027-03-01"); // 28/02/2027 is a Sunday
assert.equal(birthdaySendDay("1960-02-29", 2028).day, "2028-02-29");

// One message a day: the birthday wins over a fête.
const xmas = occasionsBetween("2026-12-25", "2026-12-25", "1970-12-25");
assert.equal(xmas.length, 2);
assert.equal(pickForDay(xmas)?.kind, "ANNIVERSAIRE");
assert.equal(pickForDay(occasionsBetween("2026-12-25", "2026-12-25", null))?.template, "crm_voeux_noel");
assert.equal(occasionsBetween("2026-12-25", "2026-12-25", null, ["NOUVEL_AN"]).length, 0); // Noël switched off
const month = occasionsBetween("2026-12-16", "2027-01-15", "1960-01-10");
assert.deepEqual(month.map((o) => o.occasion), ["NOEL-2026", "NOUVEL_AN-2027", "ANNIV-2027"]);

// STOP.
for (const t of ["STOP", "stop", "Stop.", " arrêter ", "Désinscription", "STOP promotions", "Arrêter les promotions"]) assert.ok(isStopRequest(t), t);
for (const t of ["Je ne veux pas stopper ma mutuelle", "bonjour", "stoppez pas", ""]) assert.ok(!isStopRequest(t), t);

// Template parameters are never empty.
const p = { civilite: "MME", prenom: "", nom: "Durand", dateNaissance: null, details: { situation_mutuelle: "trop_chere" } };
assert.equal(paramValue("nom_whatsapp", p), "Durand");
assert.equal(paramValue("nom_whatsapp", { ...p, nom: "" }), "Client");
assert.equal(paramValue("birthdate_whatsapp", p), "non communiquée");
assert.equal(paramValue("situation_mutuelle_whatsapp", p), "Oui, mais elle est trop chère");
assert.equal(paramValue("besoins_whatsapp", p), "Non renseigné");

console.log("check-crm: all assertions passed");
