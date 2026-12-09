-- WhatsApp: Meta ad of a client, lead qualification, Conversions API journal.
-- Also run automatically on first use (src/lib/whatsapp/tables.ts).
DO $wa015$
BEGIN
  -- 015: Meta ad of a client (click to WhatsApp), lead qualification, Conversions API journal.
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adSourceId" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adSourceUrl" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adHeadline" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "ctwaClid" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adReferralAt" TIMESTAMP(3);
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "leadStatus" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "leadQualifiedAt" TIMESTAMP(3);
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "leadQualifiedById" TEXT;
  CREATE TABLE IF NOT EXISTS public."wa_conversion_events" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "leadStatus" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "eventId" TEXT NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_conversion_events_pkey" PRIMARY KEY ("id")
  );
  CREATE INDEX IF NOT EXISTS "wa_conversion_events_conversationId_createdAt_idx" ON public."wa_conversion_events"("conversationId", "createdAt");
  ALTER TABLE public."wa_conversion_events" ENABLE ROW LEVEL SECURITY;
END
$wa015$;
