// scripts/check-wa-free-message.ts — checks the "Message libre" templates that let an adviser type
// in a conversation whose 24-hour window is closed. Run: npx tsx scripts/check-wa-free-message.ts
import assert from "node:assert/strict";
import { FREE_TEMPLATE_BODY, FREE_TEXT_MAX, countPlaceholders, mayWriteFree, renderTemplate, templateDefs } from "../src/lib/whatsapp/rules";
import { adviserParamIndexes } from "../src/lib/whatsapp/templates";

const free = templateDefs("").filter((t) => t.freeParam);
assert.deepEqual(free.map((t) => t.poles), [["SANTE_ALM"], ["AUTO_ALM"]]); // one per WhatsApp account
const idx = adviserParamIndexes("");
for (const t of free) assert.equal(idx[t.name], 1);
assert.equal(idx.alm_appel_manque, 2); // the others are unchanged

// Relabelling through WHATSAPP_TEMPLATES must not turn it into an ordinary template.
const over = templateDefs('[{"name":"alm_message_conseiller","label":"X","poles":["SANTE_ALM"]}]').find((t) => t.name === "alm_message_conseiller");
assert.equal(over?.label, "X");
assert.equal(over?.freeParam, 2);

// Meta: no variable first or last, 1024 characters at most once filled in.
assert.equal(countPlaceholders(FREE_TEMPLATE_BODY), 2);
assert.ok(!/^\s*\{\{|\}\}\s*$/.test(FREE_TEMPLATE_BODY));
assert.ok(renderTemplate(FREE_TEMPLATE_BODY, ["x".repeat(60), "y".repeat(FREE_TEXT_MAX)]).length <= 1024);
// Administrators only, and only once the client has written.
assert.equal(mayWriteFree("ADMINISTRATEUR", { lastInboundAt: new Date() }), true);
assert.equal(mayWriteFree("ADMINISTRATEUR", { lastInboundAt: null }), false);
for (const r of ["SUPERVISEUR", "CONSEILLER"]) assert.equal(mayWriteFree(r, { lastInboundAt: new Date() }), false);
console.log("ok");
