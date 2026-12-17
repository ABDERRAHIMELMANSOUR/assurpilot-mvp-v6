// src/app/api/meta/leads/webhook/route.ts
//
// Meta Lead Ads webhook: the URL registered in Meta (App > Webhooks > Page, field "leadgen").
// PUBLIC: no session; it authenticates Meta instead (src/lib/crm/metaLeads.ts).
//
//   GET  : Meta's one-time verification (hub.verify_token = META_LEADS_VERIFY_TOKEN).
//   POST : { object: "page", entry: [{ changes: [{ field: "leadgen", value: { leadgen_id, form_id, ... } }] }] }
//          signed X-Hub-Signature-256 (HMAC of the raw body with META_LEADS_APP_SECRET, or
//          WHATSAPP_APP_SECRET when it is the same Meta app). Each lead is read from Meta and
//          stored in the CRM; nothing is sent to the prospect. A lead that fails here is caught
//          up by the CRM cron (every 10 minutes), so the answer is always 200 once signed.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { verifySignature } from "@/lib/whatsapp/graph";
import { importMetaLeadById, metaLeadsConfig } from "@/lib/crm/metaLeads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const expected = metaLeadsConfig().verifyToken;
  if (!expected) return new NextResponse("META_LEADS_VERIFY_TOKEN non configuré", { status: 503 });
  if (p.get("hub.mode") === "subscribe" && sameText(p.get("hub.verify_token") ?? "", expected)) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

type Payload = { object?: string; entry?: { changes?: { field?: string; value?: { leadgen_id?: string | number } }[] }[] };

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const cfg = metaLeadsConfig();
  if (!cfg.appSecret) {
    console.error("[meta-leads] webhook refused: no app secret");
    return NextResponse.json({ error: "Webhook non configuré" }, { status: 503 });
  }
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), cfg.appSecret)) {
    console.error("[meta-leads] webhook refused: bad signature");
    return NextResponse.json({ error: "Signature invalide" }, { status: 401 });
  }
  let payload: Payload;
  try {
    payload = JSON.parse(raw) as Payload;
  } catch {
    return NextResponse.json({ ok: true, ignored: true });
  }
  const ids = new Set<string>();
  for (const e of payload.entry ?? []) for (const c of e.changes ?? []) {
    const id = String(c.value?.leadgen_id ?? "");
    if (c.field === "leadgen" && /^\d{5,25}$/.test(id)) ids.add(id);
  }
  if (!ids.size || !cfg.configured || cfg.disabled) {
    if (ids.size) console.warn(`[meta-leads] webhook: ${ids.size} lead(s) not imported (${cfg.disabled ? "META_LEADS_DISABLED" : "META_LEADS_PAGE_ID / ACCESS_TOKEN manquant"})`);
    return NextResponse.json({ ok: true });
  }
  const results: Record<string, string> = {};
  for (const id of [...ids].slice(0, 50)) {
    try {
      results[id] = await importMetaLeadById(id);
    } catch (error) {
      results[id] = "ERREUR";
      console.error(`[meta-leads] webhook lead ${id}:`, error instanceof Error ? error.message : error);
    }
  }
  console.info("[meta-leads] webhook", JSON.stringify(results));
  return NextResponse.json({ ok: true });
}
