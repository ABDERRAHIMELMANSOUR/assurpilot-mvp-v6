"use client";
// src/components/crm/CrmStats.tsx — CRM tab "Statistiques": leads per day (30 days), per site and
// per product with consent and answer rates, WhatsApp funnel (7 days), receipts of the last 24 h.
import { useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { PRODUIT_LABELS } from "@/lib/crm/labels";

type Stats = {
  days: { day: string; n: number }[];
  sites: { siteCode: string; site: string; societe: string; n: number; consent: number | null; response: number | null }[];
  products: { produit: string; n: number; consent: number | null; response: number | null }[];
  funnel: { received: number; eligible: number; sent: number; delivered: number; read: number; replied: number; stop: number };
  receipts: Record<string, number>;
};

const pct = (n: number | null) => (n === null ? "—" : `${n} %`);
const short = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const RECEIPT_LABEL: Record<string, string> = {
  CREE: "Créés", DOUBLON: "Doublons", SIGNATURE: "Signature refusée", CHAMPS: "Champs refusés", DEBIT: "Trop de requêtes", DESACTIVE: "Entrée coupée", ERREUR: "Erreurs",
};

export default function CrmStats() {
  const [s, setS] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { fetchJson<Stats>("/api/crm/stats").then(setS, (e) => setError(errorMessage(e, "Statistiques indisponibles."))); }, []);

  if (error) return <p className="text-sm text-rose-700">{error}</p>;
  if (!s) return <div className="skeleton h-64" />;
  const max = Math.max(1, ...s.days.map((d) => d.n));
  const total = s.days.reduce((a, d) => a + d.n, 0);
  const steps: [string, number][] = [
    ["Leads reçus", s.funnel.received], ["Avec consentement (mobile)", s.funnel.eligible], ["Bienvenue envoyée", s.funnel.sent],
    ["Délivrée", s.funnel.delivered], ["Lue", s.funnel.read], ["A répondu", s.funnel.replied],
  ];

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="font-semibold text-ink">Leads par jour</h2>
          <span className="text-sm text-slate-500">{total} sur 30 jours (hors TEST)</span>
        </div>
        <div className="flex items-end gap-1 h-40" role="img" aria-label="Leads par jour sur 30 jours">
          {s.days.map((d) => (
            <div key={d.day} className="flex-1 flex flex-col items-center justify-end h-full group" title={`${short(d.day)} : ${d.n}`}>
              <span className="text-[10px] text-slate-500 opacity-0 group-hover:opacity-100 tabular">{d.n}</span>
              <div className="w-full rounded-t bg-brand-500" style={{ height: `${(d.n / max) * 100}%`, minHeight: d.n ? 2 : 0 }} />
            </div>
          ))}
        </div>
        <div className="flex justify-between text-[11px] text-slate-400 mt-1 tabular">
          <span>{short(s.days[0].day)}</span><span>{short(s.days[s.days.length - 1].day)}</span>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="card overflow-x-auto">
          <div className="card-header"><h2 className="font-semibold text-ink">Par site (30 jours)</h2></div>
          <table className="w-full">
            <thead><tr className="border-b border-slate-200">
              <th className="table-th">Site</th><th className="table-th text-right">Leads</th>
              <th className="table-th text-right">Consentement</th><th className="table-th text-right">Réponse</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {s.sites.length === 0 && <tr><td className="table-td text-slate-500" colSpan={4}>Aucun lead.</td></tr>}
              {s.sites.map((r) => (
                <tr key={r.siteCode}>
                  <td className="table-td">{r.site || r.siteCode} <span className="text-xs text-slate-400">{r.societe}</span></td>
                  <td className="table-td text-right tabular">{r.n}</td>
                  <td className="table-td text-right tabular">{pct(r.consent)}</td>
                  <td className="table-td text-right tabular">{pct(r.response)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card overflow-x-auto">
          <div className="card-header"><h2 className="font-semibold text-ink">Par produit (30 jours)</h2></div>
          <table className="w-full">
            <thead><tr className="border-b border-slate-200">
              <th className="table-th">Produit</th><th className="table-th text-right">Leads</th>
              <th className="table-th text-right">Consentement</th><th className="table-th text-right">Réponse</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {s.products.length === 0 && <tr><td className="table-td text-slate-500" colSpan={4}>Aucun lead.</td></tr>}
              {s.products.map((r) => (
                <tr key={r.produit}>
                  <td className="table-td">{PRODUIT_LABELS[r.produit] ?? r.produit}</td>
                  <td className="table-td text-right tabular">{r.n}</td>
                  <td className="table-td text-right tabular">{pct(r.consent)}</td>
                  <td className="table-td text-right tabular">{pct(r.response)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="card p-5">
          <h2 className="font-semibold text-ink mb-3">Message de bienvenue (7 jours)</h2>
          <div className="space-y-2">
            {steps.map(([label, n]) => (
              <div key={label} className="text-sm">
                <div className="flex justify-between"><span className="text-slate-600">{label}</span><span className="tabular text-ink">{n}</span></div>
                <div className="h-1.5 bg-slate-100 rounded mt-1"><div className="h-full bg-brand-500 rounded" style={{ width: `${s.funnel.received ? (n / s.funnel.received) * 100 : 0}%` }} /></div>
              </div>
            ))}
            <p className="text-xs text-slate-500 pt-1">STOP reçus : {s.funnel.stop}</p>
          </div>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-ink mb-3">Réceptions des sites (24 h)</h2>
          {Object.keys(s.receipts).length === 0 && <p className="text-sm text-slate-500">Aucune requête reçue.</p>}
          {Object.entries(s.receipts).map(([k, n]) => (
            <div key={k} className="flex justify-between text-sm py-1">
              <span className={k === "CREE" || k === "DOUBLON" ? "text-slate-600" : "text-rose-700"}>{RECEIPT_LABEL[k] ?? k}</span>
              <span className="tabular">{n}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
