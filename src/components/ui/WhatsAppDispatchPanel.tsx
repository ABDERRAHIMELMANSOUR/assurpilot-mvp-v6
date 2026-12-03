"use client";
// src/components/ui/WhatsAppDispatchPanel.tsx
//
// Dispatching WhatsApp: who receives the NEW incoming conversations.
//   - admin : the global switch, and every adviser's switch, grouped by coach;
//   - coach : their own switch and their conseillers', one by one or the whole team.
// Independent from the incoming-calls settings. The server checks every change
// (PUT /api/whatsapp/dispatch).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { errorMessage, fetchJson } from "@/lib/fetchJson";

type Row = {
  id: string;
  prenom: string;
  nom: string;
  role: string;
  superviseurId: string | null;
  coach: string | null;
  isActive: boolean;
  lastAssignedAt: string | null;
  conversations: number;
};
type State = { enabled: boolean; canToggleGlobal: boolean; people: Row[] };

function Switch({ on, disabled, onClick, label }: { on: boolean; disabled?: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50 ${on ? "bg-emerald-500" : "bg-slate-300"}`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${on ? "translate-x-4" : "translate-x-0.5"}`} />
    </button>
  );
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

export default function WhatsAppDispatchPanel({ mode }: { mode: "coach" | "admin" }) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await fetchJson<State>("/api/whatsapp/dispatch"));
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Impossible de charger le dispatching."));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function put(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      await fetchJson("/api/whatsapp/dispatch", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch (err) {
      setError(errorMessage(err, "Modification impossible."));
    } finally {
      setBusy(false);
      void load();
    }
  }

  // Groups: one per coach (the coach's own row first), then people without a coach.
  const groups = useMemo(() => {
    const people = state?.people ?? [];
    const coaches = people.filter((p) => p.role === "SUPERVISEUR");
    const out: { key: string; title: string; rows: Row[] }[] = [];
    const used = new Set<string>();
    for (const c of coaches) {
      const rows = [c, ...people.filter((p) => p.role === "CONSEILLER" && p.superviseurId === c.id)];
      rows.forEach((r) => used.add(r.id));
      out.push({ key: c.id, title: `Équipe de ${c.prenom} ${c.nom}`, rows });
    }
    const rest = people.filter((p) => !used.has(p.id));
    if (rest.length) out.push({ key: "__rest", title: mode === "admin" ? "Conseillers sans coach (ou coach hors liste)" : "Mon équipe", rows: rest });
    return out;
  }, [state, mode]);

  const activeCount = state?.people.filter((p) => p.isActive).length ?? 0;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-4">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Dispatching WhatsApp</h1>
          <p className="text-sm text-slate-500 mt-0.5 max-w-2xl">
            Répartition des nouvelles conversations entrantes : le conseiller qui a déjà eu le client en appel s&apos;il est
            activé, sinon tour à tour entre les conseillers activés (celui qui en a reçu une il y a le plus longtemps).
            Personne n&apos;est activé : la conversation va dans « Non attribuées ». Indépendant du réglage des appels.
          </p>
        </div>
        <Link className="btn btn-secondary" href={mode === "admin" ? "/admin/whatsapp" : "/superviseur/whatsapp"}>
          Retour aux conversations
        </Link>
      </div>

      {error && <div className="card p-3 text-sm text-rose-700 bg-rose-50 border-rose-200">{error}</div>}
      {!state && !error && <p className="text-sm text-slate-500">Chargement…</p>}

      {state && (
        <>
          <div className="card p-4 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="font-medium text-slate-900">
                Dispatching {state.enabled ? "activé" : "désactivé"}
              </p>
              <p className="text-xs text-slate-500">
                {state.enabled
                  ? `${activeCount} conseiller${activeCount > 1 ? "s" : ""} activé${activeCount > 1 ? "s" : ""} dans cette liste.`
                  : "Désactivé : chaque nouvelle conversation va au conseiller qui a eu le client en appel, sinon dans « Non attribuées »."}
                {!state.canToggleGlobal && " Seul un administrateur peut changer ce réglage général."}
              </p>
            </div>
            {state.canToggleGlobal && (
              <Switch on={state.enabled} disabled={busy} label="Dispatching WhatsApp" onClick={() => void put({ enabled: !state.enabled })} />
            )}
          </div>

          {groups.map((g) => {
            const allOn = g.rows.every((r) => r.isActive);
            return (
              <div key={g.key} className="card overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap bg-slate-50">
                  <p className="font-medium text-sm text-slate-800">{g.title}</p>
                  <div className="flex gap-2">
                    <button className="btn btn-secondary text-xs" disabled={busy || allOn} onClick={() => void put({ userIds: g.rows.map((r) => r.id), isActive: true })}>
                      Tout activer
                    </button>
                    <button className="btn btn-secondary text-xs" disabled={busy || g.rows.every((r) => !r.isActive)} onClick={() => void put({ userIds: g.rows.map((r) => r.id), isActive: false })}>
                      Tout désactiver
                    </button>
                  </div>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="px-4 py-2 font-medium">Conseiller</th>
                      <th className="px-4 py-2 font-medium">Conversations</th>
                      <th className="px-4 py-2 font-medium">Dernière attribution</th>
                      <th className="px-4 py-2 font-medium text-right">WhatsApp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => (
                      <tr key={r.id} className="border-t border-slate-100">
                        <td className="px-4 py-2">
                          {r.prenom} {r.nom}
                          {r.role === "SUPERVISEUR" && <span className="ml-1.5 text-[11px] text-slate-500">(coach)</span>}
                        </td>
                        <td className="px-4 py-2 tabular-nums">{r.conversations}</td>
                        <td className="px-4 py-2 text-slate-500">{formatDate(r.lastAssignedAt)}</td>
                        <td className="px-4 py-2 text-right">
                          <Switch
                            on={r.isActive}
                            disabled={busy}
                            label={`WhatsApp ${r.prenom} ${r.nom}`}
                            onClick={() => void put({ userIds: [r.id], isActive: !r.isActive })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
          {groups.length === 0 && <p className="text-sm text-slate-500">Aucun conseiller actif.</p>}
        </>
      )}
    </div>
  );
}
