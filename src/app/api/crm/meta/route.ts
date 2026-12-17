// src/app/api/crm/meta/route.ts — Meta Lead Ads import, CRM > Réglages (administrator only).
//
//   GET   configuration (no secret shown), webhook URL, last run, Meta leads stored
//   POST  { days?: 1..90 } runs the import now: since the last run, or the last `days` days
//         (90 = everything Meta still keeps). Never sends anything to the prospects.
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleApiError, readJson } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { audit } from "@/lib/crm/gdpr";
import { noStore } from "@/lib/crm/http";
import { lastSync, metaLeadsConfig, syncMetaLeads } from "@/lib/crm/metaLeads";
import { withCrmTables } from "@/lib/crm/tables";
import { publicBaseUrl } from "@/lib/whatsapp/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function state() {
  const cfg = metaLeadsConfig();
  const [last, stored, today] = await Promise.all([
    lastSync(),
    withCrmTables(() => prisma.webLead.count({ where: { metaLeadId: { not: null } } })),
    withCrmTables(() => prisma.webLead.count({ where: { metaLeadId: { not: null }, createdAt: { gte: new Date(Date.now() - 86400_000) } } })),
  ]);
  const base = publicBaseUrl().replace(/\/$/, "");
  return {
    configured: cfg.configured,
    disabled: cfg.disabled,
    pageId: cfg.pageId,
    societe: cfg.societe,
    hasToken: !!cfg.token,
    ownToken: cfg.ownToken,
    hasVerifyToken: !!cfg.verifyToken,
    hasAppSecret: !!cfg.appSecret,
    webhookUrl: base ? `${base}/api/meta/leads/webhook` : "/api/meta/leads/webhook",
    last,
    stored,
    last24h: today,
  };
}

export async function GET() {
  try {
    await requireCrm({ admin: true });
    return noStore(await state());
  } catch (error) {
    return handleApiError(error, "crm meta");
  }
}

export async function POST(req: NextRequest) {
  try {
    const access = await requireCrm({ admin: true });
    const body = (await readJson(req).catch(() => ({}))) as { days?: unknown };
    const days = Number(body?.days);
    const cfg = metaLeadsConfig();
    if (!cfg.configured) return noStore({ error: "Aucun jeton Meta : META_LEADS_ACCESS_TOKEN à renseigner dans Vercel" }, 400);
    if (cfg.disabled) return noStore({ error: "Import coupé (META_LEADS_DISABLED)" }, 400);
    const report = await syncMetaLeads(Number.isFinite(days) && days >= 1 ? { days: Math.min(90, Math.round(days)) } : {});
    await audit(access.user, "IMPORT_META", `import Meta${days ? ` ${Math.min(90, Math.round(days))} j` : ""} : ${report?.created ?? 0} créé(s), ${report?.errors.length ?? 0} erreur(s)`);
    return noStore({ report, ...(await state()) });
  } catch (error) {
    return handleApiError(error, "crm meta sync");
  }
}
