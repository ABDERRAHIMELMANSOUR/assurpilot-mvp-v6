// src/app/api/login-approvals/route.ts
//
// Sign-in requests of the conseillers waiting for a decision (src/lib/loginApproval.ts).
//   GET   responsable    -> the open requests of their own conseillers
//         administrator  -> every open request
//   POST  { id, decision: "accept" | "reject" } -> decides one request (journaled)
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ApiError, badRequest, conflict, forbidden, handleApiError, notFound, readJson, requireRole } from "@/lib/api";
import { conseillerLoginMode, decide, listPending } from "@/lib/loginApproval";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function GET() {
  try {
    const user = await requireRole("ADMINISTRATEUR", "SUPERVISEUR");
    const mode = conseillerLoginMode();
    const pending = mode === "approval" ? await listPending(user) : [];
    return NextResponse.json({ mode, pending }, { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error, "GET /api/login-approvals");
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole("ADMINISTRATEUR", "SUPERVISEUR");
    const body = await readJson<{ id?: string; decision?: string }>(req);
    if (typeof body.id !== "string" || (body.decision !== "accept" && body.decision !== "reject")) {
      throw badRequest("Demande ou décision invalide");
    }
    const result = await decide(user, body.id, body.decision === "accept");
    if (result === "not_found") throw notFound("Demande introuvable");
    if (result === "forbidden") throw forbidden("Ce conseiller n'est pas dans votre équipe");
    if (result === "already_decided") throw conflict("Demande déjà traitée, annulée ou expirée");
    if (result !== "ok") throw new ApiError(500, "Décision non enregistrée");
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error, "POST /api/login-approvals");
  }
}
