-- 018-team-code.sql
-- Code d'équipe du jour (src/lib/teamCode.ts): lockout after 5 wrong codes.
-- Created automatically on first use; same text as TEAM_CODE_SQL. The codes
-- themselves are not stored (derived from a server secret + responsable + day).
-- Journal: two_factor_log (actions TEAM_CODE_FAIL / TEAM_CODE_LOCKED / TEAM_CODE_UNLOCK).
DO $team_code$
BEGIN
  CREATE TABLE IF NOT EXISTS public.team_code_guard (
    "userId"      TEXT NOT NULL,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "team_code_guard_pkey" PRIMARY KEY ("userId")
  );
  ALTER TABLE public.team_code_guard ENABLE ROW LEVEL SECURITY;
END
$team_code$;

-- Emergency: lift a conseiller's lock by hand
--   UPDATE public.team_code_guard SET "failedCount" = 0, "lockedUntil" = NULL WHERE "userId" = '<id>';
-- Emergency: turn the whole rule off -> set TEAM_CODE_DISABLED=1 in Vercel and redeploy.
-- Morocco clock offset (default 0 = GMT): TEAM_CODE_UTC_OFFSET_MINUTES.
