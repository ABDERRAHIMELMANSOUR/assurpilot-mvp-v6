"use client";
// src/components/crm/CrmLeads.tsx — CRM tab "Leads": counters, filters, list, lead fiche.
import { useCallback, useEffect, useMemo, useState } from "react";
import StatCard from "@/components/ui/StatCard";
import SearchSelect from "@/components/ui/SearchSelect";
import CrmLeadPanel from "@/components/crm/CrmLeadPanel";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { PLATFORM_LABELS, PRODUIT_LABELS, WA_STATUS_LABEL, WA_STATUS_TONE } from "@/lib/crm/labels";

type Lead = {
  id: string; createdAt: string; societe: string; produit: string; siteCode: string; site: string; name: string;
  phoneMasked: string; consent: boolean; waStatus: string; calls: number; receivedCount: number; isTest: boolean;
  meta: { campaign: string; form: string; ad: string; platform: string } | null;
  consentCall: boolean | null;
  phoneVerified: string;
};
type Answer = {
  total: number; page: number; pageSize: number; leads: Lead[];
  counters: {
    today: number; todaySante: number; todayAuto: number; todayMeta: number; metaWeek: number; metaCallRate: number | null;
    consentRate: number | null; delivered: number; waiting: number; responseRate: number | null;
  };
  sites: { code: string; label: string; societe: string }[];
  isAdmin: boolean;
  societes: string[];
};

const EMPTY = { societe: "", source: "", site: "", produit: "", from: "", to: "", consent: "", call: "", wa: "", q: "" };
type Filters = typeof EMPTY;

const time = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export default function CrmLeads() {
  const [f, setF] = useState<Filters>(EMPTY);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    return p;
  }, [f]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams(params);
      p.set("page", String(page));
      setData(await fetchJson<Answer>(`/api/crm/leads?${p}`));
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Impossible de charger les leads."));
    } finally {
      setLoading(false);
    }
  }, [params, page]);
  useEffect(() => { void load(); }, [load]);

  // Search typed: applied 400 ms after the last key.
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === q ? x : { ...x, q })), 400);
    return () => clearTimeout(t);
  }, [q]);

  const set = (k: keyof Filters, v: string) => { setPage(1); setF((x) => ({ ...x, [k]: v })); };
  const c = data?.counters;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = Object.values(f).some(Boolean);

  const siteOptions = [
    { value: "", label: "Tous les sites", pinned: true },
    ...(data?.sites ?? []).map((s) => ({ value: s.code, label: s.label || s.code, hint: s.societe })),
  ];
  const statusOptions = [
    { value: "", label: "Tous les statuts WhatsApp", pinned: true },
    ...Object.entries(WA_STATUS_LABEL).map(([value, label]) => ({ value, label })),
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard label="Leads aujourd'hui" value={c ? c.today : "—"} sub={c ? `Santé ${c.todaySante} · Auto ${c.todayAuto} · dont Meta ${c.todayMeta}` : undefined} />
        <StatCard
          label="Leads Meta, 7 jours" value={c ? c.metaWeek : "—"} tone="brand"
          sub={c?.metaCallRate != null ? `${c.metaCallRate} % avec accord d'appel` : "formulaires instantanés"}
        />
        <StatCard label="Consentement WhatsApp" value={c?.consentRate != null ? `${c.consentRate} %` : "—"} sub="leads des sites, 7 derniers jours" tone="indigo" />
        <StatCard label="Bienvenues délivrées" value={c ? c.delivered : "—"} sub={c ? `${c.waiting} en attente du créneau` : undefined} tone="amber" />
        <StatCard label="Taux de réponse" value={c?.responseRate != null ? `${c.responseRate} %` : "—"} sub="réponses / messages délivrés, 7 j" tone="emerald" />
      </div>

      <div className="card">
        <div className="p-4 flex flex-wrap gap-2 items-center border-b border-slate-200">
          {data?.isAdmin && (
            <select className="input w-auto" value={f.societe} onChange={(e) => set("societe", e.target.value)} aria-label="Société">
              <option value="">ALM et CPA</option>
              <option value="ALM">ALM</option>
              <option value="CPA">CPA</option>
            </select>
          )}
          <select className="input w-auto" value={f.source} onChange={(e) => set("source", e.target.value)} aria-label="Source">
            <option value="">Sites et Meta</option>
            <option value="SITE">Sites web</option>
            <option value="META">Meta (formulaires)</option>
          </select>
          <SearchSelect className="w-52" value={f.site} onChange={(v) => set("site", v)} options={siteOptions} active={!!f.site} aria-label="Site" />
          <select className="input w-auto" value={f.produit} onChange={(e) => set("produit", e.target.value)} aria-label="Produit">
            <option value="">Santé et Auto</option>
            <option value="SANTE">Santé</option>
            <option value="AUTO">Auto</option>
            <option value="AUTRE">Non classé</option>
          </select>
          <label className="text-xs text-slate-500 inline-flex items-center gap-1">
            Du <input type="date" className="input w-auto" value={f.from} onChange={(e) => set("from", e.target.value)} />
          </label>
          <label className="text-xs text-slate-500 inline-flex items-center gap-1">
            au <input type="date" className="input w-auto" value={f.to} onChange={(e) => set("to", e.target.value)} />
          </label>
          <select className="input w-auto" value={f.consent} onChange={(e) => set("consent", e.target.value)} aria-label="Consentement">
            <option value="">WhatsApp : tous</option>
            <option value="oui">Accord WhatsApp oui</option>
            <option value="non">Accord WhatsApp non</option>
          </select>
          <select className="input w-auto" value={f.call} onChange={(e) => set("call", e.target.value)} aria-label="Accord d'appel">
            <option value="">Appel : tous</option>
            <option value="oui">Accord d&apos;appel oui</option>
            <option value="non">Ne pas appeler</option>
          </select>
          <SearchSelect className="w-56" value={f.wa} onChange={(v) => set("wa", v)} options={statusOptions} active={!!f.wa} aria-label="Statut WhatsApp" />
          <input className="input w-56" placeholder="Nom, téléphone, e-mail, campagne" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Recherche" />
          {filtered && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setQ(""); setPage(1); setF(EMPTY); }}>
              Effacer les filtres
            </button>
          )}
          <span className="flex-1" />
          {data?.isAdmin && (
            <a className="btn btn-secondary btn-sm" href={`/api/crm/export?${params}`}>
              Exporter (CSV)
            </a>
          )}
        </div>

        {error && <p className="p-4 text-sm text-rose-700">{error}</p>}
        {!data && !error && <div className="p-4 space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-8" />)}</div>}
        {data && data.leads.length === 0 && (
          <div className="empty-state">
            <p className="font-medium text-ink">Aucun lead</p>
            <p>{filtered ? "Aucun lead ne correspond à ces filtres." : "Les leads des sites et des formulaires Meta apparaîtront ici dès leur arrivée."}</p>
          </div>
        )}
        {data && data.leads.length > 0 && (
          <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
            <table className="w-full" style={{ minWidth: 980 }}>
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="table-th">Reçu</th>
                  {data.societes.length > 1 && <th className="table-th">Société</th>}
                  <th className="table-th">Source</th>
                  <th className="table-th">Produit</th>
                  <th className="table-th">Prospect</th>
                  <th className="table-th">Téléphone</th>
                  <th className="table-th">Accords</th>
                  <th className="table-th">WhatsApp</th>
                  <th className="table-th text-right">Appels</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.leads.map((l) => (
                  <tr key={l.id} className="cursor-pointer" onClick={() => setOpen(l.id)}>
                    <td className="table-td whitespace-nowrap tabular">{time(l.createdAt)}</td>
                    {data.societes.length > 1 && <td className="table-td">{l.societe}</td>}
                    <td className="table-td max-w-[16rem]">
                      {l.meta ? (
                        <>
                          <span className="badge badge-blue">Meta{l.meta.platform && PLATFORM_LABELS[l.meta.platform] ? ` · ${PLATFORM_LABELS[l.meta.platform]}` : ""}</span>
                          <span className="block text-[11px] text-slate-500 truncate" title={l.meta.campaign || l.meta.form}>{l.meta.campaign || l.meta.form || "Formulaire Meta"}</span>
                        </>
                      ) : (
                        l.site || l.siteCode
                      )}
                    </td>
                    <td className="table-td">{PRODUIT_LABELS[l.produit] ?? l.produit}</td>
                    <td className="table-td">
                      <span className="font-medium text-ink">{l.name}</span>
                      {l.isTest && <span className="badge badge-gray ml-1.5">TEST</span>}
                      {l.receivedCount > 1 && <span className="block text-[11px] text-slate-400">{l.receivedCount} envois ce jour</span>}
                    </td>
                    <td className="table-td whitespace-nowrap tabular">{l.phoneMasked}</td>
                    <td className="table-td">
                      <div className="flex flex-wrap gap-1">
                        {l.consentCall !== null && (
                          l.consentCall
                            ? <span className="badge badge-green">Appel oui</span>
                            : <span className="badge badge-red">Ne pas appeler</span>
                        )}
                        {l.consentCall === null && (l.consent ? <span className="badge badge-green">WhatsApp oui</span> : <span className="badge badge-gray">WhatsApp non</span>)}
                        {l.phoneVerified === "VERIFIE" && <span className="badge badge-blue">SMS vérifié</span>}
                      </div>
                    </td>
                    <td className="table-td">
                      <span className={`badge ${WA_STATUS_TONE[l.waStatus] ?? "badge-gray"}`}>{WA_STATUS_LABEL[l.waStatus] ?? l.waStatus}</span>
                    </td>
                    <td className="table-td text-right tabular">{l.calls || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between p-3 border-t border-slate-200 text-sm text-slate-500">
            <span>{data.total} leads</span>
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédent</button>
              <span className="tabular">{page} / {pages}</span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Suivant</button>
            </div>
          </div>
        )}
      </div>

      {open && (
        <CrmLeadPanel
          id={open}
          isAdmin={!!data?.isAdmin}
          onClose={() => setOpen(null)}
          onDeleted={() => { setOpen(null); void load(); }}
        />
      )}
    </div>
  );
}
