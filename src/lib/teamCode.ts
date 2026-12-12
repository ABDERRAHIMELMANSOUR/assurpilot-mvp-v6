// src/lib/teamCode.ts
//
// Code d'équipe du jour: the second factor of the conseillers.
//
// Each responsable (role SUPERVISEUR) has a 6-digit code that changes every day.
// It is shown on their dashboard (the administrator sees every team's code). A
// conseiller signs in with email + password, then the code of HIS responsable's
// team (users.superviseurId), and only between 08:00 and 18:00, Paris time.
//
// The rules, all enforced on the server (src/lib/auth.ts):
//   - Time zone: Europe/Paris, always, whatever the server's or the browser's
//     clock zone is (Vercel runs in UTC). Summer/winter time is handled by Intl.
//   - Outside 08:00–18:00 a conseiller cannot sign in at all, even with a code.
//   - The code is derived from a server secret, the responsable's id and the
//     Paris date (HMAC-SHA256): nothing to store, a new code each day, and the
//     code of one team never opens another team's accounts.
//   - 5 wrong codes in a row lock the account's code step for 15 minutes;
//     each failure and lock is journaled in two_factor_log.
//   - A conseiller's session ends at 18:00 Paris time (the JWT carries the end
//     of the window; checked on every request).
//   - A conseiller without an active responsable cannot sign in (an administrator
//     must attach them to a team first).
//   - Emergency switch: TEAM_CODE_DISABLED=1 in the environment turns the whole
//     rule off (conseillers sign in with the password alone, as before).
//
// The secret is TEAM_CODE_SECRET, else NEXTAUTH_SECRET. Changing it changes
// every code at once (useful if a code leaked).
import { createHmac, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { logTwoFactor } from "@/lib/twoFactor";

export const TEAM_CODE_TIMEZONE = "Europe/Paris";
export const OPEN_HOUR = 8;
export const CLOSE_HOUR = 18;
export const MAX_FAILED_TEAM_CODES = 5;
export const TEAM_CODE_LOCK_MINUTES = 15;

export function teamCodeEnabled(): boolean {
  const v = (process.env.TEAM_CODE_DISABLED ?? "").trim().toLowerCase();
  return !(v === "1" || v === "true" || v === "yes" || v === "oui");
}

// ---------------------------------------------------------------------------
// Paris clock

type ParisParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const parisFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TEAM_CODE_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function parisParts(at: Date): ParisParts {
  const get = (type: string) => Number(parisFormat.formatToParts(at).find((p) => p.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

/** "2026-12-12": the Paris calendar day of `at`. */
export function parisDay(at: Date): string {
  const p = parisParts(at);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** The UTC instant of `hour`:00 Paris time on the Paris day of `at`. */
export function parisTimeOn(at: Date, hour: number): Date {
  const p = parisParts(at);
  // Offset of Paris from UTC at `at` (+1 h in winter, +2 h in summer). Clock
  // changes happen at 02:00/03:00, never between 08:00 and 18:00.
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offset = wallAsUtc - Math.floor(at.getTime() / 1000) * 1000;
  return new Date(Date.UTC(p.year, p.month - 1, p.day, hour, 0, 0) - offset);
}

export type TeamCodeWindow = {
  timeZone: string;
  day: string;
  open: boolean;
  opensAt: string;
  closesAt: string;
};

/** Whether conseillers may sign in at `at`, with today's opening and closing instants. */
export function teamCodeWindow(at = new Date()): TeamCodeWindow {
  const opensAt = parisTimeOn(at, OPEN_HOUR);
  const closesAt = parisTimeOn(at, CLOSE_HOUR);
  const t = at.getTime();
  return {
    timeZone: TEAM_CODE_TIMEZONE,
    day: parisDay(at),
    open: t >= opensAt.getTime() && t < closesAt.getTime(),
    opensAt: opensAt.toISOString(),
    closesAt: closesAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// The code

function codeKey(): string {
  return `assurpilot-team-code:v1:${process.env.TEAM_CODE_SECRET || process.env.NEXTAUTH_SECRET || ""}`;
}

/** The 6-digit code of the team of responsable `superviseurId` for Paris day `day`. */
export function teamCodeFor(superviseurId: string, day: string): string {
  const mac = createHmac("sha256", codeKey()).update(`${superviseurId}|${day}`).digest();
  // Dynamic truncation, as in HOTP (RFC 4226).
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

function sameCode(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ---------------------------------------------------------------------------
// Lockout after wrong codes (own table, created on first use)

export const TEAM_CODE_SQL = `DO $team_code$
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
$team_code$`;

let tableReady = false;
async function ensureTable(): Promise<void> {
  if (tableReady) return;
  await prisma.$executeRawUnsafe(TEAM_CODE_SQL);
  tableReady = true;
}

async function lockedUntil(userId: string): Promise<Date | null> {
  await ensureTable();
  const rows = await prisma.$queryRaw<{ lockedUntil: Date | null }[]>`
    SELECT "lockedUntil" FROM public.team_code_guard WHERE "userId" = ${userId}`;
  const until = rows[0]?.lockedUntil ?? null;
  return until && until > new Date() ? until : null;
}

/** Counts one wrong code; returns true when the account is now locked. */
async function recordFailure(userId: string): Promise<boolean> {
  await ensureTable();
  const rows = await prisma.$queryRaw<{ failedCount: number }[]>`
    INSERT INTO public.team_code_guard ("userId", "failedCount", "updatedAt")
    VALUES (${userId}, 1, CURRENT_TIMESTAMP)
    ON CONFLICT ("userId") DO UPDATE SET
      "failedCount" = CASE WHEN team_code_guard."lockedUntil" IS NOT NULL AND team_code_guard."lockedUntil" <= CURRENT_TIMESTAMP
                           THEN 1 ELSE team_code_guard."failedCount" + 1 END,
      "lockedUntil" = CASE WHEN team_code_guard."lockedUntil" IS NOT NULL AND team_code_guard."lockedUntil" <= CURRENT_TIMESTAMP
                           THEN NULL ELSE team_code_guard."lockedUntil" END,
      "updatedAt"   = CURRENT_TIMESTAMP
    RETURNING "failedCount"`;
  if ((rows[0]?.failedCount ?? 0) < MAX_FAILED_TEAM_CODES) return false;
  const until = new Date(Date.now() + TEAM_CODE_LOCK_MINUTES * 60_000);
  await prisma.$executeRaw`
    UPDATE public.team_code_guard SET "failedCount" = 0, "lockedUntil" = ${until}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId}`;
  return true;
}

async function clearFailures(userId: string): Promise<void> {
  await ensureTable();
  await prisma.$executeRaw`
    UPDATE public.team_code_guard SET "failedCount" = 0, "lockedUntil" = NULL, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId} AND ("failedCount" <> 0 OR "lockedUntil" IS NOT NULL)`;
}

/** Administrator: lift a conseiller's lockout. Returns false when there was none. */
export async function unlockTeamCode(userId: string, actorId: string): Promise<boolean> {
  await ensureTable();
  const n = await prisma.$executeRaw`
    UPDATE public.team_code_guard SET "failedCount" = 0, "lockedUntil" = NULL, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId} AND ("failedCount" <> 0 OR "lockedUntil" IS NOT NULL)`;
  if (n > 0) await logTwoFactor("TEAM_CODE_UNLOCK", userId, actorId);
  return n > 0;
}

// ---------------------------------------------------------------------------
// Sign-in

export type TeamCodeErrorCode =
  | "TEAM_CODE_REQUIRED"
  | "TEAM_CODE_INVALID"
  | "TEAM_CODE_LOCKED"
  | "TEAM_CODE_CLOSED"
  | "TEAM_CODE_NO_TEAM";

/** Thrown from `authorize`; NextAuth hands the message back to `signIn()` as `error`. */
export class TeamCodeError extends Error {
  constructor(code: TeamCodeErrorCode) {
    super(code);
    this.name = "TeamCodeError";
  }
}

/**
 * The code step of a conseiller's sign-in, called once the password is known to
 * be right. Returns the instant the session must end (18:00 Paris today), or
 * null when the rule does not apply (other roles, or the emergency switch).
 */
export async function checkTeamCode(
  user: { id: string; role: string; superviseurId: string | null },
  code: string | undefined,
  ip: string,
  now = new Date()
): Promise<Date | null> {
  if (user.role !== "CONSEILLER" || !teamCodeEnabled()) return null;

  const window = teamCodeWindow(now);
  if (!window.open) throw new TeamCodeError("TEAM_CODE_CLOSED");

  if (!user.superviseurId) throw new TeamCodeError("TEAM_CODE_NO_TEAM");
  const coach = await prisma.user.findUnique({
    where: { id: user.superviseurId },
    select: { role: true, isActive: true },
  });
  if (!coach || !coach.isActive || coach.role !== "SUPERVISEUR") throw new TeamCodeError("TEAM_CODE_NO_TEAM");

  if (await lockedUntil(user.id)) throw new TeamCodeError("TEAM_CODE_LOCKED");

  const given = (code ?? "").replace(/\s/g, "");
  if (!given) throw new TeamCodeError("TEAM_CODE_REQUIRED");

  if (!/^\d{6}$/.test(given) || !sameCode(given, teamCodeFor(user.superviseurId, window.day))) {
    const locked = await recordFailure(user.id);
    await logTwoFactor(locked ? "TEAM_CODE_LOCKED" : "TEAM_CODE_FAIL", user.id, user.id, ip);
    throw new TeamCodeError(locked ? "TEAM_CODE_LOCKED" : "TEAM_CODE_INVALID");
  }

  await clearFailures(user.id);
  return new Date(window.closesAt);
}

/**
 * Whether a session token may stay open: a conseiller's session ends at the end
 * of the day's window. Sessions opened before this rule existed carry no end and
 * are closed too, so every conseiller goes through the code once.
 */
export function sessionWithinTeamWindow(token: { role?: string; workUntil?: number }, now = Date.now()): boolean {
  if (token.role !== "CONSEILLER" || !teamCodeEnabled()) return true;
  return typeof token.workUntil === "number" && now < token.workUntil;
}

// ---------------------------------------------------------------------------
// Dashboards

export type TeamCodeRow = {
  superviseurId: string;
  name: string;
  teamName: string | null;
  members: number;
  code: string;
};

export type TeamCodesView = {
  enabled: boolean;
  window: TeamCodeWindow;
  teams: TeamCodeRow[];
};

/** Today's codes: one responsable's (`onlyFor`), or every active responsable's. */
export async function loadTeamCodes(onlyFor: string | null, now = new Date()): Promise<TeamCodesView> {
  const window = teamCodeWindow(now);
  const coaches = await prisma.user.findMany({
    where: { role: "SUPERVISEUR", isActive: true, ...(onlyFor ? { id: onlyFor } : {}) },
    select: {
      id: true,
      prenom: true,
      nom: true,
      team: { select: { nom: true } },
      _count: { select: { conseillers: { where: { isActive: true, role: "CONSEILLER" } } } },
    },
    orderBy: [{ prenom: "asc" }, { nom: "asc" }],
  });
  return {
    enabled: teamCodeEnabled(),
    window,
    teams: coaches.map((c) => ({
      superviseurId: c.id,
      name: `${c.prenom} ${c.nom}`.trim(),
      teamName: c.team?.nom ?? null,
      members: c._count.conseillers,
      code: teamCodeFor(c.id, window.day),
    })),
  };
}
