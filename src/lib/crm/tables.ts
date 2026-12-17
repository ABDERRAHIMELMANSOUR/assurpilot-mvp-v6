// src/lib/crm/tables.ts
//
// Creates the CRM tables on first use, like the WhatsApp tables (src/lib/whatsapp/tables.ts),
// so the module works without anyone running SQL by hand. CREATE ... IF NOT EXISTS only.
// Same text as prisma/sql/020-crm-web-leads.sql followed by 021-crm-meta-leads.sql.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const CRM_SQL = `CREATE TABLE IF NOT EXISTS public."web_lead_sites" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "societe" TEXT NOT NULL,
    "produits" TEXT NOT NULL DEFAULT 'SANTE,AUTO',
    "secretEnc" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "web_lead_sites_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS public."web_leads" (
    "id" TEXT NOT NULL,
    "societe" TEXT NOT NULL,
    "produit" TEXT NOT NULL,
    "siteCode" TEXT NOT NULL,
    "site" TEXT NOT NULL DEFAULT '',
    "page" TEXT NOT NULL DEFAULT '',
    "leadRef" TEXT NOT NULL,
    "civilite" TEXT NOT NULL DEFAULT '',
    "prenom" TEXT NOT NULL DEFAULT '',
    "nom" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL,
    "waId" TEXT NOT NULL DEFAULT '',
    "lineType" TEXT NOT NULL,
    "email" TEXT NOT NULL DEFAULT '',
    "codePostal" TEXT NOT NULL DEFAULT '',
    "dateNaissance" TEXT,
    "consentWhatsapp" BOOLEAN NOT NULL DEFAULT false,
    "consentAt" TIMESTAMP(3),
    "consentText" TEXT NOT NULL DEFAULT '',
    "utm" JSONB,
    "gclid" TEXT NOT NULL DEFAULT '',
    "details" JSONB,
    "receivedDay" TEXT NOT NULL,
    "receivedCount" INTEGER NOT NULL DEFAULT 1,
    "lastReceivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastContactAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "waStatus" TEXT NOT NULL DEFAULT 'NON_ENVOYE',
    "waStatusAt" TIMESTAMP(3),
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "web_leads_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS public."web_lead_receipts" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "siteCode" TEXT NOT NULL DEFAULT '',
    "phoneHash" TEXT NOT NULL DEFAULT '',
    "status" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "leadId" TEXT,
    "detail" TEXT NOT NULL DEFAULT '',
    "ipHash" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "web_lead_receipts_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS public."crm_wa_sends" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "occasion" TEXT NOT NULL,
    "waId" TEXT NOT NULL,
    "templateName" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL,
    "detail" TEXT,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "crm_wa_sends_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS public."wa_optouts" (
    "id" TEXT NOT NULL,
    "waId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_optouts_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS public."crm_audit" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL DEFAULT '',
    "action" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "crm_audit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "web_lead_sites_code_key" ON public."web_lead_sites"("code");
CREATE INDEX IF NOT EXISTS "web_leads_societe_createdAt_idx" ON public."web_leads"("societe", "createdAt");
CREATE INDEX IF NOT EXISTS "web_leads_waId_idx" ON public."web_leads"("waId");
CREATE INDEX IF NOT EXISTS "web_leads_phone_idx" ON public."web_leads"("phone");
CREATE INDEX IF NOT EXISTS "web_leads_lastContactAt_idx" ON public."web_leads"("lastContactAt");
CREATE UNIQUE INDEX IF NOT EXISTS "web_leads_societe_phone_receivedDay_key" ON public."web_leads"("societe", "phone", "receivedDay");
CREATE INDEX IF NOT EXISTS "web_lead_receipts_createdAt_idx" ON public."web_lead_receipts"("createdAt");
CREATE INDEX IF NOT EXISTS "web_lead_receipts_siteCode_createdAt_idx" ON public."web_lead_receipts"("siteCode", "createdAt");
CREATE INDEX IF NOT EXISTS "web_lead_receipts_phoneHash_createdAt_idx" ON public."web_lead_receipts"("phoneHash", "createdAt");
CREATE INDEX IF NOT EXISTS "crm_wa_sends_waId_createdAt_idx" ON public."crm_wa_sends"("waId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "crm_wa_sends_leadId_kind_occasion_key" ON public."crm_wa_sends"("leadId", "kind", "occasion");
CREATE UNIQUE INDEX IF NOT EXISTS "wa_optouts_waId_key" ON public."wa_optouts"("waId");
CREATE INDEX IF NOT EXISTS "crm_audit_createdAt_idx" ON public."crm_audit"("createdAt");
DO $fk$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_wa_sends_leadId_fkey') THEN
    ALTER TABLE public."crm_wa_sends" ADD CONSTRAINT "crm_wa_sends_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES public."web_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $fk$;
CREATE INDEX IF NOT EXISTS "web_leads_leadRef_idx" ON public."web_leads"("leadRef");
ALTER TABLE public."web_lead_sites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."web_leads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."web_lead_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."crm_wa_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_optouts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."crm_audit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'SITE';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaLeadId" TEXT;
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "consentCall" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "consentCallAt" TIMESTAMP(3);
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "consentCallText" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "phoneVerified" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaFormId" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaFormName" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaCampaignId" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaCampaignName" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaAdsetId" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaAdsetName" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaAdId" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaAdName" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaPlatform" TEXT NOT NULL DEFAULT '';
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "metaIsOrganic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public."web_leads" ADD COLUMN IF NOT EXISTS "answers" JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS "web_leads_metaLeadId_key" ON public."web_leads"("metaLeadId");
CREATE INDEX IF NOT EXISTS "web_leads_source_createdAt_idx" ON public."web_leads"("source", "createdAt");`;

export const CRM_TABLES_HINT =
  "Les tables du CRM n'ont pas pu être créées (droits insuffisants ?) : exécutez prisma/sql/020-crm-web-leads.sql puis 021-crm-meta-leads.sql dans le SQL editor.";

let ready: Promise<void> | null = null;

/** Statements of CRM_SQL, one per call (a DO block stays whole). */
function statements(): string[] {
  const out: string[] = [];
  let current = "";
  let inBlock = false;
  for (const line of CRM_SQL.split("\n")) {
    current += line + "\n";
    if (/^DO \$fk\$/.test(line)) inBlock = true;
    if (inBlock ? /END \$fk\$;\s*$/.test(line) : /;\s*$/.test(line)) {
      if (current.trim()) out.push(current.trim().replace(/;$/, ""));
      current = "";
      inBlock = false;
    }
  }
  return out;
}

export function ensureCrmTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      for (const s of statements()) await prisma.$executeRawUnsafe(s);
    })().catch((error) => {
      ready = null;
      console.error("[crm] table creation failed:", error instanceof Error ? error.message : error);
      throw error;
    });
  }
  return ready;
}

function isMissingTable(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022");
}

/** Runs `fn`; when a CRM table is missing, creates the tables and tries once more. */
export async function withCrmTables<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    await ensureCrmTables();
    return fn();
  }
}
