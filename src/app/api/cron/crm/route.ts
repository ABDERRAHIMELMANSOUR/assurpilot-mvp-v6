// src/app/api/cron/crm/route.ts — the CRM's scheduled run (vercel.json, every 10 minutes):
// waiting welcomes, fêtes and birthdays (src/lib/crm/whatsapp.ts), and at 3 h Paris the purge
// (leads 3 years after the last contact, receipts after 90 days).
// Vercel sends "Authorization: Bearer <CRON_SECRET>"; without CRON_SECRET set, nothing runs.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { purge } from "@/lib/crm/gdpr";
import { parisClock } from "@/lib/crm/rules";
import { runCrmCron } from "@/lib/crm/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    const now = new Date();
    const report = await runCrmCron(now);
    const clock = parisClock(now);
    if (clock.hour === 3 && clock.minute < 10) {
      const p = await purge(now);
      report.purged = p.leads;
      report.receiptsPurged = p.receipts;
    }
    console.info("[crm] cron", JSON.stringify(report));
    return NextResponse.json({ ok: true, ...report });
  } catch (error) {
    console.error("[crm] cron:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
