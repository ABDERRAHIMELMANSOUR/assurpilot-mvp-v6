// src/app/api/admin/history-access/log/route.ts
//
// Administrators only: the journal of the call history (consultations, exports,
// grants, revocations), newest first.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { handleApiError, requireRole } from "@/lib/api";
import { loadHistoryLog } from "@/lib/historyAccess";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireRole("ADMINISTRATEUR");
    const limit = parseInt(new URL(req.url).searchParams.get("limit") ?? "100", 10) || 100;
    return NextResponse.json({ entries: await loadHistoryLog(limit) });
  } catch (error) {
    return handleApiError(error, "GET /api/admin/history-access/log");
  }
}
