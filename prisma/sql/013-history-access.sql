-- prisma/sql/013-history-access.sql
--
-- Historique des appels pour les responsables : deux NOUVELLES tables.
-- Aucune table existante n'est modifiée. L'application les crée aussi d'elle-même
-- à la première utilisation (src/lib/historyAccess.ts, même texte) : ce fichier
-- sert seulement si on préfère les créer à la main dans l'éditeur SQL Supabase.
--
--   history_access      qui peut lire tout l'historique, et sur quel périmètre
--                       (ALL = ALM + CPA, ALM, CPA). Pas de ligne = pas d'accès.
--   history_access_log  journal : consultations, exports, attributions, retraits.

CREATE TABLE IF NOT EXISTS public.history_access (
  "userId"      TEXT NOT NULL,
  "scope"       TEXT NOT NULL DEFAULT 'ALL',
  "grantedById" TEXT,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "history_access_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE IF NOT EXISTS public.history_access_log (
  "id"        TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "action"    TEXT NOT NULL,
  "actorId"   TEXT,
  "actorName" TEXT NOT NULL DEFAULT '',
  "actorRole" TEXT NOT NULL DEFAULT '',
  "scope"     TEXT NOT NULL DEFAULT '',
  "details"   JSONB,
  "rowCount"  INTEGER,
  CONSTRAINT "history_access_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "history_access_log_createdAt_idx" ON public.history_access_log ("createdAt");
CREATE INDEX IF NOT EXISTS "history_access_log_actorId_createdAt_idx" ON public.history_access_log ("actorId", "createdAt");

-- Droits et traces du personnel : pas lisibles par l'API REST Supabase avec la clé anon.
ALTER TABLE public.history_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.history_access_log ENABLE ROW LEVEL SECURITY;
