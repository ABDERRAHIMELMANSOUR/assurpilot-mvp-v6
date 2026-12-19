"use client";
// Accès à l'historique des appels : quels comptes (responsables) peuvent lire tout
// l'historique, sur quel périmètre, et le journal des consultations et exports.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { errorMessage, fetchJson } from "@/lib/fetchJson";

type Scope = "ALL" | "ALM" | "CPA";
type UserRow = {
  userId: string; nom: string; prenom: string; email: string; role: string;
  isActive: boolean; teamName: string | null; scope: Scope | null; updatedAt: string | null;
};
type LogRow = {
  id: string; createdAt: string; action: string; actorName: string; actorRole: string;
  scope: string; details: Record<string, unknown> | null; rowCount: number | null;
};

const SCOPE_LABEL: Record<string, string> = { ALL: "ALM + CPA", ALM: "ALM", CPA: "CPA", "": "—" };
const ACTION_LABEL: Record<string, { label: string; cls: string }> = {
  VIEW: { label: "Consultation", cls: "badge-blue" },
  EXPORT: { label: "Export CSV", cls: "badge-amber" },
  GRANT: { label: "Accès donné", cls: "badge-green" },
  REVOKE: { label: "Accès retiré", cls: "badge-red" },
};
const ROLE_LABEL: Record<string, string> = { SUPERVISEUR: "Coach", CONSEILLER: "Conseiller" };

function fmt(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) + " " +
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function describe(row: LogRow): string {
  const d = row.details ?? {};
  if (row.action === "GRANT" || row.action === "REVOKE") return String(d.name ?? "");
  const parts: string[] = [];
  if (d.dateFrom || d.dateTo) parts.push(`${d.dateFrom ?? "…"} → ${d.dateTo ?? "…"}`);
  for (const k of ["entity", "lineType", "statut", "resultat", "q"]) if (d[k]) parts.push(`${k}=${d[k]}`);
  if (d.userId) parts.push("conseiller filtré");
  if (d.teamId) parts.push("équipe filtrée");
  return parts.join(" · ") || "Tout l'historique";
}

export default function HistoriqueAccesPage() {
  const toast = useToast();
  // The toast API is a new object on each render: read it through a ref so `load` stays stable.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [users, setUsers] = useState<UserRow[]>([]);
  const [log, setLog] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [role, setRole] = useState("CONSEILLER");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      const [u, l] = await Promise.all([
        fetchJson<{ users: UserRow[] }>("/api/admin/history-access"),
        fetchJson<{ entries: LogRow[] }>("/api/admin/history-access/log?limit=100"),
      ]);
      setUsers(u.users);
      setLog(l.entries);
    } catch (e) {
      toastRef.current.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function change(userId: string, scope: Scope | null) {
    setSaving(userId);
    try {
      await fetchJson("/api/admin/history-access", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, scope }),
      });
      toast.success(scope ? `Accès à l'historique : ${SCOPE_LABEL[scope]}` : "Accès à l'historique retiré");
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(null);
    }
  }

  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    return users.filter((u) =>
      (role === "GRANTED" ? !!u.scope : !role || u.role === role) &&
      (!s || `${u.prenom} ${u.nom} ${u.email} ${u.teamName ?? ""}`.toLowerCase().includes(s))
    );
  }, [users, role, search]);
  const granted = users.filter((u) => u.scope).length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="page-title">Accès à l&apos;historique des appels</h1>
        <p className="page-subtitle">
          Les comptes choisis ici voient tous les mois d&apos;appels de leur périmètre (page « Historique des appels »),
          en lecture seule, avec export CSV. Chaque consultation et chaque export sont journalisés.
          Les administrateurs y ont toujours accès. Les coachs n&apos;y ont pas accès : ils voient tout
          l&apos;historique de leur propre équipe dans leur vue d&apos;ensemble (période « Tout »).
        </p>
      </div>

      <div className="card overflow-hidden">
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100">
          <select className="input w-auto" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="CONSEILLER">Tous les conseillers</option>
            <option value="GRANTED">Avec accès ({granted})</option>
          </select>
          <input className="input w-64" placeholder="Rechercher un nom, une équipe…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-400">Chargement…</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="table-th">Compte</th>
                <th className="table-th">Rôle</th>
                <th className="table-th">Équipe</th>
                <th className="table-th">Accès historique</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.userId} className="border-t border-slate-100">
                  <td className="table-td">
                    <p className="font-medium text-slate-900">{u.prenom} {u.nom}{!u.isActive && <span className="text-slate-400"> (inactif)</span>}</p>
                    <p className="text-xs text-slate-400">{u.email}</p>
                  </td>
                  <td className="table-td">{ROLE_LABEL[u.role] ?? u.role}</td>
                  <td className="table-td">{u.teamName ?? "—"}</td>
                  <td className="table-td">
                    <select className="input w-auto" disabled={saving === u.userId} value={u.scope ?? ""}
                      onChange={(e) => change(u.userId, (e.target.value || null) as Scope | null)}>
                      <option value="">Aucun accès</option>
                      <option value="ALL">ALM + CPA</option>
                      <option value="ALM">ALM uniquement</option>
                      <option value="CPA">CPA uniquement</option>
                    </select>
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={4} className="table-td text-center text-slate-400 py-8">Aucun compte.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="p-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">Journal (100 dernières entrées)</h2>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="table-th">Date</th>
              <th className="table-th">Action</th>
              <th className="table-th">Par</th>
              <th className="table-th">Périmètre</th>
              <th className="table-th">Détail</th>
              <th className="table-th text-right">Lignes</th>
            </tr>
          </thead>
          <tbody>
            {log.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="table-td whitespace-nowrap">{fmt(r.createdAt)}</td>
                <td className="table-td"><span className={`badge text-xs ${ACTION_LABEL[r.action]?.cls ?? "badge-gray"}`}>{ACTION_LABEL[r.action]?.label ?? r.action}</span></td>
                <td className="table-td">{r.actorName || "—"}</td>
                <td className="table-td">{SCOPE_LABEL[r.scope] ?? r.scope}</td>
                <td className="table-td text-slate-600">{describe(r)}</td>
                <td className="table-td text-right">{r.rowCount?.toLocaleString("fr-FR") ?? ""}</td>
              </tr>
            ))}
            {!loading && log.length === 0 && (
              <tr><td colSpan={6} className="table-td text-center text-slate-400 py-8">Aucune entrée pour l&apos;instant.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
