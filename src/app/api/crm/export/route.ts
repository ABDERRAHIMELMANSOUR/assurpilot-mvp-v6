// src/app/api/crm/export/route.ts
//
// ADMINISTRATOR ONLY. CSV of the leads matching the filters (at most 10 000), logged in the
// CRM audit. Cells starting with = + - @ are neutralised (no spreadsheet formula).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleApiError } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { leadWhere } from "@/lib/crm/data";
import { audit } from "@/lib/crm/gdpr";
import { filtersFrom } from "@/lib/crm/http";
import { withCrmTables } from "@/lib/crm/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function cell(v: unknown): string {
  let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export async function GET(req: NextRequest) {
  try {
    const access = await requireCrm({ admin: true });
    const f = filtersFrom(req, access);
    const rows = await withCrmTables(() => prisma.webLead.findMany({ where: leadWhere(f), orderBy: { createdAt: "desc" }, take: 10_000 }));
    const head = ["recu_le", "societe", "produit", "site", "page", "civilite", "prenom", "nom", "telephone", "email", "code_postal",
      "date_naissance", "consentement_whatsapp", "consentement_le", "statut_whatsapp", "utm", "gclid", "details", "test",
      "source", "accord_appel", "accord_appel_le", "verification_sms", "reponses", "meta_campagne", "meta_ensemble", "meta_pub",
      "meta_formulaire", "meta_plateforme", "meta_lead_id"];
    const lines = rows.map((r) => [r.createdAt.toISOString(), r.societe, r.produit, r.site, r.page, r.civilite, r.prenom, r.nom, r.phone, r.email,
      r.codePostal, r.dateNaissance, r.consentWhatsapp ? "oui" : "non", r.consentAt?.toISOString() ?? "", r.waStatus, r.utm, r.gclid, r.details, r.isTest ? "oui" : "",
      r.metaLeadId ? "META" : "SITE", r.metaLeadId ? (r.consentCall ? "oui" : "non") : "", r.consentCallAt?.toISOString() ?? "", r.phoneVerified,
      Array.isArray(r.answers) ? (r.answers as { question: string; answer: string }[]).map((a) => `${a.question} : ${a.answer}`).join(" | ") : "",
      r.metaCampaignName, r.metaAdsetName, r.metaAdName, r.metaFormName, r.metaPlatform, r.metaLeadId ?? ""].map(cell).join(";"));
    await audit(access.user, "EXPORT", `${rows.length} lead(s) exporté(s)`);
    const csv = "﻿" + [head.join(";"), ...lines].join("\r\n");
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="leads-crm-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return handleApiError(error, "crm export");
  }
}
