// src/lib/crm/access.ts
//
// Who may open the CRM, and which société's leads they see. Applied by the server on every
// CRM request (page and API), so a hand-written URL never shows the other société's leads.
//
//   ADMINISTRATEUR  every société (filter ALM / CPA), export, deletion on request, settings
//   SUPERVISEUR     the leads of their own société (ALM or CPA), Santé and Auto
//   CONSEILLER      no access (v1)
//
// The session must have passed the authenticator code (2FA) at sign-in: without it, 403.
// A coach's société is the one of their team ("Équipe … ALM" / "… CPA"); a coach whose team
// names neither is matched through the teams of the conseillers who report to them, and sees
// nothing when those are mixed or unknown.
import { prisma } from "@/lib/prisma";
import { forbidden, requireUser, type SessionUser } from "@/lib/api";
import { entityOfTeamName } from "@/lib/entity";
import type { Societe } from "@/lib/crm/rules";

export type CrmAccess = { user: SessionUser; isAdmin: boolean; societes: Societe[] };

export const CRM_TWO_FACTOR_MESSAGE = "Activez la double authentification pour accéder au CRM";

export async function societeOfCoach(userId: string): Promise<Societe | null> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { team: { select: { nom: true } } } });
  const own = entityOfTeamName(me?.team?.nom);
  if (own) return own;
  const reports = await prisma.user.findMany({
    where: { superviseurId: userId, role: "CONSEILLER", isActive: true },
    select: { team: { select: { nom: true } } },
  });
  const set = new Set(reports.map((r) => entityOfTeamName(r.team?.nom)).filter((e): e is Societe => !!e));
  return set.size === 1 ? [...set][0] : null;
}

/** Access for a session user, or the reason it is refused. */
export async function crmAccessFor(user: SessionUser): Promise<CrmAccess | { refused: string }> {
  if (user.role !== "ADMINISTRATEUR" && user.role !== "SUPERVISEUR") return { refused: "Le CRM est réservé aux administrateurs et aux coachs" };
  if (user.tfa !== "ok") return { refused: CRM_TWO_FACTOR_MESSAGE };
  if (user.role === "ADMINISTRATEUR") return { user, isAdmin: true, societes: ["ALM", "CPA"] };
  const societe = await societeOfCoach(user.userId);
  if (!societe) return { refused: "Société (ALM ou CPA) de votre équipe introuvable : demandez à l'administrateur" };
  return { user, isAdmin: false, societes: [societe] };
}

/** For API routes: the access, or a thrown 401 / 403. */
export async function requireCrm(opts: { admin?: boolean } = {}): Promise<CrmAccess> {
  const user = await requireUser();
  const access = await crmAccessFor(user);
  if ("refused" in access) throw forbidden(access.refused);
  if (opts.admin && !access.isAdmin) throw forbidden("Réservé à l'administrateur");
  return access;
}

/** The société filter of a request, narrowed to what the user may see. */
export function societesFor(access: CrmAccess, asked: string | null): Societe[] {
  const a = (asked ?? "").toUpperCase();
  return access.societes.filter((s) => !a || a === "TOUTES" || s === a);
}
