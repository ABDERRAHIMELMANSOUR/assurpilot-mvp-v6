// src/app/api/admin/pubs-meta/route.ts
//
// The real results of the Meta "click to WhatsApp" ads (src/lib/metaAdsReport.ts).
// ADMIN ONLY.
//   GET ?since=YYYY-MM-DD&until=YYYY-MM-DD   (Paris days, both included; default: last 7 days)
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { badRequest, handleApiError, requireRole } from "@/lib/api";
import { buildMetaAdsReport, parisDay } from "@/lib/metaAdsReport";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 93;

export async function GET(req: NextRequest) {
  try {
    await requireRole("ADMINISTRATEUR");
    const p = req.nextUrl.searchParams;
    const today = parisDay(new Date());
    const weekAgo = parisDay(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000));
    const since = p.get("since") || weekAgo;
    const until = p.get("until") || today;
    if (!DAY.test(since) || !DAY.test(until)) throw badRequest("Dates attendues au format AAAA-MM-JJ");
    if (since > until) throw badRequest("La date de début est après la date de fin");
    const days = (Date.parse(until) - Date.parse(since)) / 86_400_000;
    if (days > MAX_DAYS) throw badRequest(`Période limitée à ${MAX_DAYS} jours`);
    const report = await withWhatsAppTables(() => buildMetaAdsReport(since, until));
    return NextResponse.json(report);
  } catch (error) {
    return handleApiError(error, "GET /api/admin/pubs-meta");
  }
}
