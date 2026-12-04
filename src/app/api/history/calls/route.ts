// src/app/api/history/calls/route.ts
//
// The call history, read only, for the accounts an administrator has granted it to
// (src/lib/historyAccess.ts). Every month in the database, within the caller's
// entity scope, paged. Each read is journaled; if the journal cannot be written
// the read is refused, so no consultation goes untraced.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleApiError, requireUser } from "@/lib/api";
import { entityOfTeamName } from "@/lib/entity";
import { filtersForLog, historyWhere, logHistoryAccess, requireHistoryScope } from "@/lib/historyAccess";

export const dynamic = "force-dynamic";

const MAX_PAGE_SIZE = 200;

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const scope = await requireHistoryScope(user);
    const params = new URL(req.url).searchParams;

    const where = historyWhere(scope, params);
    const page = Math.max(1, parseInt(params.get("page") ?? "1", 10) || 1);
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(10, parseInt(params.get("pageSize") ?? "50", 10) || 50));
    const sort = params.get("sort");
    const orderBy =
      sort === "duration_desc" ? [{ durationSeconds: "desc" as const }, { startedAt: "desc" as const }]
      : sort === "duration_asc" ? [{ durationSeconds: "asc" as const }, { startedAt: "desc" as const }]
      : sort === "date_asc" ? [{ startedAt: "asc" as const }]
      : [{ startedAt: "desc" as const }];

    const [total, calls, answered] = await Promise.all([
      prisma.call.count({ where }),
      prisma.call.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          callerNumber: true,
          startedAt: true,
          durationSeconds: true,
          statut: true,
          isMissed: true,
          isManual: true,
          phoneLine: { select: { label: true } },
          assignedUser: { select: { nom: true, prenom: true, team: { select: { nom: true } } } },
          result: { select: { resultat: true, notes: true } },
        },
      }),
      prisma.call.count({ where: { AND: [where, { statut: "REPONDU" }] } }),
    ]);

    // First page of a search = one consultation in the journal; paging through the
    // same search is not logged again.
    if (page === 1) {
      await logHistoryAccess({ action: "VIEW", actor: user, scope, details: filtersForLog(params), rowCount: total });
    }

    return NextResponse.json({
      scope,
      total,
      answered,
      page,
      pageSize,
      calls: calls.map((c) => ({
        id: c.id,
        callerNumber: c.callerNumber,
        startedAt: c.startedAt.toISOString(),
        durationSeconds: c.durationSeconds,
        statut: c.statut,
        isMissed: c.isMissed,
        isManual: c.isManual,
        line: c.phoneLine?.label ?? "",
        adviser: c.assignedUser ? `${c.assignedUser.prenom} ${c.assignedUser.nom}`.trim() : "",
        team: c.assignedUser?.team?.nom ?? "",
        entity: entityOfTeamName(c.assignedUser?.team?.nom) ?? "",
        resultat: c.result?.resultat ?? null,
        notes: c.result?.notes ?? null,
      })),
    });
  } catch (error) {
    return handleApiError(error, "GET /api/history/calls");
  }
}
