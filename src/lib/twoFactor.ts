// src/lib/twoFactor.ts
//
// Two-factor authentication (TOTP, 6-digit authenticator code) for the
// "responsables", managed by an administrator account by account.
//
// The rules, all enforced on the server:
//   - Only an administrator turns 2FA on for an account, sees its QR code, resets
//     it, unlocks it or removes it. Each action is journaled (two_factor_log).
//   - Once on, the code is required at EVERY sign-in, after the password
//     (src/lib/auth.ts). A code is accepted once only (no replay), with ±30 s of
//     clock drift. 5 wrong codes in a row lock the 2FA for 15 minutes.
//   - Sessions already open are closed when 2FA is turned on, or reset, for that
//     account (checked in the JWT callback, cached 60 s per server instance).
//   - The QR code can be shown again until the first code is accepted; after
//     that only a reset (new secret) gives a new one.
//   - An administrator's own 2FA only takes effect once they have typed a first
//     code from their app, so they can never lock themselves out by mistake.
//
// Both tables are new. If they are missing they are created on the spot
// (CREATE TABLE IF NOT EXISTS, nothing else touched), like the other journals.
import { Prisma } from "@prisma/client";
import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { badRequest, conflict, notFound, type SessionUser } from "@/lib/api";
import { formatSecret, generateSecret, openSecret, otpauthUri, sealSecret, verifyTotp } from "@/lib/totp";

export const MAX_FAILED_CODES = 5;
export const LOCK_MINUTES = 15;

/** Same text as prisma/sql/014-two-factor.sql — keep the two in step. One statement (DO block). */
export const TWO_FACTOR_SQL = `DO $two_factor$
BEGIN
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
  ALTER TABLE public.user_two_factor ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.two_factor_log ENABLE ROW LEVEL SECURITY;
END
$two_factor$`;

function isMissingTable(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && ["P2021", "P2022"].includes(error.code);
}

/** Runs `fn`; when a table is missing, creates both once and runs `fn` again. */
async function withTables<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    await prisma.$executeRawUnsafe(TWO_FACTOR_SQL);
    return fn();
  }
}

// ---------------------------------------------------------------------------
// Journal

export type TwoFactorAction =
  | "ENABLE" | "RESET" | "DISABLE" | "UNLOCK" | "CONFIRM" | "LOGIN_FAIL" | "LOCKED"
  | "TEAM_CODE_FAIL" | "TEAM_CODE_LOCKED" | "TEAM_CODE_UNLOCK"
  | "LOGIN_APPROVED" | "LOGIN_REJECTED";

async function fullName(userId: string | null | undefined): Promise<string> {
  if (!userId) return "";
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { prenom: true, nom: true } });
  return u ? `${u.prenom} ${u.nom}`.trim() : "";
}

/** Appends one journal line. Never throws: a journal failure must not block a sign-in. */
export async function logTwoFactor(action: TwoFactorAction, userId: string, actorId: string | null, ip = ""): Promise<void> {
  try {
    const [userName, actorName] = await Promise.all([fullName(userId), fullName(actorId)]);
    await withTables(() =>
      prisma.twoFactorLog.create({ data: { action, userId, userName, actorId, actorName, ip: ip.slice(0, 100) } })
    );
  } catch (error) {
    console.error("[2fa] journal failed:", error);
  }
}

// ---------------------------------------------------------------------------
// Sign-in

/**
 * Thrown from `authorize` so the login page can tell which step is missing.
 * NextAuth hands the message back to `signIn()` as `error`.
 */
export class TwoFactorError extends Error {
  constructor(code: "TOTP_REQUIRED" | "TOTP_INVALID" | "TOTP_LOCKED") {
    super(code);
    this.name = "TwoFactorError";
  }
}

/**
 * Second step of a sign-in, called once the password is known to be right.
 * Returns "none" when the account has no active 2FA, "ok" when the code is
 * accepted; throws a TwoFactorError otherwise.
 */
export async function checkSignInCode(userId: string, code: string | undefined, ip: string): Promise<"none" | "ok"> {
  const row = await withTables(() => prisma.userTwoFactor.findUnique({ where: { userId } }));
  if (!row || !row.enabled) return "none";

  const now = new Date();
  if (row.lockedUntil && row.lockedUntil > now) throw new TwoFactorError("TOTP_LOCKED");
  if (!code || !code.trim()) throw new TwoFactorError("TOTP_REQUIRED");

  let secret: string;
  try {
    secret = openSecret(row.secretEnc);
  } catch (error) {
    // Encryption key changed: the account needs a reset by an administrator.
    console.error(`[2fa] secret of ${userId} cannot be decrypted — reset required`, error);
    throw new TwoFactorError("TOTP_INVALID");
  }

  const step = verifyTotp(secret, code, row.lastUsedStep);
  if (step === null) {
    const updated = await prisma.userTwoFactor.update({
      where: { userId },
      data: { failedCount: { increment: 1 } },
      select: { failedCount: true },
    });
    await logTwoFactor("LOGIN_FAIL", userId, userId, ip);
    if (updated.failedCount >= MAX_FAILED_CODES) {
      await prisma.userTwoFactor.update({
        where: { userId },
        data: { failedCount: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) },
      });
      await logTwoFactor("LOCKED", userId, userId, ip);
      throw new TwoFactorError("TOTP_LOCKED");
    }
    throw new TwoFactorError("TOTP_INVALID");
  }

  // Conditional update: two sign-ins racing with the same code, only one wins.
  const claimed = await prisma.userTwoFactor.updateMany({
    where: { userId, OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }] },
    data: { lastUsedStep: step, failedCount: 0, lockedUntil: null, confirmedAt: row.confirmedAt ?? now },
  });
  if (claimed.count === 0) throw new TwoFactorError("TOTP_INVALID");
  if (!row.confirmedAt) await logTwoFactor("CONFIRM", userId, userId, ip);
  return "ok";
}

// ---------------------------------------------------------------------------
// Open sessions

type SessionState = { enabled: boolean; secretSetAt: number } | null;
const stateCache = new Map<string, { at: number; state: SessionState }>();
const CACHE_MS = 60_000;

async function sessionState(userId: string): Promise<SessionState> {
  const hit = stateCache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.state;
  const row = await withTables(() =>
    prisma.userTwoFactor.findUnique({ where: { userId }, select: { enabled: true, secretSetAt: true } })
  );
  const state = row ? { enabled: row.enabled, secretSetAt: row.secretSetAt.getTime() } : null;
  stateCache.set(userId, { at: Date.now(), state });
  return state;
}

function forget(userId: string) {
  stateCache.delete(userId);
}

/**
 * Whether a session token may stay open. False when the account's 2FA is on
 * but the session did not pass it, or when the secret was reset after the
 * sign-in. A database hiccup keeps the session (the sign-in itself is strict).
 */
export async function sessionPassesTwoFactor(token: { userId?: string; tfa?: string; authAt?: number }): Promise<boolean> {
  if (!token.userId) return true;
  try {
    const state = await sessionState(token.userId);
    if (!state || !state.enabled) return true;
    if (token.tfa !== "ok") return false;
    return typeof token.authAt === "number" && token.authAt >= state.secretSetAt;
  } catch (error) {
    console.error("[2fa] session check failed:", error);
    return true;
  }
}

// ---------------------------------------------------------------------------
// Administration

export type TwoFactorStatus = "OFF" | "PENDING_SELF" | "ACTIVE_NOT_SCANNED" | "ACTIVE";

export type TwoFactorRow = {
  userId: string;
  nom: string;
  prenom: string;
  email: string;
  role: string;
  isActive: boolean;
  teamName: string | null;
  hasHistoryAccess: boolean;
  status: TwoFactorStatus;
  confirmedAt: string | null;
  lockedUntil: string | null;
  updatedAt: string | null;
};

function statusOf(row: { enabled: boolean; confirmedAt: Date | null } | undefined): TwoFactorStatus {
  if (!row) return "OFF";
  if (!row.enabled) return "PENDING_SELF";
  return row.confirmedAt ? "ACTIVE" : "ACTIVE_NOT_SCANNED";
}

/**
 * The accounts the admin page lists: administrators, coaches, every account with
 * history access, and every account that already has a 2FA row.
 */
export async function listTwoFactor(): Promise<TwoFactorRow[]> {
  const [rows, grants] = await Promise.all([
    withTables(() => prisma.userTwoFactor.findMany()),
    prisma.historyAccess.findMany({ select: { userId: true } }).catch(() => [] as { userId: string }[]),
  ]);
  const byUser = new Map(rows.map((r) => [r.userId, r]));
  const granted = new Set(grants.map((g) => g.userId));
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { role: { in: ["ADMINISTRATEUR", "SUPERVISEUR"] } },
        { id: { in: Array.from(new Set([...Array.from(granted), ...Array.from(byUser.keys())])) } },
      ],
    },
    select: { id: true, nom: true, prenom: true, email: true, role: true, isActive: true, team: { select: { nom: true } } },
    orderBy: [{ role: "asc" }, { nom: "asc" }, { prenom: "asc" }],
  });
  const now = new Date();
  return users.map((u) => {
    const r = byUser.get(u.id);
    return {
      userId: u.id,
      nom: u.nom,
      prenom: u.prenom,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      teamName: u.team?.nom ?? null,
      hasHistoryAccess: u.role === "ADMINISTRATEUR" || (u.role === "CONSEILLER" && granted.has(u.id)),
      status: statusOf(r),
      confirmedAt: r?.confirmedAt?.toISOString() ?? null,
      lockedUntil: r?.lockedUntil && r.lockedUntil > now ? r.lockedUntil.toISOString() : null,
      updatedAt: r?.updatedAt.toISOString() ?? null,
    };
  });
}

export type Enrollment = { qrDataUrl: string; secret: string; otpauthUri: string; status: TwoFactorStatus };

async function enrollmentFor(email: string, secret: string, status: TwoFactorStatus): Promise<Enrollment> {
  const uri = otpauthUri(secret, email);
  const qrDataUrl = await QRCode.toDataURL(uri, { margin: 1, width: 240, errorCorrectionLevel: "M" });
  return { qrDataUrl, secret: formatSecret(secret), otpauthUri: uri, status };
}

async function targetUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, isActive: true } });
  if (!user) throw notFound("Utilisateur introuvable");
  return user;
}

/**
 * Turns 2FA on (or issues a new secret, `reset`) for one account and returns the
 * QR code to scan. On someone else's account the code is required at once; on
 * the administrator's own account only after `confirmOwnTwoFactor`.
 */
export async function enrollTwoFactor(admin: SessionUser, userId: string, reset: boolean): Promise<Enrollment> {
  const user = await targetUser(userId);
  const existing = await withTables(() => prisma.userTwoFactor.findUnique({ where: { userId } }));
  if (existing && !reset) throw conflict("La double authentification est déjà active : utilisez « Réinitialiser »");
  if (!existing && reset) throw notFound("Aucune double authentification à réinitialiser");

  const self = userId === admin.userId;
  const secret = generateSecret();
  const now = new Date();
  const data = {
    secretEnc: sealSecret(secret),
    enabled: !self,
    confirmedAt: null,
    secretSetAt: now,
    lastUsedStep: null,
    failedCount: 0,
    lockedUntil: null,
    updatedById: admin.userId,
    updatedAt: now,
  };
  await withTables(() =>
    prisma.userTwoFactor.upsert({ where: { userId }, create: { userId, ...data }, update: data })
  );
  forget(userId);
  await logTwoFactor(reset ? "RESET" : "ENABLE", userId, admin.userId);
  return enrollmentFor(user.email, secret, self ? "PENDING_SELF" : "ACTIVE_NOT_SCANNED");
}

/** The QR code again, as long as no code has been accepted yet. */
export async function pendingEnrollment(userId: string): Promise<Enrollment> {
  const user = await targetUser(userId);
  const row = await withTables(() => prisma.userTwoFactor.findUnique({ where: { userId } }));
  if (!row) throw notFound("Aucune double authentification pour ce compte");
  if (row.confirmedAt) {
    throw conflict("Le code a déjà été scanné et utilisé : pour un nouveau QR code, réinitialisez la double authentification");
  }
  return enrollmentFor(user.email, openSecret(row.secretEnc), statusOf(row));
}

/** The administrator's own set-up: the first code from the app turns it on. */
export async function confirmOwnTwoFactor(admin: SessionUser, code: string): Promise<void> {
  const row = await withTables(() => prisma.userTwoFactor.findUnique({ where: { userId: admin.userId } }));
  if (!row || row.enabled) throw badRequest("Aucune activation en attente pour votre compte");
  const step = verifyTotp(openSecret(row.secretEnc), code, row.lastUsedStep);
  if (step === null) throw badRequest("Code incorrect. Vérifiez l'heure du téléphone et réessayez.");
  await prisma.userTwoFactor.update({
    where: { userId: admin.userId },
    data: { enabled: true, confirmedAt: new Date(), lastUsedStep: step, updatedById: admin.userId, updatedAt: new Date() },
  });
  forget(admin.userId);
  await logTwoFactor("CONFIRM", admin.userId, admin.userId);
}

/** Removes the 2FA of one account: the password alone is enough again. */
export async function disableTwoFactor(admin: SessionUser, userId: string): Promise<void> {
  await targetUser(userId);
  const removed = await withTables(() => prisma.userTwoFactor.deleteMany({ where: { userId } }));
  if (removed.count === 0) throw notFound("Aucune double authentification pour ce compte");
  forget(userId);
  await logTwoFactor("DISABLE", userId, admin.userId);
}

/** Lifts a lockout after too many wrong codes. */
export async function unlockTwoFactor(admin: SessionUser, userId: string): Promise<void> {
  await targetUser(userId);
  const updated = await withTables(() =>
    prisma.userTwoFactor.updateMany({ where: { userId }, data: { failedCount: 0, lockedUntil: null } })
  );
  if (updated.count === 0) throw notFound("Aucune double authentification pour ce compte");
  await logTwoFactor("UNLOCK", userId, admin.userId);
}

export type TwoFactorLogRow = {
  id: string;
  createdAt: string;
  action: string;
  userName: string;
  actorName: string;
  ip: string;
};

export async function loadTwoFactorLog(limit = 100): Promise<TwoFactorLogRow[]> {
  const rows = await withTables(() =>
    prisma.twoFactorLog.findMany({ orderBy: { createdAt: "desc" }, take: Math.min(Math.max(limit, 1), 500) })
  );
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    action: r.action,
    userName: r.userName,
    actorName: r.actorName,
    ip: r.ip,
  }));
}
