-- 021: Meta Lead Ads (instant forms) in the CRM (src/lib/crm/metaLeads.ts).
-- New columns of web_leads only, all with defaults: existing website leads stay SITE.
-- The app adds them itself on first use (src/lib/crm/tables.ts); run by hand only if that fails.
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
CREATE INDEX IF NOT EXISTS "web_leads_source_createdAt_idx" ON public."web_leads"("source", "createdAt");
