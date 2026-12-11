-- 017: deleting a WhatsApp message from the CRM (administrators and responsables only).
--
-- Soft delete: the row stays (who deleted it and when), but the app never shows it
-- again, and its file (wa_media) is removed. Only the copy in AssurPilot is deleted:
-- Meta's Cloud API cannot remove a message already delivered to the client's phone.
--
-- The database checks the role itself: a row can only be marked deleted by an active
-- ADMINISTRATEUR or SUPERVISEUR (deletedById), and a deleted message cannot be restored.
-- The app adds all this itself on first use (src/lib/whatsapp/tables.ts).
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

DROP TRIGGER IF EXISTS wa_messages_check_delete ON public."wa_messages";
CREATE TRIGGER wa_messages_check_delete
  BEFORE UPDATE OF "deletedAt", "deletedById" ON public."wa_messages"
  FOR EACH ROW EXECUTE FUNCTION public.wa_messages_check_delete();
