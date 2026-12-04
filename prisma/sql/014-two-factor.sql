-- prisma/sql/014-two-factor.sql
--
-- Double authentification (TOTP, code à 6 chiffres) des responsables : deux
-- NOUVELLES tables. Aucune table existante n'est modifiée. L'application les crée
-- aussi d'elle-même à la première utilisation (src/lib/twoFactor.ts, même texte) :
-- ce fichier sert seulement si on préfère les créer à la main dans l'éditeur SQL
-- Supabase.
--
--   user_two_factor  la 2FA d'un compte (secret chiffré). Pas de ligne = pas de 2FA.
--   two_factor_log   journal : activations, réinitialisations, échecs, blocages.
--
-- Secours (administrateur qui a perdu son téléphone) : supprimer sa ligne,
--   DELETE FROM public.user_two_factor WHERE "userId" = (SELECT id FROM public.users WHERE email = '...');
-- puis se reconnecter avec le seul mot de passe et refaire l'activation.

CREATE TABLE IF NOT EXISTS public.user_two_factor (
  "userId"       TEXT NOT NULL,
  "secretEnc"    TEXT NOT NULL,
  "enabled"      BOOLEAN NOT NULL DEFAULT false,
  "confirmedAt"  TIMESTAMP(3),
  "secretSetAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedStep" INTEGER,
  "failedCount"  INTEGER NOT NULL DEFAULT 0,
  "lockedUntil"  TIMESTAMP(3),
  "updatedById"  TEXT,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_two_factor_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE IF NOT EXISTS public.two_factor_log (
  "id"        TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "action"    TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "userName"  TEXT NOT NULL DEFAULT '',
  "actorId"   TEXT,
  "actorName" TEXT NOT NULL DEFAULT '',
  "ip"        TEXT NOT NULL DEFAULT '',
  CONSTRAINT "two_factor_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "two_factor_log_createdAt_idx" ON public.two_factor_log ("createdAt");
CREATE INDEX IF NOT EXISTS "two_factor_log_userId_createdAt_idx" ON public.two_factor_log ("userId", "createdAt");

-- Secrets et traces de sécurité : pas lisibles par l'API REST Supabase avec la clé anon.
ALTER TABLE public.user_two_factor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.two_factor_log ENABLE ROW LEVEL SECURITY;
