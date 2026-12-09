// src/app/api/admin/two-factor/route.ts
//
// Administrators only: double authentification (TOTP) of the responsables.
//   GET   -> the accounts concerned with their 2FA status, and the journal
//   POST  { userId, action }
//         action = "enable"  turn 2FA on, returns the QR code to scan
//                  "reset"   new secret (old app entry stops working), returns the QR code
//                  "qr"      the QR code again, while it has not been used yet
//                  "unlock"  lift a lockout after too many wrong codes
//                  "disable" remove 2FA (password alone again)
//                  "confirm" { code } the admin's own set-up: first code from the app
// Every change is journaled (two_factor_log). QR codes and secrets are never cached.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { badRequest, handleApiError, readJson, requireRole } from "@/lib/api";
import {
  confirmOwnTwoFactor,
  disableTwoFactor,
  enrollTwoFactor,
  listTwoFactor,
  loadTwoFactorLog,
  pendingEnrollment,
  unlockTwoFactor,
} from "@/lib/twoFactor";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    await requireRole("ADMINISTRATEUR");
    const [users, log] = await Promise.all([listTwoFactor(), loadTwoFactorLog(100)]);
    return NextResponse.json({ users, log }, { headers: NO_STORE });
  } catch (error) {
    return handleApiError(error, "GET /api/admin/two-factor");
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const body = await readJson<{ userId?: unknown; action?: unknown; code?: unknown }>(req);
    const action = body.action;

    if (action === "confirm") {
      if (typeof body.code !== "string") throw badRequest("Code manquant");
      await confirmOwnTwoFactor(admin, body.code);
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    if (typeof body.userId !== "string" || !body.userId) throw badRequest("userId manquant");
    const userId = body.userId;
    switch (action) {
      case "enable":
      case "reset":
        return NextResponse.json(await enrollTwoFactor(admin, userId, action === "reset"), { headers: NO_STORE });
      case "qr":
        return NextResponse.json(await pendingEnrollment(userId), { headers: NO_STORE });
      case "unlock":
        await unlockTwoFactor(admin, userId);
        return NextResponse.json({ ok: true });
      case "disable":
        await disableTwoFactor(admin, userId);
        return NextResponse.json({ ok: true });
      default:
        throw badRequest("Action inconnue (enable, reset, qr, unlock, disable, confirm)");
    }
  } catch (error) {
    return handleApiError(error, "POST /api/admin/two-factor");
  }
}
