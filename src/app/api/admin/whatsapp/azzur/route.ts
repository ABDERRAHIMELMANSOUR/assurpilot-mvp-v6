// src/app/api/admin/whatsapp/azzur/route.ts
//
// ADMINISTRATOR ONLY. WhatsApp -> AZZUR fiches (ALM Santé, src/lib/whatsapp/azzur.ts).
// GET : the switch, the link as it may be shown (host + id_prov, never the key), the
//       master AZZUR switch, the Santé ALM advisers and whether each has an AZZUR id,
//       and the latest WhatsApp fiches.
// PUT : { enabled: boolean } or { link: string } ("" removes it).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, readJson, requireRole } from "@/lib/api";
import { routeKeyFor } from "@/lib/azzurRouting";
import { loadAzzurUserMap, loadEffectiveConfig } from "@/lib/azzurRoutesStore";
import { describeLink, loadWaAzzurSettings, saveWaAzzurEnabled, saveWaAzzurLink } from "@/lib/whatsapp/azzur";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function state() {
  const [settings, effective, userMap, advisers, recent] = await Promise.all([
    loadWaAzzurSettings(),
    loadEffectiveConfig(),
    loadAzzurUserMap(),
    prisma.user.findMany({
      where: { isActive: true, role: { in: ["CONSEILLER", "SUPERVISEUR"] } },
      select: { id: true, nom: true, prenom: true, team: { select: { nom: true } } },
      orderBy: [{ nom: "asc" }, { prenom: "asc" }],
    }),
    withWhatsAppTables(() =>
      prisma.waConversation.findMany({
        where: { azzurOutcome: { not: null } },
        orderBy: { azzurSentAt: { sort: "desc", nulls: "last" } },
        take: 20,
        select: {
          id: true, waId: true, clientName: true, azzurOutcome: true, azzurFicheId: true, azzurSentAt: true, azzurDetail: true,
          owner: { select: { nom: true, prenom: true } },
        },
      })
    ),
  ]);
  const sante = advisers.filter((a) => routeKeyFor(a.team?.nom ?? null, null) === "SANTE_ALM");
  return {
    enabled: settings.enabled,
    link: describeLink(settings.link),
    azzurEnabled: effective.config.ready,
    advisers: sante.map((a) => ({ id: a.id, nom: a.nom, prenom: a.prenom, team: a.team?.nom ?? null, azzurId: userMap[a.id] ?? null })),
    recent,
  };
}

export async function GET() {
  try {
    await requireRole("ADMINISTRATEUR");
    return NextResponse.json(await state());
  } catch (error) {
    return handleApiError(error, "GET /api/admin/whatsapp/azzur");
  }
}

export async function PUT(req: NextRequest) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const body = await readJson<{ enabled?: unknown; link?: unknown }>(req);
    if ("enabled" in body) {
      if (typeof body.enabled !== "boolean") throw badRequest("enabled doit valoir true ou false");
      await saveWaAzzurEnabled(body.enabled, admin.userId);
      console.info(`[whatsapp] azzur fiches ${body.enabled ? "enabled" : "disabled"} by ${admin.userId}`);
    } else if ("link" in body) {
      if (typeof body.link !== "string") throw badRequest("link doit être une chaîne");
      try {
        await saveWaAzzurLink(body.link, admin.userId);
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "Lien invalide");
      }
    } else {
      throw badRequest("enabled ou link est requis");
    }
    return NextResponse.json(await state());
  } catch (error) {
    return handleApiError(error, "PUT /api/admin/whatsapp/azzur");
  }
}
