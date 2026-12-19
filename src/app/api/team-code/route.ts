// src/app/api/team-code/route.ts
//
// Code d'équipe du jour (src/lib/teamCode.ts).
//   GET   responsable    -> the code of their own team (+ mode, see src/lib/loginApproval.ts)
//         administrator  -> the codes of every active responsable's team
//   POST  administrator  { action: "unlock", userId } -> lift a conseiller's lock
//                        after too many wrong codes (journaled)
// Codes are never cached.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { badRequest, handleApiError, notFound, readJson, requireRole } from "@/lib/api";
import { loadTeamCodes, unlockTeamCode } from "@/lib/teamCode";
import { conseillerLoginMode } from "@/lib/loginApproval";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function GET() {
  try {
    const user = await requireRole("ADMINISTRATEUR", "SUPERVISEUR");
    const view = await loadTeamCodes(user.role === "ADMINISTRATEUR" ? null : user.userId);
    // mode "approval": the codes are not used (manual validation), the card hides itself.
    return NextResponse.json({ ...view, mode: conseillerLoginMode() }, { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error, "GET /api/team-code");
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const body = await readJson<{ action?: string; userId?: string }>(req);
    if (body.action !== "unlock" || !body.userId) throw badRequest("Action inconnue");
    if (!(await unlockTeamCode(body.userId, admin.userId))) throw notFound("Aucun blocage pour ce compte");
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error, "POST /api/team-code");
  }
}
