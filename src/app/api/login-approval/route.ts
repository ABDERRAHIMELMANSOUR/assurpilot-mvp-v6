// src/app/api/login-approval/route.ts
//
// The conseiller's waiting screen (src/lib/loginApproval.ts). Public: the caller
// is not signed in yet; the token the sign-in handed back is the only key.
// POST { token, action: "status" } -> { status, expiresAt, decidedBy, routedTo, ticket? }
//      ticket: a fresh Cloudflare login ticket once the request is accepted, so the
//      final sign-in does not need a new captcha.
// POST { token, action: "cancel" }  -> { ok }
// The token travels in the body, never in the URL (URLs end up in logs).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { badRequest, handleApiError, readJson } from "@/lib/api";
import { cancelByToken, waitingStatus } from "@/lib/loginApproval";
import { issueLoginTicket, turnstileEnabled } from "@/lib/turnstile";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function POST(req: NextRequest) {
  try {
    const body = await readJson<{ token?: string; action?: string }>(req);
    const token = typeof body.token === "string" ? body.token : "";
    if (body.action === "cancel") {
      return NextResponse.json({ ok: await cancelByToken(token) }, { headers: NO_STORE });
    }
    if (body.action !== "status") throw badRequest("Action inconnue");
    const { userId, ...view } = await waitingStatus(token);
    const ticket = view.status === "APPROVED" && userId && turnstileEnabled() ? issueLoginTicket(userId) : undefined;
    return NextResponse.json({ ...view, ticket }, { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error, "POST /api/login-approval");
  }
}
