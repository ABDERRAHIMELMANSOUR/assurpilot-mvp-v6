"use client";
// Historique des appels — lecture seule, tous les mois en base, dans le périmètre
// (ALM, CPA ou les deux) attribué par un administrateur. Chaque recherche et chaque
// export sont journalisés côté serveur.
import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import SearchSelect from "@/components/ui/SearchSelect";

type Options = {
  scope: "ALL" | "ALM" | "CPA";
  scopeLabel: string;
  entities: string[];
  teams: { id: string; nom: string }[];
  users: { id: string; name: string; role: string; isActive: boolean; teamName: string | null }[];
  results: { value: string; label: string }[];
};

type Row = {
  id: string;
  callerNumber: string;
  startedAt: string;
  durationSeconds: number;
  statut: string;
  isManual: boolean;
  line: string;
  adviser: string;
  team: string;
  entity: string;
  resultat: string | null;
  notes: string | null;
};

type Page = { total: number; answered: number; page: number; pageSize: number; calls: Row[] };

type Filters = {
  month: string; // YYYY-MM, or "" for custom dates
  dateFrom: string;
  dateTo: string;
  entity: string;
  lineType: string;
  teamId: string;
  userId: string;
  statut: string;
  resultat: string;
  q: string;
  sort: string;
};

const STATUT: Record<string, { label: string; cls: string }> = {
  REPONDU: { label: "Répondu", cls: "badge-green" },
  MANQUE: { label: "Manqué", cls: "badge-red" },
  EN_COURS: { label: "En cours", cls: "badge-yellow" },
};

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** First and last day of a YYYY-MM month, as YYYY-MM-DD. */
function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

function toQuery(f: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (f.month) {
    const b = monthBounds(f.month);
    p.set("dateFrom", b.from);
    p.set("dateTo", b.to);
  } else {
    if (f.dateFrom) p.set("dateFrom", f.dateFrom);
    if (f.dateTo) p.set("dateTo", f.dateTo);
  }
  for (const key of ["entity", "lineType", "teamId", "userId", "statut", "resultat", "q", "sort"] as const) {
    if (f[key]) p.set(key, f[key]);
  }
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return (
    d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) +
    " " +
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
  );
}

function fmtDuration(s: number): string {
  if (!s) return "0:00";
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function HistoriquePage() {
  const [options, setOptions] = useState<Options | null>(null);
  const [filters, setFilters] = useState<Filters>({
    month: currentMonth(), dateFrom: "", dateTo: "", entity: "", lineType: "", teamId: "",
    userId: "", statut: "", resultat: "", q: "", sort: "",
  });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    fetchJson<Options>("/api/history/options").then(setOptions).catch((e) => setError(errorMessage(e)));
  }, []);

  const query = useMemo(() => toQuery(filters), [filters]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await fetchJson<Page>(`/api/history/calls?${query}&page=${page}&pageSize=50`));
    } catch (e) {
      setError(errorMessage(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [query, page]);

  // A short pause so typing a number does not fire (and journal) one search per key.
  useEffect(() => {
    const t = setTimeout(load, 350);
    return () => clearTimeout(t);
  }, [load]);

  function set<K extends keyof Filters>(key: K, value: Filters[K]) {
    setPage(1);
    setFilters((f) => ({ ...f, [key]: value }));
  }

  async function exportCsv() {
    setExporting(true);
    setError("");
    try {
      const res = await fetch(`/api/history/export?${query}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "L'export a échoué.");
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "historique-appels.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setExporting(false);
    }
  }

  const resultLabel = useMemo(() => new Map((options?.results ?? []).map((r) => [r.value, r.label])), [options]);
  const users = useMemo(
    () => (options?.users ?? []).filter((u) => !filters.entity || (u.teamName ?? "").toUpperCase().includes(filters.entity)),
    [options, filters.entity]
  );
  const teams = useMemo(
    () => (options?.teams ?? []).filter((t) => !filters.entity || t.nom.toUpperCase().includes(filters.entity)),
    [options, filters.entity]
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">Historique des appels</h1>
          <p className="page-subtitle">
            Tous les mois enregistrés, en lecture seule
            {options && <> · Périmètre : <span className="font-medium text-slate-700">{options.scopeLabel}</span></>}
          </p>
        </div>
        <button className="btn btn-secondary text-xs" onClick={exportCsv} disabled={exporting || !data?.total}>
          {exporting ? "Export…" : "Exporter en CSV"}
        </button>
      </div>

      <div className="card p-4 mb-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        <label className="text-xs text-slate-500">
          Mois
          <input type="month" className="input mt-1" value={filters.month}
            onChange={(e) => { setPage(1); setFilters((f) => ({ ...f, month: e.target.value, dateFrom: "", dateTo: "" })); }} />
        </label>
        <label className="text-xs text-slate-500">
          Du
          <input type="date" className="input mt-1" value={filters.dateFrom}
            onChange={(e) => { setPage(1); setFilters((f) => ({ ...f, month: "", dateFrom: e.target.value })); }} />
        </label>
        <label className="text-xs text-slate-500">
          Au
          <input type="date" className="input mt-1" value={filters.dateTo}
            onChange={(e) => { setPage(1); setFilters((f) => ({ ...f, month: "", dateTo: e.target.value })); }} />
        </label>
        <label className="text-xs text-slate-500">
          Agence
          <select className="input mt-1" value={filters.entity}
            onChange={(e) => { setPage(1); setFilters((f) => ({ ...f, entity: e.target.value, teamId: "", userId: "" })); }}>
            {(options?.entities.length ?? 0) > 1 && <option value="">ALM + CPA</option>}
            {options?.entities.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Pôle
          <select className="input mt-1" value={filters.lineType} onChange={(e) => set("lineType", e.target.value)}>
            <option value="">Auto + Santé</option>
            <option value="AUTO">Auto</option>
            <option value="SANTE">Santé</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Équipe
          <SearchSelect
            className="mt-1"
            aria-label="Équipe"
            searchPlaceholder="Rechercher une équipe…"
            value={filters.teamId}
            onChange={(v) => set("teamId", v)}
            active={!!filters.teamId}
            options={[
              { value: "", label: "Toutes", pinned: true },
              ...teams.map((t) => ({ value: t.id, label: t.nom })),
            ]}
          />
        </label>
        <label className="text-xs text-slate-500">
          Conseiller
          <SearchSelect
            className="mt-1"
            aria-label="Conseiller"
            searchPlaceholder="Rechercher un conseiller…"
            value={filters.userId}
            onChange={(v) => set("userId", v)}
            active={!!filters.userId}
            options={[
              { value: "", label: "Tous", pinned: true },
              ...users.map((u) => ({
                value: u.id,
                label: u.name,
                hint: [u.role === "SUPERVISEUR" ? "(coach)" : "", u.isActive ? "" : "(inactif)"].filter(Boolean).join(" ") || undefined,
              })),
            ]}
          />
        </label>
        <label className="text-xs text-slate-500">
          Statut
          <select className="input mt-1" value={filters.statut} onChange={(e) => set("statut", e.target.value)}>
            <option value="">Tous</option>
            <option value="REPONDU">Répondu</option>
            <option value="MANQUE">Manqué</option>
            <option value="EN_COURS">En cours</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Résultat
          <SearchSelect
            className="mt-1"
            aria-label="Résultat"
            searchPlaceholder="Rechercher un résultat…"
            value={filters.resultat}
            onChange={(v) => set("resultat", v)}
            active={!!filters.resultat}
            options={[
              { value: "", label: "Tous", pinned: true },
              { value: "A_QUALIFIER", label: "À qualifier", pinned: true },
              ...(options?.results ?? []).map((r) => ({ value: r.value, label: r.label })),
            ]}
          />
        </label>
        <label className="text-xs text-slate-500">
          Numéro client
          <input className="input mt-1" placeholder="06…" value={filters.q} onChange={(e) => set("q", e.target.value)} />
        </label>
        <label className="text-xs text-slate-500">
          Tri
          <select className="input mt-1" value={filters.sort} onChange={(e) => set("sort", e.target.value)}>
            <option value="">Plus récents</option>
            <option value="date_asc">Plus anciens</option>
            <option value="duration_desc">Plus longs</option>
            <option value="duration_asc">Plus courts</option>
          </select>
        </label>
        <div className="flex items-end">
          <button className="btn btn-secondary text-xs w-full" onClick={() => { setPage(1); setFilters({
            month: "", dateFrom: "", dateTo: "", entity: "", lineType: "", teamId: "", userId: "", statut: "", resultat: "", q: "", sort: "",
          }); }}>
            Tout l&apos;historique
          </button>
        </div>
      </div>

      {error && <div className="card p-3 mb-4 text-sm text-rose-700 bg-rose-50 border-rose-200">{error}</div>}

      {data && (
        <div className="mb-3 text-sm text-slate-600">
          <span className="font-semibold text-slate-900">{data.total.toLocaleString("fr-FR")}</span> appels
          {" · "}{data.answered.toLocaleString("fr-FR")} répondus
          {data.total > 0 && <> ({Math.round((data.answered / data.total) * 100)} %)</>}
        </div>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="table-th">Date</th>
              <th className="table-th">Numéro client</th>
              <th className="table-th">Statut</th>
              <th className="table-th">Durée</th>
              <th className="table-th">Agence</th>
              <th className="table-th">Équipe</th>
              <th className="table-th">Conseiller</th>
              <th className="table-th">Ligne</th>
              <th className="table-th">Résultat</th>
            </tr>
          </thead>
          <tbody className={loading ? "opacity-50" : ""}>
            {data?.calls.map((c) => (
              <tr key={c.id} className="border-t border-slate-100">
                <td className="table-td whitespace-nowrap">{fmtDate(c.startedAt)}</td>
                <td className="table-td font-mono">{c.callerNumber || "—"}</td>
                <td className="table-td">
                  <span className={`badge text-xs ${STATUT[c.statut]?.cls ?? "badge-gray"}`}>{STATUT[c.statut]?.label ?? c.statut}</span>
                </td>
                <td className="table-td">{fmtDuration(c.durationSeconds)}</td>
                <td className="table-td">{c.entity || "—"}</td>
                <td className="table-td">{c.team || "—"}</td>
                <td className="table-td">{c.adviser || "—"}</td>
                <td className="table-td">{c.line || "—"}</td>
                <td className="table-td" title={c.notes ?? undefined}>
                  {c.resultat ? resultLabel.get(c.resultat) ?? c.resultat : <span className="text-slate-400">À qualifier</span>}
                </td>
              </tr>
            ))}
            {!loading && data && data.calls.length === 0 && (
              <tr><td colSpan={9} className="table-td text-center text-slate-400 py-10">Aucun appel pour ces filtres.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {data && pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <button className="btn btn-secondary text-xs" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Précédent</button>
          <span className="text-slate-500">Page {page} / {pages}</span>
          <button className="btn btn-secondary text-xs" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>Suivant</button>
        </div>
      )}
    </div>
  );
}
