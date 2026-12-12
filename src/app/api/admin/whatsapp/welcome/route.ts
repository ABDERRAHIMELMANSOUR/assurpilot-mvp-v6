// src/app/api/admin/whatsapp/welcome/route.ts
//
// ADMINISTRATOR ONLY. Automatic welcome of new WhatsApp clients (src/lib/whatsapp/welcome.ts).
// GET : the switch, whether the emergency stop WHATSAPP_WELCOME_DISABLED is set, the
//       fallback phone, how many conversations of the last 7 days are in each state, and
//       the latest phone appointments asked by clients.
// PUT : { enabled: boolean }.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, readJson, requireRole } from "@/lib/api";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { fallbackPhone, loadWelcomeEnabled, saveWelcomeEnabled, welcomeKilled } from "@/lib/whatsapp/welcome";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function state() {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [enabled, counts, callbacks] = await Promise.all([
    loadWelcomeEnabled(),
    withWhatsAppTables(() =>
      prisma.waConversation.groupBy({
        by: ["welcomeState"],
        where: { welcomeState: { not: null }, createdAt: { gte: since } },
        _count: { _all: true },
      })
    ),
    withWhatsAppTables(() =>
      prisma.waConversation.findMany({
        where: { callbackSlot: { not: null } },
        orderBy: { callbackSlotAt: "desc" },
        take: 10,
        select: {
          id: true, waId: true, clientName: true, callbackSlot: true, callbackSlotAt: true,
          owner: { select: { prenom: true, nom: true } },
        },
      })
    ),
  ]);
  return {
    enabled,
    killed: welcomeKilled(),
    fallbackPhone: fallbackPhone(),
    counts: Object.fromEntries(counts.map((c) => [c.welcomeState ?? "", c._count._all])),
    callbacks,
  };
}

export async function GET() {
  try {
    await requireRole("ADMINISTRATEUR");
    return NextResponse.json(await state());
  } catch (error) {
    return handleApiError(error, "GET /api/admin/whatsapp/welcome");
  }
}

export async function PUT(req: NextRequest) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const body = await readJson<{ enabled?: unknown }>(req);
    if (typeof body.enabled !== "boolean") throw badRequest("enabled doit valoir true ou false");
    await saveWelcomeEnabled(body.enabled, admin.userId);
    return NextResponse.json(await state());
  } catch (error) {
    return handleApiError(error, "PUT /api/admin/whatsapp/welcome");
  }
}
