-- 016: a client whose first WhatsApp message was a Meta ad's prefilled message counts as
-- coming from an ad, even when Meta sent no referral (src/lib/whatsapp/adPrefill.ts).
-- The app adds this column itself on first use (src/lib/whatsapp/tables.ts).
ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adPrefillAt" TIMESTAMP(3);
