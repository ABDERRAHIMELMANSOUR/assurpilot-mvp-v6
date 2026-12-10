// src/app/api/admin/whatsapp/azzur/route.ts
//
// ADMINISTRATOR ONLY. WhatsApp -> AZZUR fiches (ALM Santé, src/lib/whatsapp/azzur.ts).
// GET : the switch, the WhatsApp numbers and their pôle, each pôle's link as it may be
//       shown (host + id_prov, never the key), the master AZZUR switch, the advisers of
//       each pôle and whether they have an AZZUR id, the latest WhatsApp fiches, and the
//       client conversations of the last 30 days still without a fiche, with the reason.
// PUT : { enabled: boolean }, { pole, link } ("" removes it) or { slot, pole } (the pôle
//       of a WhatsApp number).
// POST: { action: "catchup" } creates the missing fiches that can be created now.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, readJson, requireRole } from "@/lib/api";
import { ROUTE_KEYS, ROUTE_LABEL, isRouteKey, routeKeyFor } from "@/lib/azzurRouting";
import { WA_SLOTS, allNumbers, waNumber } from "@/lib/whatsapp/config";
import { loadAzzurUserMap, loadEffectiveConfig } from "@/lib/azzurRoutesStore";
import {
  catchUpWaitingFiches, describeLink, listWaitingConversations, loadWaAzzurSettings, poleOfNumber, saveNumberPole,
  saveWaAzzurEnabled, saveWaAzzurLink,
} from "@/lib/whatsapp/azzur";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The catch-up sends up to 50 fiches one after the other.
export const maxDuration = 60;

async function state() {
  const [settings, effective, userMap, advisers, recent, waiting] = await Promise.all([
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
    withWhatsAppTables(() => listWaitingConversations()),
  ]);
  const withPole = advisers
    .map((a) => ({ a, pole: routeKeyFor(a.team?.nom ?? null, null) }))
    .filter((x) => x.pole !== null);
  return {
    enabled: settings.enabled,
    azzurEnabled: effective.config.ready,
    // Phone number ids are not secret, but the page only needs the slot and the shown number.
    numbers: allNumbers()
      .filter((n) => n.configured)
      .map((n) => ({
        slot: n.slot,
        label: n.label,
        displayNumber: n.displayNumber,
        pole: poleOfNumber(n.phoneNumberId, settings.poles),
        // A pôle's dedicated number belongs to that pôle; only main / backup are set here.
        fixed: n.pole !== null,
      })),
    poles: ROUTE_KEYS.map((key) => ({
      key,
      label: ROUTE_LABEL[key],
      link: describeLink(settings.links[key]),
      advisers: withPole
        .filter((x) => x.pole === key)
        .map(({ a }) => ({ id: a.id, nom: a.nom, prenom: a.prenom, team: a.team?.nom ?? null, azzurId: userMap[a.id] ?? null })),
    })),
    recent,
    waiting,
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
    const body = await readJson<{ enabled?: unknown; link?: unknown; pole?: unknown; slot?: unknown }>(req);
    if ("enabled" in body) {
      if (typeof body.enabled !== "boolean") throw badRequest("enabled doit valoir true ou false");
      await saveWaAzzurEnabled(body.enabled, admin.userId);
      console.info(`[whatsapp] azzur fiches ${body.enabled ? "enabled" : "disabled"} by ${admin.userId}`);
    } else if ("link" in body) {
      if (!isRouteKey(body.pole)) throw badRequest("pôle inconnu");
      if (typeof body.link !== "string") throw badRequest("link doit être une chaîne");
      try {
        await saveWaAzzurLink(body.pole, body.link, admin.userId);
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "Lien invalide");
      }
    } else if ("slot" in body) {
      if (!WA_SLOTS.includes(body.slot as never)) throw badRequest("numéro inconnu");
      if (!isRouteKey(body.pole)) throw badRequest("pôle inconnu");
      const number = waNumber(body.slot as (typeof WA_SLOTS)[number]);
      if (!number.configured) throw badRequest("Ce numéro n'est pas configuré");
      await saveNumberPole(number.phoneNumberId, body.pole, admin.userId);
      console.info(`[whatsapp] number ${number.slot} -> pôle ${body.pole} by ${admin.userId}`);
    } else {
      throw badRequest("enabled, link ou slot est requis");
    }
    return NextResponse.json(await state());
  } catch (error) {
    return handleApiError(error, "PUT /api/admin/whatsapp/azzur");
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const body = await readJson<{ action?: unknown }>(req);
    if (body.action !== "catchup") throw badRequest("action inconnue");
    const result = await withWhatsAppTables(() => catchUpWaitingFiches());
    console.info(`[whatsapp] azzur catch-up by ${admin.userId}:`, result);
    return NextResponse.json({ result, ...(await state()) });
  } catch (error) {
    return handleApiError(error, "POST /api/admin/whatsapp/azzur");
  }
}
