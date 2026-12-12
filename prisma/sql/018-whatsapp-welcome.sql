-- 018: automatic WhatsApp welcome of a client who opens a conversation
-- (src/lib/whatsapp/welcome.ts): its state per conversation, the callback slot the client
-- gave, and which messages the automation sent on behalf of the adviser.
-- The app adds these columns itself on first use (src/lib/whatsapp/tables.ts).
ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "welcomeState" TEXT;
ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "welcomeAt" TIMESTAMP(3);
ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "welcomeDetail" TEXT;
ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "callbackSlot" TEXT;
ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "callbackSlotAt" TIMESTAMP(3);
ALTER TABLE public."wa_messages" ADD COLUMN IF NOT EXISTS "autoStep" TEXT;
