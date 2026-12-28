// src/lib/whatsapp/dispatch.ts
//
// WhatsApp dispatching: who receives a NEW incoming conversation, like the
// distribution of incoming calls but with its own switches (it does not read or
// change the call settings of AdvisorCallSettings).
//
//   - A global switch (administrators). Off = the behaviour of PR #1: the client
//     goes to the first adviser who had their number on a call, otherwise to the
//     admin "Non attribuées" queue.
//   - One switch per adviser (wa_dispatch.isActive, off by default). A coach sets
//     it for themselves and their direct reports, possibly for the whole team at
//     once; an administrator for everyone.
//
// When the global switch is on, a new conversation goes to an adviser of the pôle of
// the WhatsApp number the client wrote to (Santé ALM, Auto ALM...: their team):
//   1. the adviser who already had this client on a call, if of that pôle, their
//      WhatsApp dispatching is on and their account is active;
//   2. otherwise, in turn, the active adviser of that pôle who was given a
//      conversation longest ago (never = first), so the load stays even;
//   3. nobody active in that pôle: the "Non attribuées" queue. Nothing ever goes to a switched-off adviser.
//
// Only new conversations are dispatched: an existing one keeps its owner.
import { routeKeyFor, type RouteKey } from "@/lib/azzurRouting";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { forbidden, notFound, type SessionUser } from "@/lib/api";
import { isDirectReport } from "@/lib/scope";
import { withWhatsAppOnly } from "@/lib/whatsapp/access";

const ENABLED_KEY = "setting:whatsappDispatchEnabled";
/** pg_advisory_xact_lock key: one new conversation is dispatched at a time. */
const LOCK_KEY = 772024012;

type Tx = Prisma.TransactionClient;

export async function loadDispatchEnabled(): Promise<boolean> {
  const row = await prisma.azzurRoute.findUnique({ where: { key: ENABLED_KEY } });
  return row?.url === "1";
}

export async function saveDispatchEnabled(enabled: boolean, by: string): Promise<void> {
  await prisma.azzurRoute.upsert({
    where: { key: ENABLED_KEY },
    create: { key: ENABLED_KEY, url: enabled ? "1" : "0", updatedById: by },
    update: { url: enabled ? "1" : "0", updatedById: by },
  });
}

/** Serialises dispatching for the rest of the transaction. */
export async function lockDispatch(tx: Tx): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(${LOCK_KEY}::bigint)) AS l`);
}

/**
 * The owner of a new conversation under dispatching (call inside the locked
 * transaction), or null for the admin queue. Records the assignment time so
 * the next pick moves on to someone else.
 *
 * Only advisers of the conversation's pôle are picked (the pôle of the WhatsApp
 * number the client wrote to, src/lib/whatsapp/azzur.ts): a client of the Santé ALM
 * number goes to a Santé ALM adviser, so their AZZUR fiche can be created at once.
 * The adviser who already had the client on a call comes first, if of that pôle.
 */
export async function pickDispatchOwner(
  tx: Tx,
  historyOwnerId: string | null,
  pole: RouteKey
): Promise<{ userId: string | null; reason: "history" | "round-robin" | "queue" }> {
  const now = new Date();
  const candidates = await tx.$queryRaw<{ userId: string; team: string | null }[]>(Prisma.sql`
    SELECT d."userId", t.nom AS team
    FROM wa_dispatch d
    JOIN users u ON u.id = d."userId"
    LEFT JOIN teams t ON t.id = u."teamId"
    WHERE d."isActive" = true AND u."isActive" = true AND u.role IN ('CONSEILLER', 'SUPERVISEUR')
    ORDER BY d."lastAssignedAt" ASC NULLS FIRST, d."userId" ASC`);
  const ofPole = candidates.filter((c) => routeKeyFor(c.team, null) === pole);
  const pick = (historyOwnerId && ofPole.find((c) => c.userId === historyOwnerId)) || ofPole[0];
  if (!pick) return { userId: null, reason: "queue" };
  await tx.waDispatch.update({ where: { userId: pick.userId }, data: { lastAssignedAt: now } });
  return { userId: pick.userId, reason: pick.userId === historyOwnerId ? "history" : "round-robin" };
}

// ─── Management (pages Dispatching WhatsApp) ────────────────────────────────

function scopeWhere(user: SessionUser): Prisma.UserWhereInput {
  if (user.role === "ADMINISTRATEUR") return { isActive: true, role: { in: ["CONSEILLER", "SUPERVISEUR"] } };
  if (user.role === "SUPERVISEUR") {
    return { isActive: true, OR: [{ id: user.userId }, { role: "CONSEILLER", superviseurId: user.userId }] };
  }
  throw forbidden();
}

export type DispatchRow = {
  id: string;
  prenom: string;
  nom: string;
  role: string;
  superviseurId: string | null;
  coach: string | null;
  isActive: boolean;
  lastAssignedAt: Date | null;
  conversations: number;
};

export async function listDispatch(user: SessionUser): Promise<DispatchRow[]> {
  const people = await withWhatsAppOnly(await prisma.user.findMany({
    where: scopeWhere(user),
    select: {
      id: true, prenom: true, nom: true, role: true, superviseurId: true,
      superviseur: { select: { prenom: true, nom: true } },
      team: { select: { nom: true } },
    },
    orderBy: [{ nom: "asc" }, { prenom: "asc" }],
  }));
  const ids = people.map((p) => p.id);
  const [rows, counts] = await Promise.all([
    prisma.waDispatch.findMany({ where: { userId: { in: ids } } }),
    prisma.waConversation.groupBy({ by: ["ownerUserId"], where: { ownerUserId: { in: ids } }, _count: { _all: true } }),
  ]);
  const byId = new Map(rows.map((r) => [r.userId, r]));
  const countById = new Map(counts.map((c) => [c.ownerUserId, c._count._all]));
  return people.map((p) => ({
    id: p.id,
    prenom: p.prenom,
    nom: p.nom,
    role: p.role,
    superviseurId: p.superviseurId,
    coach: p.superviseur ? `${p.superviseur.prenom} ${p.superviseur.nom}` : null,
    isActive: byId.get(p.id)?.isActive ?? false,
    lastAssignedAt: byId.get(p.id)?.lastAssignedAt ?? null,
    conversations: countById.get(p.id) ?? 0,
  }));
}

/** Switches WhatsApp dispatching on or off for these advisers (all must be in the viewer's scope). */
export async function setDispatch(user: SessionUser, userIds: string[], isActive: boolean): Promise<number> {
  const unique = Array.from(new Set(userIds));
  const targets = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, role: true, superviseurId: true, isActive: true, team: { select: { nom: true } } },
  });
  if (targets.length !== unique.length) throw notFound("Conseiller introuvable");
  for (const t of targets) {
    if (!t.isActive || (t.role !== "CONSEILLER" && t.role !== "SUPERVISEUR")) throw notFound("Conseiller introuvable");
    if (user.role === "ADMINISTRATEUR") continue;
    if (user.role !== "SUPERVISEUR" || (t.id !== user.userId && !isDirectReport(user.userId, t))) {
      throw forbidden("Vous ne pouvez régler que vous-même et vos conseillers");
    }
  }
  // Switching off always works; on, only for a team that has a WhatsApp.
  if (isActive && (await withWhatsAppOnly(targets)).length !== targets.length) {
    throw forbidden("WhatsApp n'est pas ouvert pour l'équipe de ce conseiller");
  }
  const now = new Date();
  await prisma.$transaction(
    unique.map((userId) =>
      prisma.waDispatch.upsert({
        where: { userId },
        create: { userId, isActive, updatedAt: now, updatedById: user.userId },
        update: { isActive, updatedAt: now, updatedById: user.userId },
      })
    )
  );
  return unique.length;
}
