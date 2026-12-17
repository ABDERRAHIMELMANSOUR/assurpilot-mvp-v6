// src/app/api/crm/leads/route.ts
//
// CRM (admin + coaches with 2FA, src/lib/crm/access.ts). GET: the leads of the user's sociétés,
// filtered (societe, site, produit, from, to, consent, wa, q, page), with the counters and the
// list of sites for the filter.
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleApiError } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { leadCounters, listLeads } from "@/lib/crm/data";
import { filtersFrom, noStore } from "@/lib/crm/http";
import { withCrmTables } from "@/lib/crm/tables";
import { META_SITE_CODE, META_SITE_LABEL } from "@/lib/crm/metaLeadRules";
import { metaLeadsConfig } from "@/lib/crm/metaLeads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const access = await requireCrm();
    const f = filtersFrom(req, access);
    const page = Math.max(1, Math.min(1000, Number(req.nextUrl.searchParams.get("page")) || 1));
    const [list, counters, sites] = await Promise.all([
      listLeads(f, page),
      leadCounters(f.societes),
      withCrmTables(() => prisma.webLeadSite.findMany({ where: { societe: { in: access.societes } }, select: { code: true, label: true, societe: true }, orderBy: { code: "asc" } })),
    ]);
    // The Meta forms are one more "site" of the filter, for the société they are imported into.
    const meta = metaLeadsConfig();
    if (access.societes.includes(meta.societe)) sites.push({ code: META_SITE_CODE, label: META_SITE_LABEL, societe: meta.societe });
    return noStore({ ...list, counters, sites, isAdmin: access.isAdmin, societes: access.societes });
  } catch (error) {
    return handleApiError(error, "crm leads");
  }
}
