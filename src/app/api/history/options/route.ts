// src/app/api/history/options/route.ts
//
// The dropdowns of the history screen: entities, teams and advisers, limited to
// the caller's scope so nobody outside it is even listed.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleApiError, requireUser } from "@/lib/api";
import { entityOfTeamName } from "@/lib/entity";
import { HISTORY_SCOPE_LABEL, entitiesOf, historyUserScope, requireHistoryScope } from "@/lib/historyAccess";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const scope = await requireHistoryScope(user);
    const entities = entitiesOf(scope);

    const [teams, users, options] = await Promise.all([
      prisma.team.findMany({ select: { id: true, nom: true }, orderBy: { nom: "asc" } }),
      prisma.user.findMany({
        where: { role: { in: ["CONSEILLER", "SUPERVISEUR"] }, ...historyUserScope(scope) },
        select: { id: true, nom: true, prenom: true, role: true, isActive: true, team: { select: { nom: true } } },
        orderBy: [{ nom: "asc" }, { prenom: "asc" }],
      }),
      prisma.callResultOption.findMany({ select: { value: true, label: true }, orderBy: { order: "asc" } }),
    ]);

    return NextResponse.json({
      scope,
      scopeLabel: HISTORY_SCOPE_LABEL[scope],
      entities,
      teams: teams.filter((t) => {
        const e = entityOfTeamName(t.nom);
        return e ? entities.includes(e) : scope === "ALL";
      }),
      users: users.map((u) => ({
        id: u.id,
        name: `${u.prenom} ${u.nom}`.trim(),
        role: u.role,
        isActive: u.isActive,
        teamName: u.team?.nom ?? null,
      })),
      results: options,
    });
  } catch (error) {
    return handleApiError(error, "GET /api/history/options");
  }
}
