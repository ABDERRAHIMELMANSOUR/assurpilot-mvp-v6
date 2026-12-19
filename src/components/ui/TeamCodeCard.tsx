"use client";
// Code d'équipe du jour, on the responsable's dashboard (their team) and on the
// administrator's (every team). The conseillers type it after their password,
// Monday to Saturday 09:00–18:00 Morocco time, except French public holidays. See src/lib/teamCode.ts.
import { useCallback, useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { usePolling } from "@/lib/usePolling";

type View = {
  enabled: boolean;
  /** "approval": conseillers are let in by hand (LoginApprovalsPanel), no code to show. */
  mode?: "approval" | "team_code" | "off";
  window: { timeZone: string; day: string; open: boolean; closedDay: string | null; opensAt: string; closesAt: string };
  teams: Array<{ superviseurId: string; name: string; teamName: string | null; members: number; code: string }>;
};

function spaced(code: string) {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

function dayLabel(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  });
}

export default function TeamCodeCard({ admin = false }: { admin?: boolean }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await fetchJson<View>("/api/team-code"));
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Code d'équipe indisponible."));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // The code changes at midnight and the window opens/closes during the day.
  usePolling(load, 60_000);

  if (error) {
    return (
      <div className="mb-5 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 text-sm text-rose-700">{error}</div>
    );
  }
  if (!view) return <div className="mb-5 h-20 bg-slate-100 rounded-xl animate-pulse" />;
  if (view.mode === "approval") return null;

  const status = !view.enabled
    ? { text: "Désactivé : les conseillers se connectent avec le mot de passe seul", cls: "bg-slate-100 text-slate-600" }
    : view.window.closedDay
      ? { text: `Connexions fermées aujourd'hui (${view.window.closedDay})`, cls: "bg-amber-50 text-amber-700" }
      : view.window.open
        ? { text: "Connexions ouvertes jusqu'à 18:00 (heure du Maroc)", cls: "bg-emerald-50 text-emerald-700" }
        : { text: "Connexions fermées : ouvertes de 09:00 à 18:00 (heure du Maroc), du lundi au samedi", cls: "bg-amber-50 text-amber-700" };

  return (
    <div className="mb-6 rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            {admin ? "Codes d'équipe du jour" : "Code d'équipe du jour"}
          </h2>
          <p className="text-xs text-slate-500">
            {dayLabel(view.window.day)} · à donner à vos conseillers pour leur connexion
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`text-xs font-medium rounded-full px-2.5 py-1 ${status.cls}`}>{status.text}</span>
          <button type="button" onClick={() => setHidden((h) => !h)} className="text-xs text-brand-600 hover:underline">
            {hidden ? "Afficher" : "Masquer"}
          </button>
        </div>
      </div>
      {view.teams.length === 0 ? (
        <p className="px-5 py-4 text-sm text-slate-500">Aucune équipe active.</p>
      ) : (
        <div className={admin ? "grid sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 divide-slate-100" : ""}>
          {view.teams.map((t) => (
            <div key={t.superviseurId} className="px-5 py-4">
              {admin && (
                <p className="text-xs text-slate-500 mb-1 truncate">
                  {t.name}{t.teamName ? ` · ${t.teamName}` : ""}
                </p>
              )}
              <p className="font-mono text-3xl font-semibold tracking-[0.2em] text-slate-900 select-all">
                {hidden ? "••• •••" : spaced(t.code)}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                {t.members} conseiller{t.members > 1 ? "s" : ""} actif{t.members > 1 ? "s" : ""}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
