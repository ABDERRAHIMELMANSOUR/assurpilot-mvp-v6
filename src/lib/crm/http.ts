// src/lib/crm/http.ts
//
// Shared bits of the CRM API routes: the filters read from the query string, and the
// no-store answer (a CDN or shared proxy must never keep a page of lead data).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { societesFor, type CrmAccess } from "@/lib/crm/access";
import type { LeadFilters } from "@/lib/crm/data";

export function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function filtersFrom(req: NextRequest, access: CrmAccess): LeadFilters {
  const p = req.nextUrl.searchParams;
  const consent = p.get("consent");
  const source = p.get("source");
  const call = p.get("call");
  return {
    societes: societesFor(access, p.get("societe")),
    site: p.get("site") || null,
    produit: p.get("produit") || null,
    from: p.get("from") || null,
    to: p.get("to") || null,
    consent: consent === "oui" || consent === "non" ? consent : null,
    waStatus: p.get("wa") || null,
    q: p.get("q") || null,
    source: source === "SITE" || source === "META" ? source : null,
    call: call === "oui" || call === "non" ? call : null,
  };
}
