// src/app/api/whatsapp/dispatch/route.ts
//
// WhatsApp dispatching (src/lib/whatsapp/dispatch.ts).
// GET : the global switch and, for each adviser in the viewer's scope, their switch,
//       last assignment and number of conversations. Coach: self + direct reports;
//       admin: every active conseiller and coach
//       of a team that has a WhatsApp.
// PUT : { enabled: boolean }                    — global switch, administrators only
//       { userIds: string[], isActive: boolean } — one adviser, or a whole team at once
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { badRequest, forbidden, handleApiError, readJson, requireRole } from "@/lib/api";
import { listDispatch, loadDispatchEnabled, saveDispatchEnabled, setDispatch } from "@/lib/whatsapp/dispatch";
import { requireWhatsApp } from "@/lib/whatsapp/access";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireRole("ADMINISTRATEUR", "SUPERVISEUR");
    await requireWhatsApp(user);
    const [enabled, people] = await Promise.all([loadDispatchEnabled(), withWhatsAppTables(() => listDispatch(user))]);
    return NextResponse.json({ enabled, canToggleGlobal: user.role === "ADMINISTRATEUR", people });
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/dispatch");
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireRole("ADMINISTRATEUR", "SUPERVISEUR");
    await requireWhatsApp(user);
    const body = await readJson<{ enabled?: unknown; userIds?: unknown; isActive?: unknown }>(req);

    if ("enabled" in body) {
      if (user.role !== "ADMINISTRATEUR") throw forbidden("Seul un administrateur peut activer ou couper le dispatching");
      if (typeof body.enabled !== "boolean") throw badRequest("enabled doit valoir true ou false");
      await saveDispatchEnabled(body.enabled, user.userId);
      console.info(`[whatsapp] dispatch ${body.enabled ? "enabled" : "disabled"} by ${user.userId}`);
      return NextResponse.json({ enabled: body.enabled });
    }

    if (!Array.isArray(body.userIds) || body.userIds.length === 0 || body.userIds.length > 500 || body.userIds.some((id) => typeof id !== "string")) {
      throw badRequest("userIds doit être une liste d'identifiants");
    }
    if (typeof body.isActive !== "boolean") throw badRequest("isActive doit valoir true ou false");
    const userIds = body.userIds as string[];
    const isActive = body.isActive;
    const count = await withWhatsAppTables(() => setDispatch(user, userIds, isActive));
    return NextResponse.json({ updated: count, isActive });
  } catch (error) {
    return handleApiError(error, "PUT /api/whatsapp/dispatch");
  }
}
