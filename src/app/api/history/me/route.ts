// src/app/api/history/me/route.ts
//
// Whether the signed-in user may open the call history, and over which entity.
// Drives the menu entry; the history endpoints check again on every request.
import { NextResponse } from "next/server";
import { handleApiError, requireUser } from "@/lib/api";
import { HISTORY_SCOPE_LABEL, historyScopeFor } from "@/lib/historyAccess";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const scope = await historyScopeFor(user);
    return NextResponse.json({ scope, label: scope ? HISTORY_SCOPE_LABEL[scope] : null });
  } catch (error) {
    return handleApiError(error, "GET /api/history/me");
  }
}
