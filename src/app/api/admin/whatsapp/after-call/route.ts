// src/app/api/admin/whatsapp/after-call/route.ts
//
// ADMINISTRATOR ONLY. Automatic WhatsApp message after a call is qualified
// (src/lib/whatsapp/afterCall.ts).
// GET : the switch, the emergency stop, the messages ticked, per pôle with a WhatsApp number
//       the standard number used and the state of the 3 templates at Meta, the counts of the
//       last 7 days and the latest 20 calls handled.
// PUT : { enabled?: boolean, kinds?: ("CONTRAT"|"NRP"|"ORIENTATION")[], standards?: { POLE: "01 80 ..." | "" } }.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, readJson, requireRole } from "@/lib/api";
import { ROUTE_LABEL, isRouteKey, routeKeyFor, type RouteKey } from "@/lib/azzurRouting";
import { sendingNumberForPole } from "@/lib/whatsapp/config";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { formatAdviserPhone } from "@/lib/whatsapp/welcomeRules";
import {
  AFTER_CALL_POLES, afterCallKilled, afterCallTemplates, loadAfterCallSettings, poleCanSend, saveAfterCallSettings,
} from "@/lib/whatsapp/afterCall";
import { AFTER_CALL_KINDS, AFTER_CALL_TEMPLATE, afterCallTemplateBody, type AfterCallKind } from "@/lib/whatsapp/afterCallRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function state() {
  const settings = await loadAfterCallSettings();
  const lines = await prisma.phoneLine.findMany({
    where: { isActive: true },
    select: { label: true, numeroMasque: true, team: { select: { nom: true } } },
  });
  const poles = await Promise.all(
    AFTER_CALL_POLES.map(async (pole: RouteKey) => {
      const canSend = poleCanSend(pole);
      const lineNumbers = [...new Set(lines.filter((l) => routeKeyFor(l.team?.nom ?? null, l.label) === pole).map((l) => formatAdviserPhone(l.numeroMasque)))];
      let number: { label: string; displayNumber: string } | null = null;
      let templates: { kind: AfterCallKind; name: string; status: string | null; body: string }[] = [];
      if (canSend) {
        const n = await sendingNumberForPole(pole);
        number = { label: n.label, displayNumber: n.displayNumber };
        const meta = n.wabaId ? await afterCallTemplates(n.wabaId) : null;
        templates = AFTER_CALL_KINDS.map((kind) => {
          const t = meta?.get(AFTER_CALL_TEMPLATE[kind]);
          return { kind, name: AFTER_CALL_TEMPLATE[kind], status: meta ? t?.status ?? "ABSENT" : null, body: t?.body ?? afterCallTemplateBody(kind, pole) };
        });
      }
      return { pole, label: ROUTE_LABEL[pole], canSend, number, lineNumbers, standard: settings.standards[pole] ?? "", templates };
    })
  );
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [counts, recent] = await Promise.all([
    withWhatsAppTables(() => prisma.waAfterCall.groupBy({ by: ["kind", "state"], where: { createdAt: { gte: since } }, _count: { _all: true } })),
    withWhatsAppTables(() => prisma.waAfterCall.findMany({ orderBy: { createdAt: "desc" }, take: 20 })),
  ]);
  const advisers = await prisma.user.findMany({
    where: { id: { in: [...new Set(recent.map((r) => r.adviserId).filter((x): x is string => !!x))] } },
    select: { id: true, prenom: true, nom: true },
  });
  const nameOf = new Map(advisers.map((a) => [a.id, `${a.prenom} ${a.nom}`]));
  return {
    enabled: settings.enabled,
    killed: afterCallKilled(),
    kinds: settings.kinds,
    poles,
    counts: counts.map((c) => ({ kind: c.kind, state: c.state, n: c._count._all })),
    recent: recent.map((r) => ({
      id: r.id, createdAt: r.createdAt, kind: r.kind, resultat: r.resultat, state: r.state, detail: r.detail,
      waId: r.waId, pole: r.pole, adviser: r.adviserId ? nameOf.get(r.adviserId) ?? "" : "",
    })),
  };
}

export async function GET() {
  try {
    await requireRole("ADMINISTRATEUR");
    return NextResponse.json(await state());
  } catch (error) {
    return handleApiError(error, "GET /api/admin/whatsapp/after-call");
  }
}

export async function PUT(req: NextRequest) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const body = await readJson<{ enabled?: unknown; kinds?: unknown; standards?: unknown }>(req);
    const patch: Parameters<typeof saveAfterCallSettings>[0] = {};
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") throw badRequest("enabled doit valoir true ou false");
      patch.enabled = body.enabled;
    }
    if (body.kinds !== undefined) {
      if (!Array.isArray(body.kinds) || !body.kinds.every((k) => (AFTER_CALL_KINDS as readonly unknown[]).includes(k))) {
        throw badRequest("kinds : CONTRAT, NRP ou ORIENTATION");
      }
      patch.kinds = AFTER_CALL_KINDS.filter((k) => (body.kinds as unknown[]).includes(k));
    }
    if (body.standards !== undefined) {
      if (!body.standards || typeof body.standards !== "object") throw badRequest("standards invalide");
      const standards: Partial<Record<RouteKey, string>> = {};
      for (const [pole, v] of Object.entries(body.standards as Record<string, unknown>)) {
        if (!isRouteKey(pole) || typeof v !== "string") throw badRequest("standards invalide");
        const digits = v.replace(/[^\d]/g, "");
        if (v.trim() && (digits.length < 9 || digits.length > 13)) throw badRequest(`Numéro du standard invalide pour ${ROUTE_LABEL[pole]}`);
        standards[pole] = v;
      }
      patch.standards = standards;
    }
    await saveAfterCallSettings(patch, admin.userId);
    return NextResponse.json(await state());
  } catch (error) {
    return handleApiError(error, "PUT /api/admin/whatsapp/after-call");
  }
}
