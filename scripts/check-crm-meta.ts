// scripts/check-crm-meta.ts — checks the pure rules of the Meta Lead Ads import
// (src/lib/crm/metaLeadRules.ts): name, phone, product, answers, call consent, SMS verification.
// Run: npx tsx scripts/check-crm-meta.ts
import assert from "node:assert/strict";
import { metaBirthDate, metaPhone, phoneVerificationOf, produitOf, readMetaLead, splitFullName, type MetaForm } from "../src/lib/crm/metaLeadRules";

assert.deepEqual(splitFullName("  Marie-Claire   Dupont Martin "), { prenom: "Marie-Claire", nom: "Dupont Martin" });
assert.deepEqual(splitFullName(""), { prenom: "", nom: "" });

assert.deepEqual(metaPhone("+33612345678"), { phone: "0612345678", lineType: "MOBILE", waId: "33612345678" });
assert.deepEqual(metaPhone("0180873462"), { phone: "0180873462", lineType: "FIXE", waId: "" });
assert.deepEqual(metaPhone("+212 6 12 34 56 78"), { phone: "+212612345678", lineType: "AUTRE", waId: "" });
assert.deepEqual(metaPhone(""), { phone: "", lineType: "AUTRE", waId: "" });

assert.equal(produitOf(["Leads Santé - without SMS", "Pub Auto"]), "SANTE");
assert.equal(produitOf(["", "Pub Auto - Jusqu'à 30 CV (accord appel)"]), "AUTO");
assert.equal(produitOf(["Leads Auto - immigrants"]), "AUTO");
assert.equal(produitOf(["Campagne mutuelle seniors"]), "SANTE");
assert.equal(produitOf(["Promo"]), "AUTRE");

assert.equal(metaBirthDate("01/30/1985"), "1985-01-30");
assert.equal(metaBirthDate("30/01/1985"), "1985-01-30");
assert.equal(metaBirthDate("1985-01-30"), "1985-01-30");
assert.equal(metaBirthDate("bad"), null);

const form: MetaForm = {
  id: "2369432427228296",
  name: "Pub Auto - Il vous manque l'assurance (accord appel) (v4)",
  questions: [
    { key: "quelle_est_votre_situation_aujourd'hui_?", label: "Quelle est votre situation aujourd'hui ?", type: "CUSTOM", options: [{ key: "sans_assurance", value: "Je n'ai pas d'assurance" }] },
    { key: "quand_devez-vous_être_assuré_?", label: "Quand devez-vous être assuré ?", type: "CUSTOM" },
    { key: "full_name", type: "FULL_NAME" },
    { key: "phone_number", type: "PHONE" },
    { key: "email", type: "EMAIL" },
  ],
  checkboxes: [{ key: "accord_appel", text: "J'accepte d'être appelé(e) par ALM - Assurances Les Mandarins au numéro indiqué pour mon devis d'assurance auto.", is_required: true }],
};
const raw = {
  id: "1234567890123456",
  created_time: "2026-12-17T09:15:00+0000",
  form_id: "2369432427228296",
  campaign_name: "Leads Auto - formulaire SMS",
  adset_name: "Auto FR 21-65",
  ad_name: "30 CV",
  platform: "ig",
  is_organic: false,
  field_data: [
    { name: "quelle_est_votre_situation_aujourd'hui_?", values: ["sans_assurance"] },
    { name: "quand_devez-vous_être_assuré_?", values: ["Cette_semaine"] },
    { name: "full_name", values: ["Karim  Ben Ali"] },
    { name: "phone_number", values: ["+33612345678"] },
    { name: "email", values: ["Karim@Example.FR"] },
  ],
  custom_disclaimer_responses: [{ checkbox_key: "accord_appel", is_checked: "1" }],
};
const lead = readMetaLead(raw, form);
assert.ok(lead);
assert.equal(lead.metaLeadId, "1234567890123456");
assert.equal(lead.receivedDay, "2026-12-17");
assert.equal(lead.produit, "AUTO");
assert.equal(lead.prenom, "Karim");
assert.equal(lead.nom, "Ben Ali");
assert.equal(lead.phone, "0612345678");
assert.equal(lead.waId, "33612345678");
assert.equal(lead.email, "karim@example.fr");
assert.equal(lead.consentCall, true);
assert.match(lead.consentCallText, /^J'accepte d'être appelé/);
assert.equal(lead.phoneVerified, "");
assert.deepEqual(lead.answers, [
  { question: "Quelle est votre situation aujourd'hui ?", answer: "Je n'ai pas d'assurance" },
  { question: "Quand devez-vous être assuré ?", answer: "Cette semaine" },
]);
assert.equal(lead.platform, "ig");
assert.equal(lead.ad.name, "30 CV");

// Unticked, absent, or a form without checkbox: no consent.
assert.equal(readMetaLead({ ...raw, custom_disclaimer_responses: [{ checkbox_key: "accord_appel", is_checked: "" }] }, form)?.consentCall, false);
assert.equal(readMetaLead({ ...raw, custom_disclaimer_responses: [] }, form)?.consentCall, false);
assert.equal(readMetaLead({ ...raw, custom_disclaimer_responses: undefined }, null)?.consentCall, false);
// Form unreadable (no checkbox list) but the box ticked: consent, generic text.
const noForm = readMetaLead(raw, null);
assert.equal(noForm?.consentCall, true);
assert.equal(noForm?.produit, "AUTO");
assert.equal(noForm?.answers.length, 2);
// Invalid id.
assert.equal(readMetaLead({ ...raw, id: "abc" }, form), null);

// WhatsApp checkbox (its text names WhatsApp): its own consent, never counted as the call consent.
assert.equal(lead.consentWhatsapp, false);
const waForm = { ...form, checkboxes: [...(form.checkboxes ?? []), { key: "accord_wa", text: "J'accepte de recevoir la confirmation de ma demande par WhatsApp de la part d'ALM.", is_required: false }] };
const both = readMetaLead({ ...raw, custom_disclaimer_responses: [{ checkbox_key: "accord_appel", is_checked: "1" }, { checkbox_key: "accord_wa", is_checked: "1" }] }, waForm);
assert.equal(both?.consentCall, true);
assert.equal(both?.consentWhatsapp, true);
assert.match(both?.consentWhatsappText ?? "", /WhatsApp/);
assert.doesNotMatch(both?.consentCallText ?? "", /WhatsApp/);
const callOnly = readMetaLead({ ...raw, custom_disclaimer_responses: [{ checkbox_key: "accord_appel", is_checked: "1" }, { checkbox_key: "accord_wa", is_checked: "" }] }, waForm);
assert.equal(callOnly?.consentCall, true);
assert.equal(callOnly?.consentWhatsapp, false);
const waOnly = readMetaLead({ ...raw, custom_disclaimer_responses: [{ checkbox_key: "accord_appel", is_checked: "" }, { checkbox_key: "accord_wa", is_checked: "1" }] }, waForm);
assert.equal(waOnly?.consentCall, false);
assert.equal(waOnly?.consentWhatsapp, true);
// Form unreadable: the WhatsApp box cannot be told apart, so no WhatsApp consent.
assert.equal(readMetaLead({ ...raw, custom_disclaimer_responses: [{ checkbox_key: "accord_wa", is_checked: "1" }] }, null)?.consentWhatsapp, false);

// SMS verification, when Meta gives it.
assert.equal(phoneVerificationOf({ id: "1", is_phone_verified: true }), "VERIFIE");
assert.equal(phoneVerificationOf({ id: "1", phone_verification_status: "skipped" }), "IGNORE");
assert.equal(phoneVerificationOf({ id: "1" }), "");

console.log("check-crm-meta: OK");
