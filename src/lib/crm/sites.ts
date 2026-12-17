// src/lib/crm/sites.ts
//
// The websites allowed to send leads, each bound to ONE société, each with its own HMAC
// secret. The secret is shown ONCE to the administrator when the site is created (to give to
// the session that manages the websites) and stored encrypted (AES-256-GCM, key derived from
// CRM_SECRET_KEY, else NEXTAUTH_SECRET: changing that key makes every site secret unreadable,
// so the sites must then be created again).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { withCrmTables } from "@/lib/crm/tables";
import { isProduit, isSociete, type Produit, type Societe } from "@/lib/crm/rules";

function key(): Buffer {
  const raw = (process.env.CRM_SECRET_KEY || process.env.NEXTAUTH_SECRET || "").trim();
  if (raw.length < 16) throw new Error("CRM_SECRET_KEY (ou NEXTAUTH_SECRET) absent : impossible de chiffrer les secrets des sites");
  return createHash("sha256").update(`crm-sites:${raw}`).digest();
}

export function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
}

export function decryptSecret(stored: string): string | null {
  try {
    const [v, iv, tag, data] = stored.split(".");
    if (v !== "v1") return null;
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export type SiteRow = {
  id: string; code: string; label: string; societe: Societe; produits: Produit[];
  isActive: boolean; isTest: boolean; createdAt: string; revokedAt: string | null;
};

function toRow(s: { id: string; code: string; label: string; societe: string; produits: string; isActive: boolean; isTest: boolean; createdAt: Date; revokedAt: Date | null }): SiteRow {
  return {
    id: s.id, code: s.code, label: s.label, societe: s.societe as Societe,
    produits: s.produits.split(",").filter(isProduit), isActive: s.isActive, isTest: s.isTest,
    createdAt: s.createdAt.toISOString(), revokedAt: s.revokedAt?.toISOString() ?? null,
  };
}

export async function listSites(): Promise<SiteRow[]> {
  const rows = await withCrmTables(() => prisma.webLeadSite.findMany({ orderBy: [{ isActive: "desc" }, { code: "asc" }] }));
  return rows.map(toRow);
}

/** The active site with this code and its secret, or null. */
export async function activeSite(code: string): Promise<(SiteRow & { secret: string }) | null> {
  if (!/^[a-z0-9][a-z0-9-]{1,49}$/.test(code)) return null;
  const s = await withCrmTables(() => prisma.webLeadSite.findUnique({ where: { code } }));
  if (!s || !s.isActive) return null;
  const secret = decryptSecret(s.secretEnc);
  return secret ? { ...toRow(s), secret } : null;
}

export class SiteError extends Error {}

/** Creates a site; returns it with its secret, shown once. */
export async function createSite(
  input: { code: string; label: string; societe: string; produits: string[]; isTest: boolean },
  by: string
): Promise<SiteRow & { secret: string }> {
  const code = input.code.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,49}$/.test(code)) throw new SiteError("Code : 2 à 50 caractères, minuscules, chiffres et tirets");
  if (!isSociete(input.societe)) throw new SiteError("Société : ALM ou CPA");
  const produits = input.produits.filter(isProduit);
  if (!produits.length) throw new SiteError("Au moins un produit : SANTE ou AUTO");
  const secret = randomBytes(32).toString("base64url");
  const existing = await withCrmTables(() => prisma.webLeadSite.findUnique({ where: { code } }));
  if (existing) throw new SiteError("Ce code existe déjà : révoquez-le ou choisissez un autre code");
  const s = await prisma.webLeadSite.create({
    data: {
      code, label: input.label.trim().slice(0, 80), societe: input.societe, produits: produits.join(","),
      secretEnc: encryptSecret(secret), isTest: input.isTest, createdById: by,
    },
  });
  return { ...toRow(s), secret };
}

export async function revokeSite(id: string): Promise<SiteRow> {
  const s = await prisma.webLeadSite.update({ where: { id }, data: { isActive: false, revokedAt: new Date() } });
  return toRow(s);
}
