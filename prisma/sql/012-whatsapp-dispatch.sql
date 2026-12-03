-- prisma/sql/012-whatsapp-dispatch.sql
--
-- WhatsApp: who started a conversation from the app (wa_conversations.initiatedById) and
-- the per-adviser WhatsApp dispatching (wa_dispatch). One added column and one NEW table;
-- nothing else is touched. Run after 011.
--
-- Optional: the application applies it itself the first time it needs it
-- (WHATSAPP_SQL in src/lib/whatsapp/tables.ts, which holds 011 + 012). Safe to run any number of times.

DO $whatsapp_dispatch$
BEGIN
  -- 012: conversations started from the app, and the WhatsApp dispatching.
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "initiatedById" TEXT;
  CREATE INDEX IF NOT EXISTS "wa_conversations_initiatedById_idx" ON public."wa_conversations"("initiatedById");
  CREATE TABLE IF NOT EXISTS public."wa_dispatch" (
    "userId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "lastAssignedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedById" TEXT,
    CONSTRAINT "wa_dispatch_pkey" PRIMARY KEY ("userId")
  );
  ALTER TABLE public."wa_dispatch" ENABLE ROW LEVEL SECURITY;
END
$whatsapp_dispatch$;
