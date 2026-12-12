// src/lib/whatsapp/tables.ts
//
// Creates the WhatsApp tables on first use, as the Keyyo and routing journals do,
// so the feature works without anyone running SQL by hand. CREATE ... IF NOT
// EXISTS only: nothing else is touched. Same text as prisma/sql/011-whatsapp.sql followed by
// prisma/sql/012-whatsapp-dispatch.sql and 013-whatsapp-azzur.sql, 015-whatsapp-leads.sql, 016-whatsapp-ad-prefill.sql, 017-whatsapp-message-delete.sql, 018-whatsapp-welcome.sql and 019-whatsapp-after-call.sql.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const WHATSAPP_SQL = `DO $whatsapp$
BEGIN
  CREATE TABLE IF NOT EXISTS public."wa_conversations" (
      "id" TEXT NOT NULL,
      "waId" TEXT NOT NULL,
      "clientPhone" TEXT NOT NULL DEFAULT '',
      "clientName" TEXT NOT NULL DEFAULT '',
      "ownerUserId" TEXT,
      "assignedAt" TIMESTAMP(3),
      "assignedById" TEXT,
      "lastInboundAt" TIMESTAMP(3),
      "lastInboundPhoneNumberId" TEXT,
      "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "lastMessagePreview" TEXT NOT NULL DEFAULT '',
      "unreadCount" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

      CONSTRAINT "wa_conversations_pkey" PRIMARY KEY ("id")
  );

  CREATE TABLE IF NOT EXISTS public."wa_messages" (
      "id" TEXT NOT NULL,
      "conversationId" TEXT NOT NULL,
      "direction" TEXT NOT NULL,
      "type" TEXT NOT NULL DEFAULT 'text',
      "body" TEXT NOT NULL DEFAULT '',
      "templateName" TEXT,
      "templateLanguage" TEXT,
      "templateParams" JSONB,
      "waMessageId" TEXT,
      "phoneNumberId" TEXT NOT NULL DEFAULT '',
      "status" TEXT NOT NULL,
      "errorCode" TEXT,
      "errorTitle" TEXT,
      "sentById" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "statusAt" TIMESTAMP(3),

      CONSTRAINT "wa_messages_pkey" PRIMARY KEY ("id")
  );

  CREATE TABLE IF NOT EXISTS public."wa_switch_log" (
      "id" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "fromSlot" TEXT NOT NULL,
      "toSlot" TEXT NOT NULL,
      "actorId" TEXT,
      "actorName" TEXT NOT NULL DEFAULT '',

      CONSTRAINT "wa_switch_log_pkey" PRIMARY KEY ("id")
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "wa_conversations_waId_key" ON public."wa_conversations"("waId");
  CREATE INDEX IF NOT EXISTS "wa_conversations_ownerUserId_lastMessageAt_idx" ON public."wa_conversations"("ownerUserId", "lastMessageAt");
  CREATE INDEX IF NOT EXISTS "wa_conversations_lastMessageAt_idx" ON public."wa_conversations"("lastMessageAt");
  CREATE INDEX IF NOT EXISTS "wa_conversations_clientPhone_idx" ON public."wa_conversations"("clientPhone");
  CREATE UNIQUE INDEX IF NOT EXISTS "wa_messages_waMessageId_key" ON public."wa_messages"("waMessageId");
  CREATE INDEX IF NOT EXISTS "wa_messages_conversationId_createdAt_idx" ON public."wa_messages"("conversationId", "createdAt");
  CREATE INDEX IF NOT EXISTS "wa_switch_log_createdAt_idx" ON public."wa_switch_log"("createdAt");
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversations_ownerUserId_fkey') THEN
    ALTER TABLE public."wa_conversations" ADD CONSTRAINT "wa_conversations_ownerUserId_fkey"
      FOREIGN KEY ("ownerUserId") REFERENCES public."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_messages_conversationId_fkey') THEN
    ALTER TABLE public."wa_messages" ADD CONSTRAINT "wa_messages_conversationId_fkey"
      FOREIGN KEY ("conversationId") REFERENCES public."wa_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  -- Client numbers and message content: not reachable through Supabase's REST API with the anon key.
  ALTER TABLE public."wa_conversations" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public."wa_messages" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public."wa_switch_log" ENABLE ROW LEVEL SECURITY;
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
  -- Received images, voice messages, videos and documents.
  ALTER TABLE public."wa_messages" ADD COLUMN IF NOT EXISTS "mediaId" TEXT;
  ALTER TABLE public."wa_messages" ADD COLUMN IF NOT EXISTS "mediaMime" TEXT;
  ALTER TABLE public."wa_messages" ADD COLUMN IF NOT EXISTS "mediaFilename" TEXT;
  CREATE TABLE IF NOT EXISTS public."wa_media" (
    "messageId" TEXT NOT NULL,
    "mime" TEXT NOT NULL DEFAULT '',
    "size" INTEGER NOT NULL DEFAULT 0,
    "data" BYTEA,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_media_pkey" PRIMARY KEY ("messageId")
  );
  ALTER TABLE public."wa_media" ENABLE ROW LEVEL SECURITY;
  -- 013: AZZUR fiche created from a WhatsApp conversation.
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurSentAt" TIMESTAMP(3);
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurOutcome" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurFicheId" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "azzurDetail" TEXT;
  -- 015: Meta ad of a client (click to WhatsApp), lead qualification, Conversions API journal.
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adSourceId" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adSourceUrl" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adHeadline" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "ctwaClid" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adReferralAt" TIMESTAMP(3);
  -- 016: client whose first message was a Meta ad's prefilled message.
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "adPrefillAt" TIMESTAMP(3);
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
  -- 017: message deleted from the CRM (admins and responsables only, checked here too).
  ALTER TABLE public."wa_messages" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
  ALTER TABLE public."wa_messages" ADD COLUMN IF NOT EXISTS "deletedById" TEXT;
  CREATE OR REPLACE FUNCTION public.wa_messages_check_delete() RETURNS trigger
  LANGUAGE plpgsql AS $fn$
  BEGIN
    IF OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS NULL THEN
      RAISE EXCEPTION 'wa_messages: un message supprimé ne peut pas être restauré';
    END IF;
    IF NEW."deletedAt" IS NOT NULL AND OLD."deletedAt" IS NULL THEN
      IF NEW."deletedById" IS NULL OR NOT EXISTS (
        SELECT 1 FROM public."users" u
        WHERE u."id" = NEW."deletedById" AND u."isActive" AND u."role" IN ('ADMINISTRATEUR', 'SUPERVISEUR')
      ) THEN
        RAISE EXCEPTION 'wa_messages: suppression réservée aux administrateurs et responsables';
      END IF;
    END IF;
    RETURN NEW;
  END
  $fn$;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'wa_messages_check_delete') THEN
    CREATE TRIGGER wa_messages_check_delete
      BEFORE UPDATE OF "deletedAt", "deletedById" ON public."wa_messages"
      FOR EACH ROW EXECUTE FUNCTION public.wa_messages_check_delete();
  END IF;
  -- 018: automatic welcome of a new client (state per conversation, callback slot).
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "welcomeState" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "welcomeAt" TIMESTAMP(3);
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "welcomeDetail" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "callbackSlot" TEXT;
  ALTER TABLE public."wa_conversations" ADD COLUMN IF NOT EXISTS "callbackSlotAt" TIMESTAMP(3);
  ALTER TABLE public."wa_messages" ADD COLUMN IF NOT EXISTS "autoStep" TEXT;
  -- 019: automatic message after a call is qualified (one row per call).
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
END
$whatsapp$`;

export const WHATSAPP_TABLES_HINT =
  "Les tables WhatsApp n'ont pas pu être créées dans la base (droits insuffisants ?) : " +
  "exécutez prisma/sql/011-whatsapp.sql puis 012-whatsapp-dispatch.sql, 013-whatsapp-azzur.sql, 015-whatsapp-leads.sql, 016-whatsapp-ad-prefill.sql, 017-whatsapp-message-delete.sql, 018-whatsapp-welcome.sql et 019-whatsapp-after-call.sql dans le SQL editor.";

let ready: Promise<void> | null = null;

/** Runs the CREATE once per process; a failure is retried on the next call. */
export function ensureWhatsAppTables(): Promise<void> {
  if (!ready) {
    ready = prisma.$executeRawUnsafe(WHATSAPP_SQL).then(
      () => undefined,
      (error) => {
        ready = null;
        console.error("[whatsapp] table creation failed:", error);
        throw error;
      }
    );
  }
  return ready;
}

/** True when Prisma says a WhatsApp table does not exist (yet). */
export function isMissingTable(error: unknown): boolean {
  // P2021: table missing; P2022: column missing (a database created before 012).
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022");
}

/**
 * Runs `fn`; if a WhatsApp table is missing, creates the tables and tries once more.
 * The common path costs nothing: no DDL runs while the tables exist.
 */
export async function withWhatsAppTables<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    await ensureWhatsAppTables();
    return fn();
  }
}
