// src/app/api/crm/test-lead/route.ts — send one TEST lead through the real entry point
// (administrator). It is signed with the key of a TEST site, exactly as a website would, so it
// checks signature, fields, duplicates and the receipt journal. A TEST lead never gets WhatsApp.
// Body: { site: <code of an active TEST site>, produit: "SANTE" | "AUTO", consentement?: boolean }
import { randomInt, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { badRequest, handleApiError, readJson } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { noStore } from "@/lib/crm/http";
import { exampleBody, isProduit, signBody } from "@/lib/crm/rules";
import { activeSite } from "@/lib/crm/sites";
import { POST as receiveLead } from "@/app/api/leads/web/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    await requireCrm({ admin: true });
    const b = await readJson<{ site?: string; produit?: string; consentement?: boolean }>(req);
    const site = await activeSite(String(b.site ?? "").trim().toLowerCase());
    if (!site || !site.isTest) throw badRequest("Choisissez un site TEST actif (Réglages › Sites)");
    const produit = String(b.produit ?? site.produits[0]);
    if (!isProduit(produit) || !site.produits.includes(produit)) throw badRequest("Produit non prévu pour ce site");

    const now = new Date();
    const body = {
      ...exampleBody(),
      lead_ref: `test-${randomUUID()}`,
      societe: site.societe,
      site: site.label || site.code,
      page: "https://test.invalid/formulaire",
      produit,
      prenom: "TEST",
      nom: "AssurPilot",
      telephone: `06${String(randomInt(0, 100_000_000)).padStart(8, "0")}`,
      email: "test@test.invalid",
      consentement_whatsapp: { valeur: b.consentement !== false, horodatage: now.toISOString(), texte: "Lead de test" },
    };
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(now.getTime() / 1000));
    const signed = new NextRequest(new URL("/api/leads/web", req.nextUrl.origin), {
      method: "POST",
      body: raw,
      headers: {
        "content-type": "application/json",
        "x-lead-site": site.code,
        "x-lead-timestamp": ts,
        "x-lead-signature": signBody(site.secret, ts, raw),
      },
    });
    const res = await receiveLead(signed);
    return noStore({ status: res.status, answer: await res.json() });
  } catch (error) {
    return handleApiError(error, "crm test lead");
  }
}
