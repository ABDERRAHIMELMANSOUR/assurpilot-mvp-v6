// src/lib/historyAccess.ts
//
// Full call history for the "responsables": who may read it, over which entity,
// and the journal of every consultation and export.
//
// The rules, all enforced on the server:
//   - Access is granted per account by an administrator (table history_access).
//     No row = no access. An administrator always has it, over both entities.
//   - The grant is read from the database on EVERY request, never from the session
//     token, so a revocation takes effect immediately.
//   - The scope (ALL = ALM + CPA, ALM or CPA) is AND-ed into every query. A filter
//     sent by the browser can narrow it, never widen it.
//   - Read only: nothing here writes to calls or call_results.
//   - Every list read and every export is journaled (history_access_log), as are
//     grants and revocations.
//
// The usual screens are untouched: their retention windows (src/lib/retention.ts)
// and scopes (src/lib/scope.ts) still apply there. This history is a separate,
// read-only view with its own endpoints.
//
// Both tables are new. If they are missing they are created on the spot
// (CREATE TABLE IF NOT EXISTS, nothing else touched), like the other journals.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { forbidden, notFound, type SessionUser } from "@/lib/api";
import { callEntityWhere, isEntity, userEntityWhere, type Entity } from "@/lib/entity";
import { callFilterClauses } from "@/lib/callFilters";
import { normalizePhone } from "@/lib/phone";

export const HISTORY_SCOPES = ["ALL", "ALM", "CPA"] as const;
export type HistoryScope = (typeof HISTORY_SCOPES)[number];

export const HISTORY_SCOPE_LABEL: Record<HistoryScope, string> = {
  ALL: "ALM + CPA",
  ALM: "ALM",
  CPA: "CPA",
};

export function isHistoryScope(value: unknown): value is HistoryScope {
  return typeof value === "string" && (HISTORY_SCOPES as readonly string[]).includes(value);
}

/** Same text as prisma/sql/013-history-access.sql — keep the two in step. One statement (DO block). */
export const HISTORY_ACCESS_SQL = `DO $history_access$
BEGIN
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
  ALTER TABLE public.history_access ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.history_access_log ENABLE ROW LEVEL SECURITY;
END
$history_access$`;

function isMissingTable(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && ["P2021", "P2022"].includes(error.code);
}

/** Runs `fn`; when a table is missing, creates both once and runs `fn` again. */
async function withTables<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    await prisma.$executeRawUnsafe(HISTORY_ACCESS_SQL);
    return fn();
  }
}

/**
 * The history scope of `user`, read from the database, or null when they have no
 * access. Administrators: always ALL. A deactivated account: never.
 */
export async function historyScopeFor(user: Pick<SessionUser, "userId" | "role">): Promise<HistoryScope | null> {
  if (user.role === "ADMINISTRATEUR") return "ALL";
  // Coaches stay on their own team (decision of 2026-12-19): no global ALM/CPA
  // history, whatever an old history_access row says. Their team's full history
  // is on /superviseur (« Tout »).
  if (!historyGrantableRole(user.role)) return null;
  const [account, grant] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.userId }, select: { isActive: true } }),
    withTables(() => prisma.historyAccess.findUnique({ where: { userId: user.userId } })),
  ]);
  if (!account?.isActive || !grant) return null;
  return isHistoryScope(grant.scope) ? grant.scope : null;
}

/** Roles an administrator may grant the global history to: conseillers only (coaches: never). */
export function historyGrantableRole(role: string | null | undefined): boolean {
  return role === "CONSEILLER";
}

/** Same, but throws 403 when there is no access. */
export async function requireHistoryScope(user: SessionUser): Promise<HistoryScope> {
  const scope = await historyScopeFor(user);
  if (!scope) throw forbidden("Accès à l'historique des appels non autorisé");
  return scope;
}

/** The clause that keeps a query inside `scope`. Empty for ALL. */
export function historyScopeClause(scope: HistoryScope): Prisma.CallWhereInput {
  return scope === "ALL" ? {} : callEntityWhere(scope);
}

/** Entities a scope covers, for the filter dropdown. */
export function entitiesOf(scope: HistoryScope): Entity[] {
  return scope === "ALL" ? ["ALM", "CPA"] : [scope];
}

/**
 * Refuses a requested `?entity=` outside the scope, rather than silently
 * returning nothing: the screen then says why.
 */
export function assertEntityInScope(scope: HistoryScope, entity: string | null): void {
  if (!entity) return;
  if (!isEntity(entity) || !entitiesOf(scope).includes(entity)) {
    throw forbidden(`Entité ${entity} hors de votre périmètre (${HISTORY_SCOPE_LABEL[scope]})`);
  }
}

/** Users narrowed to a scope, for the adviser / team dropdowns. */
export function historyUserScope(scope: HistoryScope): Prisma.UserWhereInput {
  return scope === "ALL" ? {} : userEntityWhere(scope);
}

/**
 * The full `where` of a history read: the scope first, then the filters the
 * screen sent (period / dates, entity, Auto / Santé, team, adviser, status,
 * result, client number). Shared by the list and the export, so a CSV holds
 * exactly the rows on screen. No retention floor: that is the point of the view.
 */
export function historyWhere(scope: HistoryScope, params: URLSearchParams): Prisma.CallWhereInput {
  assertEntityInScope(scope, params.get("entity"));
  // No role passed: no default period, every month stays reachable.
  const clauses: Prisma.CallWhereInput[] = [historyScopeClause(scope), ...callFilterClauses(params, null)];

  const userId = params.get("userId");
  if (userId) clauses.push({ assignedUserId: userId });

  const q = (params.get("q") ?? "").replace(/\D/g, "");
  if (q.length >= 3) {
    // Numbers are stored in national form (0612345678): accept 33… / +33… too.
    const national = normalizePhone(q) || q;
    clauses.push({ callerNumber: { contains: national.length >= 3 ? national : q } });
  }
  return { AND: clauses };
}

export type HistoryLogAction = "VIEW" | "EXPORT" | "GRANT" | "REVOKE";

/**
 * Appends one line to the journal. A consultation that cannot be journaled is
 * REFUSED for exports (the caller awaits and lets the error through), so nothing
 * leaves the platform untraced; for list reads the caller decides too.
 */
export async function logHistoryAccess(entry: {
  action: HistoryLogAction;
  actor: Pick<SessionUser, "userId" | "role">;
  scope: string;
  details?: Record<string, unknown> | null;
  rowCount?: number | null;
}): Promise<void> {
  const actor = await prisma.user.findUnique({
    where: { id: entry.actor.userId },
    select: { nom: true, prenom: true },
  });
  await withTables(() =>
    prisma.historyAccessLog.create({
      data: {
        action: entry.action,
        actorId: entry.actor.userId,
        actorName: actor ? `${actor.prenom} ${actor.nom}`.trim() : "",
        actorRole: entry.actor.role,
        scope: entry.scope,
        details: entry.details ? (entry.details as Prisma.InputJsonValue) : Prisma.JsonNull,
        rowCount: entry.rowCount ?? null,
      },
    })
  );
}

/** Query parameters worth keeping in the journal (no paging noise). */
export function filtersForLog(params: URLSearchParams): Record<string, string> {
  const keep = ["dateFrom", "dateTo", "period", "entity", "lineType", "teamId", "userId", "statut", "resultat", "q"];
  const out: Record<string, string> = {};
  for (const key of keep) {
    const value = params.get(key);
    if (value) out[key] = value;
  }
  return out;
}

export type HistoryGrantRow = {
  userId: string;
  nom: string;
  prenom: string;
  email: string;
  role: string;
  isActive: boolean;
  teamName: string | null;
  scope: HistoryScope | null;
  updatedAt: string | null;
};

/** Every non-admin account with its current grant, for the admin page. */
export async function listHistoryGrants(): Promise<HistoryGrantRow[]> {
  const [users, grants] = await Promise.all([
    prisma.user.findMany({
      where: { role: "CONSEILLER" },
      select: { id: true, nom: true, prenom: true, email: true, role: true, isActive: true, team: { select: { nom: true } } },
      orderBy: [{ role: "desc" }, { nom: "asc" }, { prenom: "asc" }],
    }),
    withTables(() => prisma.historyAccess.findMany()),
  ]);
  const byUser = new Map(grants.map((g) => [g.userId, g]));
  return users.map((u) => {
    const g = byUser.get(u.id);
    return {
      userId: u.id,
      nom: u.nom,
      prenom: u.prenom,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      teamName: u.team?.nom ?? null,
      scope: g && isHistoryScope(g.scope) ? g.scope : null,
      updatedAt: g ? g.updatedAt.toISOString() : null,
    };
  });
}

/** Grants (scope) or revokes (null) one account's access, and journals it. */
export async function setHistoryGrant(admin: SessionUser, userId: string, scope: HistoryScope | null): Promise<void> {
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, nom: true, prenom: true, role: true },
  });
  if (!target) throw notFound("Utilisateur introuvable");
  if (target.role === "ADMINISTRATEUR") throw forbidden("Un administrateur a déjà accès à tout l'historique");
  // A revocation always goes through (it cleans up old grants); a new grant only for conseillers.
  if (scope && !historyGrantableRole(target.role)) throw forbidden("Les coachs n'ont pas accès à l'historique global des appels");

  if (scope) {
    await withTables(() =>
      prisma.historyAccess.upsert({
        where: { userId },
        create: { userId, scope, grantedById: admin.userId, updatedAt: new Date() },
        update: { scope, grantedById: admin.userId, updatedAt: new Date() },
      })
    );
  } else {
    await withTables(() => prisma.historyAccess.deleteMany({ where: { userId } }));
  }

  await logHistoryAccess({
    action: scope ? "GRANT" : "REVOKE",
    actor: admin,
    scope: scope ?? "",
    details: { userId, name: `${target.prenom} ${target.nom}`.trim(), role: target.role },
  });
}

export type HistoryLogRow = {
  id: string;
  createdAt: string;
  action: string;
  actorName: string;
  actorRole: string;
  scope: string;
  details: Record<string, unknown> | null;
  rowCount: number | null;
};

/** The newest journal entries. */
export async function loadHistoryLog(limit = 100): Promise<HistoryLogRow[]> {
  const rows = await withTables(() =>
    prisma.historyAccessLog.findMany({ orderBy: { createdAt: "desc" }, take: Math.min(Math.max(limit, 1), 500) })
  );
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    action: r.action,
    actorName: r.actorName,
    actorRole: r.actorRole,
    scope: r.scope,
    details: r.details && typeof r.details === "object" && !Array.isArray(r.details) ? (r.details as Record<string, unknown>) : null,
    rowCount: r.rowCount,
  }));
}
