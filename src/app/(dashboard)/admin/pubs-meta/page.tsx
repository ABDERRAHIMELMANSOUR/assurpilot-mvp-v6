"use client";

// Real results of the Meta "click to WhatsApp" ads: conversations that reached
// AssurPilot per campaign and per ad, beside what Ads Manager counts, with the
// cost per conversation. The figures come from src/lib/metaAdsReport.ts.
import { Fragment, useCallback, useEffect, useState } from "react";
import StatCard from "@/components/ui/StatCard";
import { errorMessage, fetchJson } from "@/lib/fetchJson";

type Counts = {
  spend: number | null;
  clicks: number | null;
  metaConversations: number | null;
  conversations: number;
  withClickId: number;
  interesse: number;
  curieux: number;
  pasInteresse: number;
};
type AdLine = Counts & { adId: string | null; adName: string; numbers: string[] };
type CampaignLine = Counts & { campaignId: string | null; campaignName: string; ads: AdLine[] };
type Report = {
  since: string;
  until: string;
  meta: { configured: boolean; error: string | null };
  totals: Counts;
  campaigns: CampaignLine[];
};

function day(offset: number): string {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
}

const euro = (n: number | null) => (n === null ? "—" : n.toLocaleString("fr-FR", { style: "currency", currency: "EUR" }));
const count = (n: number | null) => (n === null ? "—" : String(n));
const costPer = (spend: number | null, n: number) => (spend === null || n === 0 ? "—" : euro(spend / n));

const PRESETS = [
  { label: "Aujourd'hui", since: () => day(0) },
  { label: "7 derniers jours", since: () => day(-6) },
  { label: "30 derniers jours", since: () => day(-29) },
];

const INPUT =
  "px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-brand-400";

function Row({ c, name, sub, strong }: { c: Counts; name: string; sub?: string; strong?: boolean }) {
  return (
    <>
      <td className="table-td">
        <span className={strong ? "font-semibold text-slate-800" : "text-slate-700"}>{name}</span>
        {sub && <span className="block text-[11px] text-slate-400">{sub}</span>}
      </td>
      <td className="table-td text-right">{euro(c.spend)}</td>
      <td className="table-td text-right">{count(c.clicks)}</td>
      <td className="table-td text-right font-semibold text-emerald-700">{c.conversations}</td>
      <td className="table-td text-right text-slate-500">{count(c.metaConversations)}</td>
      <td className="table-td text-right">{costPer(c.spend, c.conversations)}</td>
      <td className="table-td text-right">{c.interesse}</td>
      <td className="table-td text-right">{costPer(c.spend, c.interesse)}</td>
    </>
  );
}

export default function PubsMetaPage() {
  const [since, setSince] = useState(day(-6));
  const [until, setUntil] = useState(day(0));
  const [report, setReport] = useState<Report | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!since || !until) return;
    setLoading(true);
    setError("");
    try {
      setReport(await fetchJson<Report>(`/api/admin/pubs-meta?since=${since}&until=${until}`));
    } catch (err) {
      setReport(null);
      setError(errorMessage(err, "Impossible de charger le rapport."));
    } finally {
      setLoading(false);
    }
  }, [since, until]);

  useEffect(() => { load(); }, [load]);

  const t = report?.totals;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto">
      <div className="mb-5">
        <h1 className="page-title">Pubs Meta WhatsApp</h1>
        <p className="page-subtitle">
          Conversations réellement reçues depuis chaque pub, à côté de ce que compte le Gestionnaire de publicités.
        </p>
      </div>

      <div className="card p-4 mb-5 flex flex-wrap items-end gap-x-5 gap-y-3">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">Période</p>
          <div className="flex gap-1 bg-slate-100 rounded-lg p-0.5">
            {PRESETS.map((p) => {
              const active = since === p.since() && until === day(0);
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => { setSince(p.since()); setUntil(day(0)); }}
                  className={`px-3 py-1 rounded-md text-xs font-medium ${active ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
        <label className="text-xs text-slate-500">
          Du
          <input type="date" className={`${INPUT} ml-1`} value={since} max={until} onChange={(e) => setSince(e.target.value)} />
        </label>
        <label className="text-xs text-slate-500">
          au
          <input type="date" className={`${INPUT} ml-1`} value={until} min={since} onChange={(e) => setUntil(e.target.value)} />
        </label>
      </div>

      {error && <div className="card p-4 mb-5 text-sm text-rose-700">{error}</div>}

      {report && !report.meta.configured && (
        <div className="card p-4 mb-5 text-xs text-amber-800 bg-amber-50">
          Dépenses et clics Meta non affichés : ajoutez META_ADS_ACCOUNT_ID (et un jeton avec ads_read, META_ADS_ACCESS_TOKEN) dans Vercel.
        </div>
      )}
      {report?.meta.error && (
        <div className="card p-4 mb-5 text-xs text-amber-800 bg-amber-50">Meta n&apos;a pas répondu : {report.meta.error}</div>
      )}

      {t && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
          <StatCard label="Conversations reçues des pubs" value={t.conversations} tone="emerald" sub={`dont ${t.withClickId} visibles par Meta`} />
          <StatCard label="Comptées par Meta" value={count(t.metaConversations)} tone="slate" sub="Gestionnaire de publicités" />
          <StatCard label="Dépensé" value={euro(t.spend)} tone="brand" sub={`Coût réel par conversation : ${costPer(t.spend, t.conversations)}`} />
          <StatCard label="Intéressés" value={t.interesse} tone="indigo" sub={`Coût par intéressé : ${costPer(t.spend, t.interesse)}`} />
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full" style={{ minWidth: "860px" }}>
            <thead className="bg-slate-50/70 border-b border-slate-100">
              <tr>
                <th className="table-th">Campagne / pub</th>
                <th className="table-th text-right">Dépensé</th>
                <th className="table-th text-right">Clics</th>
                <th className="table-th text-right">Conversations reçues</th>
                <th className="table-th text-right">Comptées par Meta</th>
                <th className="table-th text-right">Coût / conversation</th>
                <th className="table-th text-right">Intéressés</th>
                <th className="table-th text-right">Coût / intéressé</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !report && (
                <tr><td colSpan={8} className="table-td text-center text-slate-400">Chargement…</td></tr>
              )}
              {report && report.campaigns.length === 0 && (
                <tr><td colSpan={8} className="table-td text-center text-slate-400">Aucune conversation ni dépense sur la période.</td></tr>
              )}
              {report?.campaigns.map((camp) => {
                const key = camp.campaignId ?? camp.campaignName;
                return (
                  <Fragment key={key}>
                    <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))}>
                      <Row c={camp} name={`${open[key] ? "▾" : "▸"} ${camp.campaignName}`} sub={`${camp.ads.length} pub${camp.ads.length > 1 ? "s" : ""}`} strong />
                    </tr>
                    {open[key] &&
                      camp.ads.map((ad) => (
                        <tr key={ad.adId ?? "none"} className="bg-slate-50/40">
                          <Row c={ad} name={`   ${ad.adName}`} sub={ad.numbers.join(", ") || undefined} />
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-xs text-slate-400 mt-3">
        « Conversations reçues » : clients dont le premier message vient d&apos;une pub (pub transmise par Meta, ou message pré-rempli de la pub).
        Meta ne compte que celles pour lesquelles WhatsApp lui transmet l&apos;identifiant de clic, ce qui n&apos;arrive presque jamais pour les clics depuis Facebook.
      </p>
    </div>
  );
}
