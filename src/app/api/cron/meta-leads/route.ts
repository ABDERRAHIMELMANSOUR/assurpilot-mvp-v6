// src/app/api/cron/meta-leads/route.ts — the Meta Lead Ads import on its own schedule
// (vercel.json, every 10 minutes; src/lib/crm/metaLeads.ts).
//
// It only READS Meta and stores leads (idempotent, nothing is sent to anyone), so it also runs
// when CRON_SECRET is not set; with CRON_SECRET set, Vercel's bearer is required. Whoever calls
// it, it runs at most once every 5 minutes.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { lastSync, syncMetaLeads } from "@/lib/crm/metaLeads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return true;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    const last = await lastSync().catch(() => null);
    if (last && !last.manual && Date.now() - new Date(last.at).getTime() < 5 * 60_000) return NextResponse.json({ ok: true, skipped: true });
    const report = await syncMetaLeads();
    return NextResponse.json({ ok: true, created: report?.created ?? 0, errors: report?.errors.length ?? 0, configured: !!report });
  } catch (error) {
    console.error("[meta-leads] cron:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
