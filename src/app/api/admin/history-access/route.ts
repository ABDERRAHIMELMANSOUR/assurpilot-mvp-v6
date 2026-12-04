// src/app/api/admin/history-access/route.ts
//
// Administrators only: who may read the call history, and over which entity.
//   GET  -> every non-admin account with its access (or none)
//   PUT  { userId, scope: "ALL" | "ALM" | "CPA" | null }  -> grant / change / revoke
// Each change is journaled (history_access_log).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { badRequest, handleApiError, readJson, requireRole } from "@/lib/api";
import { isHistoryScope, listHistoryGrants, setHistoryGrant } from "@/lib/historyAccess";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireRole("ADMINISTRATEUR");
    return NextResponse.json({ users: await listHistoryGrants() });
  } catch (error) {
    return handleApiError(error, "GET /api/admin/history-access");
  }
}

export async function PUT(req: NextRequest) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const body = await readJson<{ userId?: unknown; scope?: unknown }>(req);
    if (typeof body.userId !== "string" || !body.userId) throw badRequest("userId manquant");
    if (body.scope !== null && !isHistoryScope(body.scope)) throw badRequest("Périmètre invalide (ALL, ALM, CPA ou null)");
    await setHistoryGrant(admin, body.userId, body.scope);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error, "PUT /api/admin/history-access");
  }
}
