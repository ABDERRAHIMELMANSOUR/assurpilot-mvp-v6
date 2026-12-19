// src/app/api/analytics/route.ts
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { handleApiError, requireUser } from "@/lib/api";
import { buildDateRange, defaultPeriodFor } from "@/lib/dates";
import { directReportsWhere } from "@/lib/scope";
import {
  entityOfTeamName,
  parseEntity,
  parseSubTeam,
  subTeamOfTeamName,
  userScopeWhere,
} from "@/lib/entity";
import { isContractResult, isDevisResult, type ResultLabels } from "@/lib/contracts";
import { retentionClause } from "@/lib/retention";
import { countUniqueCallers } from "@/lib/dedupe";
import { tauxGlobal } from "@/lib/rates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CallWithResult = {
  callerNumber: string;
  isMissed: boolean;
  durationSeconds: number;
  result: { resultat: string } | null;
};

/** The projection every tally needs; kept here so the two queries can't drift. */
const TALLY_SELECT = {
  callerNumber: true,
  isMissed: true,
  durationSeconds: true,
  result: { select: { resultat: true } },
} as const;

/**
 * value → label of every result option, so a result is classified on what the
 * adviser actually ticked ("Contrats", "Devis"…) and not on one fixed code.
 */
async function loadResultLabels(): Promise<ResultLabels> {
  const options = await prisma.callResultOption.findMany({ select: { value: true, label: true } });
  return new Map(options.map((o) => [o.value, o.label]));
}

function tally(calls: CallWithResult[], labels: ResultLabels) {
  const total = calls.length;
  const manques = calls.filter((c) => c.isMissed).length;
  const repondus = total - manques;
  // Every quote wording counts: "Devis", "Devis réalisé", "Devis envoyé"…
  const devis = calls.filter((c) => isDevisResult(c.result?.resultat, labels)).length;
  // Signed contracts are the commercial outcome the ranking and the rate are built on.
  const contrats = calls.filter((c) => isContractResult(c.result?.resultat, labels)).length;

  // Distinct prospects behind those calls, and the repeat attempts they hide.
  // One prospect ringing three times is one lead and two doublons, not three
  // leads — counting rows overstated reach by exactly the repeat volume.
  const prospects = countUniqueCallers(calls);

  return {
    total,
    prospects,
    doublons: total - prospects,
    manques,
    repondus,
    devis,
    contrats,
    // THE Taux global, same formula everywhere (src/lib/rates.ts): contrats signés ÷ total
    // des prospects × 100. tauxConversion and tauxContrat are kept as names for the existing
    // screens and carry the same value.
    tauxGlobal: tauxGlobal(contrats, prospects),
    tauxConversion: tauxGlobal(contrats, prospects),
    tauxContrat: tauxGlobal(contrats, prospects),
  };
}

type LeaderboardRow = ReturnType<typeof tally> & { nom: string; prenom: string };

/**
 * How the leaderboard is ordered. Contracts signed is the default — that is the
 * number the business is judged on — with quotes and conversion rate as
 * tie-breakers so two agents on zero contracts still rank sensibly.
 * `?sort=conversion` restores the previous ordering for anything that relied
 * on it.
 */
function rank<T extends LeaderboardRow>(rows: T[], sort: string | null): T[] {
  if (sort === "conversion") {
    return [...rows].sort((a, b) => b.tauxConversion - a.tauxConversion);
  }
  return [...rows].sort(
    (a, b) =>
      b.contrats - a.contrats ||
      b.devis - a.devis ||
      b.tauxConversion - a.tauxConversion ||
      `${a.prenom} ${a.nom}`.localeCompare(`${b.prenom} ${b.nom}`, "fr")
  );
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const params = new URL(req.url).searchParams;
    // Coaches get the current month when no period is given.
    const range = buildDateRange(params, { defaultPeriod: defaultPeriodFor(user.role) });
    // The role's history floor applies to the figures exactly as it applies to
    // the lists: a coach's dashboard must not total up calls their call log
    // will not show them.
    //
    // Exception: a coach's figures cover their OWN team only (ownerWhere below), and
    // the coach dashboard offers « Tout » over that team's whole history (decision of
    // 2026-12-19). So no floor for a coach here; their call lists keep theirs.
    const isCoach = user.role === "SUPERVISEUR";
    const startedAtWhere: Prisma.CallWhereInput = {
      AND: [range ? { startedAt: range } : {}, isCoach ? {} : retentionClause(user.role)],
    };

    // Entity (CPA/ALM) and line (Auto/Santé) narrow WHICH CONSEILLERS are
    // counted, via the team they belong to. Scoping the people rather than the
    // calls keeps the summary cards equal to the sum of the leaderboard rows
    // shown beneath them — the two are read together, so they must agree.
    // `lineType` is the UI's name for it; `subTeam` is accepted as an alias for
    // consistency with /api/calls.
    const entity = parseEntity(params.get("entity"));
    const subTeam = parseSubTeam(params.get("lineType") ?? params.get("subTeam"));
    const scopeWhere = userScopeWhere(entity, subTeam);

    // Narrow to one coach's roster. Same idea as the entity filter: it selects
    // PEOPLE, so the cards stay equal to the sum of the rows beneath them.
    //
    // A coach viewing their own dashboard is already limited to their direct
    // reports, so the parameter is theirs to use only on themselves; an admin
    // may pivot on anyone. Anything else is ignored rather than refused — a
    // stale coach id in a bookmarked URL should not break the dashboard.
    const requestedCoachId = params.get("coachId") ?? "";
    const isSuperviseur = user.role === "SUPERVISEUR";
    const coachWhere: Prisma.UserWhereInput =
      requestedCoachId && (!isSuperviseur || requestedCoachId === user.userId)
        // The coach's conseillers AND the coach's own line, exactly as the call list's
        // coach filter (coachCallScope) — otherwise the two disagree.
        ? { OR: [{ superviseurId: requestedCoachId }, { id: requestedCoachId }] }
        : {};

    const labels = await loadResultLabels();

    if (user.role === "CONSEILLER") {
      const calls = await prisma.call.findMany({
        where: { assignedUserId: user.userId, ...startedAtWhere },
        select: TALLY_SELECT,
      });

      const stats = tally(calls, labels);
      const durations = calls.filter((c) => c.durationSeconds > 0).map((c) => c.durationSeconds);
      const dureeMoyenne = durations.length
        ? Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length)
        : 0;

      return NextResponse.json({ ...stats, dureeMoyenne });
    }

    // Everyone a call can be filed under. The import gives a coach the calls that reach
    // their OWN line (see /api/calls/import), so counting CONSEILLER only made those calls
    // vanish from every total while "Tous les appels" still listed them — the figures
    // disagreed with the call list and with Keyyo. A coach's own view covers their
    // conseillers AND themself, as their call list does.
    const ownerWhere: Prisma.UserWhereInput = isSuperviseur
      ? { OR: [directReportsWhere(user.userId), { id: user.userId }] }
      : { role: { in: ["CONSEILLER", "SUPERVISEUR"] } };

    const owners = await prisma.user.findMany({
      where: {
        AND: [ownerWhere, scopeWhere, coachWhere],
      },
      select: {
        id: true,
        nom: true,
        prenom: true,
        role: true,
        team: { select: { nom: true } },
        assignedCalls: {
          where: startedAtWhere,
          select: TALLY_SELECT,
        },
      },
    });

    // A coach appears only when calls were filed under them: the ranking stays a ranking of
    // advisers, and no call is left out of the totals.
    const agents = owners.filter((o) => o.role === "CONSEILLER" || o.assignedCalls.length > 0);

    const leaderboard = rank(
      agents.map((agent) => ({
        id: agent.id,
        nom: agent.nom,
        prenom: agent.prenom,
        role: agent.role,
        team: agent.team?.nom ?? "—",
        ...tally(agent.assignedCalls, labels),
      })),
      params.get("sort")
    );

    const totalAppels = leaderboard.reduce((sum, a) => sum + a.total, 0);

    // Distinct prospects across the WHOLE filtered set, not the sum of each
    // agent's uniques: one prospect who rang two different advisers is one
    // prospect, and summing the rows would count them twice. This is why the
    // two headline cards cannot be derived from the leaderboard the way the
    // other totals are.
    const totalProspects = countUniqueCallers(agents.flatMap((a) => a.assignedCalls));

    const totals = {
      totalAppels,
      totalProspects,
      // Repeat attempts: 371 calls from 300 numbers = 71 doublons.
      totalDoublons: totalAppels - totalProspects,
      totalDevis: leaderboard.reduce((sum, a) => sum + a.devis, 0),
      totalContrats: leaderboard.reduce((sum, a) => sum + a.contrats, 0),
      totalManques: leaderboard.reduce((sum, a) => sum + a.manques, 0),
      // Taux global of the whole selection: total contrats ÷ total prospects × 100 (prospects
      // counted across the whole selection, like the « Total prospects » card).
      tauxGlobal: 0,
    };
    totals.tauxGlobal = tauxGlobal(totals.totalContrats, totals.totalProspects);

    const applied = {
      entity,
      lineType: subTeam,
      // Echoes the coach actually applied, which is "" when the id was ignored.
      coachId: "OR" in coachWhere ? requestedCoachId : "",
      sort: params.get("sort") === "conversion" ? "conversion" : "contrats",
    };

    // Per-team breakdown for the dashboard's statistics section. Built from the
    // same `agents` set, so it answers to the same date / entity / pôle filters
    // and its rows add up to the cards above it.
    //
    // `tally` runs over each team's calls POOLED, not over the sum of its
    // members' figures: prospects are distinct numbers, and a prospect who rang
    // two advisers of the same team is one prospect for that team.
    const byTeam = new Map<string, typeof agents>();
    for (const agent of agents) {
      const name = agent.team?.nom ?? "—";
      const bucket = byTeam.get(name);
      if (bucket) bucket.push(agent);
      else byTeam.set(name, [agent]);
    }

    const teams = [...byTeam.entries()]
      .map(([nom, members]) => ({
        team: nom,
        entity: entityOfTeamName(nom),
        subTeam: subTeamOfTeamName(nom),
        agents: members.length,
        ...tally(members.flatMap((m) => m.assignedCalls), labels),
      }))
      .sort((a, b) => b.contrats - a.contrats || b.total - a.total || a.team.localeCompare(b.team, "fr"));

    return NextResponse.json(
      isSuperviseur
        ? { ...totals, leaderboard, teams, applied }
        : { ...totals, totalAgents: agents.filter((a) => a.role === "CONSEILLER").length, leaderboard, teams, applied }
    );
  } catch (error) {
    return handleApiError(error, "GET /api/analytics");
  }
}
