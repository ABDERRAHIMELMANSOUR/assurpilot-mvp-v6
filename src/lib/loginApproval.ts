// src/lib/loginApproval.ts
//
// Validation manuelle des connexions des conseillers.
//
// Replaces the "code d'équipe du jour" (src/lib/teamCode.ts) as the second step
// of a conseiller's sign-in:
//   1. The conseiller types email + password. When both are right, the server
//      opens a request (status PENDING) and answers APPROVAL_PENDING with a
//      token only that browser knows. No session is opened yet.
//   2. The login page shows a waiting screen and asks for the request's status
//      every few seconds (POST /api/login-approval).
//   3. The conseiller's responsable (users.superviseurId) or any administrator
//      sees the request on the dashboard and clicks Accepter or Refuser
//      (/api/login-approvals).
//   4. Once accepted, the login page signs in again with the token: the server
//      checks the password again, marks the request USED (once only) and opens
//      the session.
//
// Rules, all enforced on the server:
//   - A request expires after LOGIN_APPROVAL_TTL_MINUTES (default 10) without a
//     decision. An accepted request must be used within USE_WINDOW_MINUTES.
//   - One open request per conseiller: a new request cancels the previous one.
//   - The conseiller can cancel their own request from the waiting screen.
//   - The working hours of the team code still apply (Mon–Sat 09:00–18:00
//     Morocco time, closed on French public holidays, session ends at 18:00):
//     no request can be opened outside them.
//   - A responsable only sees and decides the requests of their own conseillers;
//     an administrator sees and decides all of them. A conseiller without an
//     active responsable can still ask: only administrators then see it.
//   - Every decision is journaled in two_factor_log (LOGIN_APPROVED / LOGIN_REJECTED).
//
// Switches (environment):
//   - TEAM_CODE_DISABLED=1      no second step at all for conseillers (emergency).
//   - LOGIN_APPROVAL_DISABLED=1 back to the team code of the day.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { logTwoFactor } from "@/lib/twoFactor";
import { teamCodeEnabled, teamCodeWindow } from "@/lib/teamCode";

export const USE_WINDOW_MINUTES = 3;

function envOn(name: string): boolean {
  const v = (process.env[name] ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "oui";
}

/** How conseillers pass the second step of their sign-in. */
export type ConseillerLoginMode = "approval" | "team_code" | "off";

export function conseillerLoginMode(): ConseillerLoginMode {
  if (!teamCodeEnabled()) return "off";
  return envOn("LOGIN_APPROVAL_DISABLED") ? "team_code" : "approval";
}

export function approvalTtlMinutes(): number {
  const raw = Number((process.env.LOGIN_APPROVAL_TTL_MINUTES ?? "").trim() || "10");
  return Number.isFinite(raw) && raw >= 1 && raw <= 120 ? Math.round(raw) : 10;
}

// ---------------------------------------------------------------------------
// Table (own table, created on first use, like team_code_guard)

export const LOGIN_APPROVAL_SQL = `DO $login_approval$
BEGIN
  CREATE TABLE IF NOT EXISTS public.login_approval_request (
    "id"             TEXT NOT NULL,
    "userId"         TEXT NOT NULL,
    "superviseurId"  TEXT,
    "tokenHash"      TEXT NOT NULL,
    "status"         TEXT NOT NULL DEFAULT 'PENDING',
    "ip"             TEXT NOT NULL DEFAULT '',
    "userAgent"      TEXT NOT NULL DEFAULT '',
    "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt"      TIMESTAMP(3) NOT NULL,
    "decidedAt"      TIMESTAMP(3),
    "decidedById"    TEXT,
    "decidedByName"  TEXT NOT NULL DEFAULT '',
    "usedAt"         TIMESTAMP(3),
    CONSTRAINT "login_approval_request_pkey" PRIMARY KEY ("id")
  );
  CREATE INDEX IF NOT EXISTS "login_approval_request_status_idx"
    ON public.login_approval_request ("status", "superviseurId");
  CREATE INDEX IF NOT EXISTS "login_approval_request_user_idx"
    ON public.login_approval_request ("userId", "status");
  ALTER TABLE public.login_approval_request ENABLE ROW LEVEL SECURITY;
END
$login_approval$`;

let tableReady = false;
async function ensureTable(): Promise<void> {
  if (tableReady) return;
  await prisma.$executeRawUnsafe(LOGIN_APPROVAL_SQL);
  tableReady = true;
}

/** PENDING past its deadline becomes EXPIRED (done lazily, on every read). */
async function expireStale(): Promise<void> {
  await prisma.$executeRaw`
    UPDATE public.login_approval_request SET "status" = 'EXPIRED'
    WHERE "status" = 'PENDING' AND "expiresAt" <= CURRENT_TIMESTAMP`;
}

// ---------------------------------------------------------------------------
// Token held by the waiting browser: "<id>.<secret>". Only a hash is stored.

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function splitToken(token: string | undefined): { id: string; secret: string } | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const id = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{20,100}$/.test(secret)) return null;
  return { id, secret };
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

type Row = {
  id: string;
  userId: string;
  superviseurId: string | null;
  tokenHash: string;
  status: string;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
  decidedByName: string;
};

async function rowForToken(token: string | undefined): Promise<Row | null> {
  const parts = splitToken(token);
  if (!parts) return null;
  await ensureTable();
  await expireStale();
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT "id", "userId", "superviseurId", "tokenHash", "status", "createdAt", "expiresAt", "decidedAt", "decidedByName"
    FROM public.login_approval_request WHERE "id" = ${parts.id}`;
  const row = rows[0];
  if (!row || !sameHash(row.tokenHash, hashSecret(parts.secret))) return null;
  return row;
}

// ---------------------------------------------------------------------------
// Sign-in (called from src/lib/auth.ts once the password is known to be right)

export type LoginApprovalErrorCode =
  | "APPROVAL_PENDING"
  | "APPROVAL_REJECTED"
  | "APPROVAL_EXPIRED"
  | "APPROVAL_CLOSED"
  | "APPROVAL_CLOSED_DAY";

/** Thrown from `authorize`; NextAuth hands the message back to `signIn()` as `error`. */
export class LoginApprovalError extends Error {
  constructor(code: LoginApprovalErrorCode, readonly token?: string) {
    super(code);
    this.name = "LoginApprovalError";
  }
}

/** Opens a new request for `user` (cancelling their previous open one). Returns the browser's token. */
async function openRequest(
  user: { id: string; superviseurId: string | null },
  ip: string,
  userAgent: string
): Promise<string> {
  await ensureTable();
  // Only route the request to a responsable who can actually act on it.
  let superviseurId: string | null = null;
  if (user.superviseurId) {
    const coach = await prisma.user.findUnique({
      where: { id: user.superviseurId },
      select: { role: true, isActive: true },
    });
    if (coach?.isActive && coach.role === "SUPERVISEUR") superviseurId = user.superviseurId;
  }
  await prisma.$executeRaw`
    UPDATE public.login_approval_request SET "status" = 'CANCELLED'
    WHERE "userId" = ${user.id} AND "status" IN ('PENDING', 'APPROVED')`;
  const id = randomUUID();
  const secret = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + approvalTtlMinutes() * 60_000);
  await prisma.$executeRaw`
    INSERT INTO public.login_approval_request
      ("id", "userId", "superviseurId", "tokenHash", "status", "ip", "userAgent", "expiresAt")
    VALUES (${id}, ${user.id}, ${superviseurId}, ${hashSecret(secret)}, 'PENDING',
            ${ip.slice(0, 100)}, ${userAgent.slice(0, 300)}, ${expiresAt})`;
  return `${id}.${secret}`;
}

/**
 * The approval step of a conseiller's sign-in. Without a token: opens a request
 * and throws APPROVAL_PENDING (with the token). With the token of an accepted
 * request: consumes it and returns the instant the session must end (18:00
 * Morocco today). Returns null when the rule does not apply (other roles, other mode).
 */
export async function checkLoginApproval(
  user: { id: string; role: string; superviseurId: string | null },
  token: string | undefined,
  ip: string,
  userAgent: string,
  now = new Date()
): Promise<Date | null> {
  if (user.role !== "CONSEILLER" || conseillerLoginMode() !== "approval") return null;

  const window = teamCodeWindow(now);
  if (window.closedDay) throw new LoginApprovalError("APPROVAL_CLOSED_DAY");
  if (!window.open) throw new LoginApprovalError("APPROVAL_CLOSED");

  if (!token) throw new LoginApprovalError("APPROVAL_PENDING", await openRequest(user, ip, userAgent));

  const row = await rowForToken(token);
  if (!row || row.userId !== user.id) throw new LoginApprovalError("APPROVAL_EXPIRED");
  if (row.status === "REJECTED") throw new LoginApprovalError("APPROVAL_REJECTED");
  if (row.status === "PENDING") throw new LoginApprovalError("APPROVAL_PENDING", token);
  if (row.status !== "APPROVED") throw new LoginApprovalError("APPROVAL_EXPIRED");

  // Used once, and soon after the decision.
  const used = await prisma.$executeRaw`
    UPDATE public.login_approval_request SET "status" = 'USED', "usedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${row.id} AND "status" = 'APPROVED'
      AND "decidedAt" > CURRENT_TIMESTAMP - make_interval(mins => ${USE_WINDOW_MINUTES}::int)`;
  if (used !== 1) throw new LoginApprovalError("APPROVAL_EXPIRED");
  return new Date(window.closesAt);
}

// ---------------------------------------------------------------------------
// Waiting screen (public endpoint, authenticated by the token alone)

export type WaitingStatus = "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "CANCELLED";

export type WaitingView = {
  status: WaitingStatus;
  expiresAt: string | null;
  decidedBy: string | null;
  /** Who will see the request: "responsable" when one is attached, else only admins. */
  routedTo: "responsable" | "admin";
};

export async function waitingStatus(token: string | undefined): Promise<WaitingView & { userId: string | null }> {
  const row = await rowForToken(token);
  if (!row) return { status: "EXPIRED", expiresAt: null, decidedBy: null, routedTo: "admin", userId: null };
  let status: WaitingStatus;
  if (row.status === "PENDING" || row.status === "REJECTED" || row.status === "CANCELLED") status = row.status;
  else if (row.status === "APPROVED") {
    const fresh = row.decidedAt && Date.now() - row.decidedAt.getTime() < USE_WINDOW_MINUTES * 60_000;
    status = fresh ? "APPROVED" : "EXPIRED";
  } else status = "EXPIRED";
  return {
    status,
    expiresAt: row.expiresAt.toISOString(),
    decidedBy: row.decidedByName || null,
    routedTo: row.superviseurId ? "responsable" : "admin",
    userId: row.userId,
  };
}

/** The conseiller's "Annuler" button. Returns false when there was nothing to cancel. */
export async function cancelByToken(token: string | undefined): Promise<boolean> {
  const row = await rowForToken(token);
  if (!row) return false;
  const n = await prisma.$executeRaw`
    UPDATE public.login_approval_request SET "status" = 'CANCELLED'
    WHERE "id" = ${row.id} AND "status" IN ('PENDING', 'APPROVED')`;
  return n > 0;
}

// ---------------------------------------------------------------------------
// Dashboards (responsables and administrators)

export type PendingApproval = {
  id: string;
  userId: string;
  name: string;
  email: string;
  coachName: string | null;
  ip: string;
  device: string;
  createdAt: string;
  expiresAt: string;
};

type Approver = { userId: string; role: string };

/** A short, readable device label from a User-Agent ("Chrome · Windows"). */
export function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS"
    : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, os].filter(Boolean).join(" · ") || "Appareil inconnu";
}

/** The open requests `approver` may decide: their own conseillers, or all of them for an administrator. */
export async function listPending(approver: Approver): Promise<PendingApproval[]> {
  if (approver.role !== "ADMINISTRATEUR" && approver.role !== "SUPERVISEUR") return [];
  await ensureTable();
  await expireStale();
  const onlyCoach = approver.role === "SUPERVISEUR" ? approver.userId : null;
  const rows = await prisma.$queryRaw<
    { id: string; userId: string; superviseurId: string | null; ip: string; userAgent: string; createdAt: Date; expiresAt: Date }[]
  >`
    SELECT "id", "userId", "superviseurId", "ip", "userAgent", "createdAt", "expiresAt"
    FROM public.login_approval_request
    WHERE "status" = 'PENDING' AND (${onlyCoach}::text IS NULL OR "superviseurId" = ${onlyCoach})
    ORDER BY "createdAt" ASC
    LIMIT 100`;
  if (!rows.length) return [];
  const ids = Array.from(new Set(rows.flatMap((r) => [r.userId, r.superviseurId].filter((x): x is string => !!x))));
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, prenom: true, nom: true, email: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  return rows.map((r) => {
    const u = byId.get(r.userId);
    const c = r.superviseurId ? byId.get(r.superviseurId) : undefined;
    return {
      id: r.id,
      userId: r.userId,
      name: u ? `${u.prenom} ${u.nom}`.trim() : "Compte inconnu",
      email: u?.email ?? "",
      coachName: c ? `${c.prenom} ${c.nom}`.trim() : null,
      ip: (r.ip.split(",")[0] ?? "").trim(),
      device: deviceLabel(r.userAgent),
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
    };
  });
}

export type DecideResult = "ok" | "not_found" | "forbidden" | "already_decided";

/** Accepter / Refuser. Only a PENDING, unexpired request can be decided, once. */
export async function decide(approver: Approver, id: string, accept: boolean): Promise<DecideResult> {
  if (approver.role !== "ADMINISTRATEUR" && approver.role !== "SUPERVISEUR") return "forbidden";
  if (!/^[0-9a-f-]{36}$/.test(id)) return "not_found";
  await ensureTable();
  await expireStale();
  const rows = await prisma.$queryRaw<{ userId: string; superviseurId: string | null; status: string; ip: string }[]>`
    SELECT "userId", "superviseurId", "status", "ip" FROM public.login_approval_request WHERE "id" = ${id}`;
  const row = rows[0];
  if (!row) return "not_found";
  if (approver.role === "SUPERVISEUR" && row.superviseurId !== approver.userId) return "forbidden";
  if (row.status !== "PENDING") return "already_decided";

  const actor = await prisma.user.findUnique({ where: { id: approver.userId }, select: { prenom: true, nom: true } });
  const actorName = actor ? `${actor.prenom} ${actor.nom}`.trim() : "";
  const status = accept ? "APPROVED" : "REJECTED";
  const n = await prisma.$executeRaw`
    UPDATE public.login_approval_request
    SET "status" = ${status}, "decidedAt" = CURRENT_TIMESTAMP, "decidedById" = ${approver.userId}, "decidedByName" = ${actorName}
    WHERE "id" = ${id} AND "status" = 'PENDING' AND "expiresAt" > CURRENT_TIMESTAMP`;
  if (n !== 1) return "already_decided";
  await logTwoFactor(accept ? "LOGIN_APPROVED" : "LOGIN_REJECTED", row.userId, approver.userId, row.ip);
  return "ok";
}
