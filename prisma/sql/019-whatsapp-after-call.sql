-- 019: automatic WhatsApp message after an adviser qualifies a call
-- (src/lib/whatsapp/afterCall.ts): one row per call (the claim that prevents a second
-- send), and which journey a conversation's welcome state belongs to.
-- The app adds these itself on first use (src/lib/whatsapp/tables.ts).
CREATE TABLE IF NOT EXISTS public."wa_after_call" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "resultat" TEXT NOT NULL,
    "waId" TEXT NOT NULL DEFAULT '',
    "adviserId" TEXT,
    "pole" TEXT,
    "state" TEXT NOT NULL,
    "detail" TEXT,
    "conversationId" TEXT,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_after_call_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_after_call_callId_key" ON public."wa_after_call"("callId");
CREATE INDEX IF NOT EXISTS "wa_after_call_waId_createdAt_idx" ON public."wa_after_call"("waId", "createdAt");
CREATE INDEX IF NOT EXISTS "wa_after_call_createdAt_idx" ON public."wa_after_call"("createdAt");
ALTER TABLE public."wa_after_call" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "welcomeSource" TEXT;
