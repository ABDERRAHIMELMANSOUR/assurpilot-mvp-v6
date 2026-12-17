// src/app/api/leads/web/route.ts
//
// PUBLIC entry point of the CRM for the ALM and CPA websites (format: src/lib/crm/rules.ts).
// Called from each website's SERVER (form-send.php), never from the visitor's browser: the
// request is signed with the site's own secret (HMAC-SHA256), so a secret written in a web page
// would be public.
//
//   POST /api/leads/web
//     X-Lead-Site: <code>  X-Lead-Timestamp: <unix s>  X-Lead-Signature: sha256=<hex>
//     JSON body "assurpilot.lead.v1"
//
//   201 created · 200 duplicate (same société + phone + Paris day, or same lead_ref)
//   401 signature · 422 fields · 429 rate limit · 503 switched off (CRM_LEADS_DISABLED=1)
//
// Every call is written to web_lead_receipts (site, status, outcome, lead id: never the form).
// The site's société is the one it was created with: a body naming the other société is
// refused. The welcome WhatsApp (src/lib/crm/whatsapp.ts) runs after the answer.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { activeSite } from "@/lib/crm/sites";
import { withCrmTables } from "@/lib/crm/tables";
import {
  checkSignature, parisClock, RATE_PER_PHONE_PER_MIN, RATE_PER_SITE_PER_MIN, readLead, sha256,
} from "@/lib/crm/rules";
import { initialWaStatus, scheduleWelcome } from "@/lib/crm/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY = 32 * 1024;

type Outcome = "CREE" | "DOUBLON" | "SIGNATURE" | "CHAMPS" | "DEBIT" | "DESACTIVE" | "ERREUR";

function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "";
}

async function journal(r: { siteCode: string; phoneHash?: string; status: number; outcome: Outcome; leadId?: string | null; detail?: string; ip: string }) {
  try {
    await withCrmTables(() =>
      prisma.webLeadReceipt.create({
        data: {
          siteCode: r.siteCode.slice(0, 60), phoneHash: r.phoneHash ?? "", status: r.status, outcome: r.outcome,
          leadId: r.leadId ?? null, detail: (r.detail ?? "").slice(0, 300), ipHash: r.ip ? sha256(`ip:${r.ip}`).slice(0, 32) : "",
        },
      })
    );
  } catch (error) {
    console.error("[crm] receipt journal:", error instanceof Error ? error.message : error);
  }
}

function answer(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const siteCode = (req.headers.get("x-lead-site") ?? "").trim().toLowerCase();

  if (["1", "true", "yes"].includes((process.env.CRM_LEADS_DISABLED ?? "").trim().toLowerCase())) {
    await journal({ siteCode, status: 503, outcome: "DESACTIVE", ip });
    return answer({ ok: false, erreur: "désactivé" }, 503);
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY) {
    await journal({ siteCode, status: 422, outcome: "CHAMPS", detail: "corps trop grand", ip });
    return answer({ ok: false, erreur: "champs", champs: { corps: "32 Ko au plus" } }, 422);
  }

  const site = siteCode ? await activeSite(siteCode).catch(() => null) : null;
  const sig = site
    ? checkSignature(site.secret, { timestamp: req.headers.get("x-lead-timestamp"), signature: req.headers.get("x-lead-signature") }, raw)
    : "signature";
  if (!site || sig !== "ok") {
    await journal({ siteCode, status: 401, outcome: "SIGNATURE", detail: site ? sig : "site inconnu ou révoqué", ip });
    return answer({ ok: false, erreur: "signature" }, 401);
  }

  // Rate limit per site.
  const minuteAgo = new Date(Date.now() - 60_000);
  const perSite = await withCrmTables(() => prisma.webLeadReceipt.count({ where: { siteCode, createdAt: { gte: minuteAgo } } }));
  if (perSite >= RATE_PER_SITE_PER_MIN) {
    await journal({ siteCode, status: 429, outcome: "DEBIT", detail: "site", ip });
    return answer({ ok: false, erreur: "trop de requêtes" }, 429);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    await journal({ siteCode, status: 422, outcome: "CHAMPS", detail: "JSON illisible", ip });
    return answer({ ok: false, erreur: "champs", champs: { corps: "JSON attendu (Content-Type: application/json)" } }, 422);
  }
  const check = readLead(body);
  if (!check.ok) {
    await journal({ siteCode, status: 422, outcome: "CHAMPS", detail: Object.keys(check.fields).join(","), ip });
    return answer({ ok: false, erreur: "champs", champs: check.fields }, 422);
  }
  const lead = check.lead;
  if (lead.societe !== site.societe) {
    await journal({ siteCode, status: 422, outcome: "CHAMPS", detail: "société du site", ip });
    return answer({ ok: false, erreur: "champs", champs: { societe: `ce site est enregistré pour ${site.societe}` } }, 422);
  }
  if (!site.produits.includes(lead.produit)) {
    await journal({ siteCode, status: 422, outcome: "CHAMPS", detail: "produit du site", ip });
    return answer({ ok: false, erreur: "champs", champs: { produit: `ce site est enregistré pour ${site.produits.join(", ")}` } }, 422);
  }

  const phoneHash = sha256(`phone:${lead.phone}`);
  const perPhone = await prisma.webLeadReceipt.count({ where: { phoneHash, createdAt: { gte: minuteAgo } } });
  if (perPhone >= RATE_PER_PHONE_PER_MIN) {
    await journal({ siteCode, phoneHash, status: 429, outcome: "DEBIT", detail: "téléphone", ip });
    return answer({ ok: false, erreur: "trop de requêtes" }, 429);
  }

  try {
    // The same lead_ref sent again (the site retried): the same answer, nothing new.
    const sameRef = await prisma.webLead.findFirst({ where: { leadRef: lead.leadRef, siteCode }, select: { id: true } });
    if (sameRef) {
      await journal({ siteCode, phoneHash, status: 200, outcome: "DOUBLON", leadId: sameRef.id, detail: "lead_ref", ip });
      return answer({ ok: true, lead_id: sameRef.id, doublon: true }, 200);
    }

    const now = new Date();
    const receivedDay = parisClock(now).ymd;
    const existing = await prisma.webLead.findUnique({
      where: { societe_phone_receivedDay: { societe: lead.societe, phone: lead.phone, receivedDay } },
      select: { id: true },
    });
    if (existing) {
      await prisma.webLead.update({
        where: { id: existing.id },
        data: {
          receivedCount: { increment: 1 }, lastReceivedAt: now, lastContactAt: now,
          ...(lead.page ? { page: lead.page } : {}),
          ...(Object.keys(lead.utm).length ? { utm: lead.utm } : {}),
          ...(lead.gclid ? { gclid: lead.gclid } : {}),
          // A consent given on the second form counts; a "no" never removes an earlier "yes".
          ...(lead.consent ? { consentWhatsapp: true, consentAt: lead.consentAt, consentText: lead.consentText } : {}),
        },
      });
      await journal({ siteCode, phoneHash, status: 200, outcome: "DOUBLON", leadId: existing.id, detail: "même jour", ip });
      return answer({ ok: true, lead_id: existing.id, doublon: true }, 200);
    }

    const base = {
      societe: lead.societe, produit: lead.produit, isTest: site.isTest, lineType: lead.lineType, waId: lead.waId, consentWhatsapp: lead.consent,
    };
    const waStatus = await initialWaStatus(base);
    let created: { id: string };
    try {
      created = await prisma.webLead.create({
        data: {
          ...base, siteCode, site: lead.site, page: lead.page, leadRef: lead.leadRef,
          civilite: lead.civilite, prenom: lead.prenom, nom: lead.nom, phone: lead.phone,
          email: lead.email, codePostal: lead.codePostal, dateNaissance: lead.dateNaissance,
          consentAt: lead.consentAt, consentText: lead.consentText,
          utm: Object.keys(lead.utm).length ? lead.utm : Prisma.JsonNull, gclid: lead.gclid,
          details: Object.keys(lead.details).length ? lead.details : Prisma.JsonNull,
          receivedDay, waStatus, waStatusAt: now,
        },
        select: { id: true },
      });
    } catch (error) {
      // The same phone at the same second from two forms: the other one created it.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const again = await prisma.webLead.findUnique({
          where: { societe_phone_receivedDay: { societe: lead.societe, phone: lead.phone, receivedDay } }, select: { id: true },
        });
        await journal({ siteCode, phoneHash, status: 200, outcome: "DOUBLON", leadId: again?.id, detail: "concurrent", ip });
        return answer({ ok: true, lead_id: again?.id ?? null, doublon: true }, 200);
      }
      throw error;
    }
    await journal({ siteCode, phoneHash, status: 201, outcome: "CREE", leadId: created.id, ip });
    console.info(`[crm] lead ${created.id} ${siteCode} ${lead.societe}/${lead.produit} ${waStatus}`);
    if (waStatus === "EN_ATTENTE") scheduleWelcome(created.id);
    return answer({ ok: true, lead_id: created.id, doublon: false }, 201);
  } catch (error) {
    console.error("[crm] lead error:", error instanceof Error ? error.message : error);
    await journal({ siteCode, phoneHash, status: 500, outcome: "ERREUR", ip });
    return answer({ ok: false, erreur: "erreur interne, lead non enregistré" }, 500);
  }
}
