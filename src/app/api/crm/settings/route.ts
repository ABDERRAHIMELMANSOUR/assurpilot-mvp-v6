// src/app/api/crm/settings/route.ts — the CRM's Réglages tab (administrator only).
//
//   GET  sites, switches, fêtes, welcome template per product, Meta status of the CRM
//        templates per WhatsApp number, last receipts, audit, STOP count
//   PUT  { welcome?, fetes?, birthdays?, feteList?, welcomeTemplate?: { SANTE?, AUTO? } }
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, readJson } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { audit } from "@/lib/crm/gdpr";
import { noStore } from "@/lib/crm/http";
import { CRM_TEMPLATE, FETES, PARAM_KEYS, PRODUITS, type Fete, type Produit } from "@/lib/crm/rules";
import { listSites } from "@/lib/crm/sites";
import { withCrmTables } from "@/lib/crm/tables";
import { crmWhatsAppKilled, loadCrmSettings, saveCrmSettings, templatesOf, type WelcomeTemplate } from "@/lib/crm/whatsapp";
import { sendingNumberForPole } from "@/lib/whatsapp/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const POLES = [
  { produit: "SANTE" as Produit, pole: "SANTE_ALM" as const },
  { produit: "AUTO" as Produit, pole: "AUTO_ALM" as const },
];

function paramCount(body: string | null): number {
  const n = [...(body ?? "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  return n.length ? Math.max(...n) : 0;
}

async function numbers() {
  return Promise.all(
    POLES.map(async ({ produit, pole }) => {
      const n = await sendingNumberForPole(pole);
      const list = n.configured ? await templatesOf(n.wabaId).catch(() => null) : null;
      const crm = Object.values(CRM_TEMPLATE).map((name) => ({ name, status: list?.get(name)?.status ?? (list ? "ABSENT" : "INCONNU") }));
      const approved = list
        ? [...list.entries()].filter(([, t]) => t.status === "APPROVED").map(([name, t]) => ({ name, body: t.body ?? "", params: paramCount(t.body) }))
        : [];
      return { produit, pole, label: n.label, configured: n.configured, metaReachable: !!list, crm, approved };
    })
  );
}

export async function GET() {
  try {
    await requireCrm({ admin: true });
    const [settings, sites, nums, receipts, auditRows, optouts] = await Promise.all([
      loadCrmSettings(),
      listSites(),
      numbers(),
      withCrmTables(() => prisma.webLeadReceipt.findMany({ orderBy: { createdAt: "desc" }, take: 30, select: { id: true, createdAt: true, siteCode: true, status: true, outcome: true, detail: true } })),
      withCrmTables(() => prisma.crmAudit.findMany({ orderBy: { createdAt: "desc" }, take: 30 })),
      withCrmTables(() => prisma.waOptout.count({ where: { NOT: { waId: { startsWith: "d:" } } } })),
    ]);
    return noStore({
      settings, killed: crmWhatsAppKilled(), leadsDisabled: ["1", "true", "yes"].includes((process.env.CRM_LEADS_DISABLED ?? "").trim().toLowerCase()),
      sites, numbers: nums, receipts, audit: auditRows, optouts, paramKeys: PARAM_KEYS, fetes: FETES,
    });
  } catch (error) {
    return handleApiError(error, "crm settings");
  }
}

function readTemplate(v: unknown): WelcomeTemplate | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const t = v as { name?: unknown; params?: unknown };
  const name = String(t.name ?? "").trim();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw badRequest("Nom de modèle invalide");
  const params = Array.isArray(t.params) ? t.params.map(String) : [];
  if (params.some((p) => !(PARAM_KEYS as readonly string[]).includes(p))) throw badRequest("Paramètre de modèle inconnu");
  return { name, params: params.slice(0, 10) };
}

export async function PUT(req: NextRequest) {
  try {
    const access = await requireCrm({ admin: true });
    const b = await readJson<Record<string, unknown>>(req);
    const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
    const patch: Parameters<typeof saveCrmSettings>[0] = { welcome: bool(b.welcome), fetes: bool(b.fetes), birthdays: bool(b.birthdays) };
    if (Array.isArray(b.feteList)) patch.feteList = FETES.filter((f) => (b.feteList as unknown[]).includes(f)) as Fete[];
    if (b.welcomeTemplate && typeof b.welcomeTemplate === "object") {
      const wt: Partial<Record<Produit, WelcomeTemplate | null>> = {};
      for (const p of PRODUITS) {
        const t = readTemplate((b.welcomeTemplate as Record<string, unknown>)[p]);
        if (t !== undefined) wt[p] = t;
      }
      patch.welcomeTemplate = wt;
    }
    await saveCrmSettings(patch, access.user.userId);
    const changed = Object.entries(patch).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`);
    if (changed.length) await audit(access.user, "REGLAGE", changed.join(" ; "));
    return noStore({ settings: await loadCrmSettings() });
  } catch (error) {
    return handleApiError(error, "crm settings save");
  }
}
