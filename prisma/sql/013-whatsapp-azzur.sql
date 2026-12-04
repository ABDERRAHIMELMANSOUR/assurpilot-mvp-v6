-- prisma/sql/013-whatsapp-azzur.sql
--
-- WhatsApp -> AZZUR: the fiche created for a conversation (wa_conversations.azzur*).
-- Added columns only; nothing else is touched. Run after 012.
--
-- Optional: the application applies it itself the first time it needs it
-- (WHATSAPP_SQL in src/lib/whatsapp/tables.ts). Safe to run any number of times.

DO $whatsapp_azzur$
BEGIN
  -- 013: AZZUR fiche created from a WhatsApp conversation.
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurSentAt" TIMESTAMP(3);
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurOutcome" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurFicheId" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurDetail" TEXT;
END
$whatsapp_azzur$;
