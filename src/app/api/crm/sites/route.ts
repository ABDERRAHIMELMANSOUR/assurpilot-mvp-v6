// src/app/api/crm/sites/route.ts — create a website key (administrator). The secret is in this
// answer only: AssurPilot keeps it encrypted and never shows it again.
import type { NextRequest } from "next/server";
import { badRequest, handleApiError, readJson } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { audit } from "@/lib/crm/gdpr";
import { noStore } from "@/lib/crm/http";
import { createSite, listSites, SiteError } from "@/lib/crm/sites";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireCrm({ admin: true });
    return noStore({ sites: await listSites() });
  } catch (error) {
    return handleApiError(error, "crm sites");
  }
}

export async function POST(req: NextRequest) {
  try {
    const access = await requireCrm({ admin: true });
    const b = await readJson<{ code?: string; label?: string; societe?: string; produits?: string[]; isTest?: boolean }>(req);
    try {
      const site = await createSite(
        { code: String(b.code ?? ""), label: String(b.label ?? ""), societe: String(b.societe ?? ""), produits: Array.isArray(b.produits) ? b.produits.map(String) : [], isTest: b.isTest === true },
        access.user.userId
      );
      await audit(access.user, "SITE_CREE", `${site.code} (${site.societe} ${site.produits.join("+")}${site.isTest ? ", TEST" : ""})`);
      return noStore({ site }, 201);
    } catch (e) {
      if (e instanceof SiteError) throw badRequest(e.message);
      throw e;
    }
  } catch (error) {
    return handleApiError(error, "crm site create");
  }
}
