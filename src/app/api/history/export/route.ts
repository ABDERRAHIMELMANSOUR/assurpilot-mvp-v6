// src/app/api/history/export/route.ts
//
// CSV export of the call history: exactly the rows the history screen shows for the
// same filters (same `historyWhere`), within the caller's scope, with full client
// numbers. The export is journaled BEFORE the file is sent; if the journal cannot be
// written, no file leaves the platform.
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, requireUser } from "@/lib/api";
import { entityOfTeamName } from "@/lib/entity";
import { filtersForLog, historyWhere, logHistoryAccess, requireHistoryScope } from "@/lib/historyAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Ceiling for one file; above it the screen asks for a narrower period. */
const MAX_EXPORT_ROWS = 50_000;

const STATUT_LABEL: Record<string, string> = { REPONDU: "Répondu", MANQUE: "Manqué", EN_COURS: "En cours" };

/** Paris wall-clock, as stored: "JJ/MM/AAAA HH:mm:ss". */
function formatDateTime(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(date.getDate())}/${p(date.getMonth() + 1)}/${date.getFullYear()} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

/** One CSV field, `;`-separated (Excel FR), quoted when needed. Leading = + - @ neutralised. */
function field(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const scope = await requireHistoryScope(user);
    const params = new URL(req.url).searchParams;
    const where = historyWhere(scope, params);

    const total = await prisma.call.count({ where });
    if (total > MAX_EXPORT_ROWS) {
      throw badRequest(
        `${total.toLocaleString("fr-FR")} appels correspondent : l'export est limité à ${MAX_EXPORT_ROWS.toLocaleString("fr-FR")}. Réduisez la période.`
      );
    }

    const [calls, options] = await Promise.all([
      prisma.call.findMany({
        where,
        orderBy: { startedAt: "desc" },
        take: MAX_EXPORT_ROWS,
        select: {
          callerNumber: true,
          startedAt: true,
          endedAt: true,
          durationSeconds: true,
          statut: true,
          isManual: true,
          phoneLine: { select: { label: true } },
          assignedUser: { select: { nom: true, prenom: true, team: { select: { nom: true } } } },
          result: { select: { resultat: true, notes: true } },
        },
      }),
      prisma.callResultOption.findMany({ select: { value: true, label: true } }),
    ]);
    const labelByValue = new Map(options.map((o) => [o.value, o.label]));

    // Journal first: a file that cannot be traced is not sent.
    await logHistoryAccess({ action: "EXPORT", actor: user, scope, details: filtersForLog(params), rowCount: calls.length });

    const header = ["Date et heure", "Fin", "Numéro client", "Statut", "Durée (s)", "Agence", "Équipe", "Conseiller", "Ligne", "Résultat", "Notes", "Saisie manuelle"];
    const lines = calls.map((c) =>
      [
        formatDateTime(c.startedAt),
        c.endedAt ? formatDateTime(c.endedAt) : "",
        c.callerNumber,
        STATUT_LABEL[c.statut] ?? c.statut,
        c.durationSeconds,
        entityOfTeamName(c.assignedUser?.team?.nom) ?? "",
        c.assignedUser?.team?.nom ?? "",
        c.assignedUser ? `${c.assignedUser.prenom} ${c.assignedUser.nom}`.trim() : "",
        c.phoneLine?.label ?? "",
        c.result ? labelByValue.get(c.result.resultat) ?? c.result.resultat : "",
        c.result?.notes ?? "",
        c.isManual ? "oui" : "",
      ].map(field).join(";")
    );

    // BOM so Excel reads the accents as UTF-8.
    const csv = "﻿" + [header.map(field).join(";"), ...lines].join("\r\n");
    const stamp = new Date().toISOString().slice(0, 10);
    const entity = params.get("entity") || (scope === "ALL" ? "ALM-CPA" : scope);

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="historique-appels-${entity}-${stamp}.csv"`,
        "Cache-Control": "no-store",
        "X-Row-Count": String(calls.length),
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/history/export");
  }
}
