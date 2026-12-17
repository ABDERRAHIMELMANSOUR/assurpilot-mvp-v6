"use client";
// src/components/crm/CrmUpcoming.tsx — CRM tab "À venir": fêtes and birthdays of the next 30 days,
// with who will get a message and why the others will not.
import { useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { PRODUIT_LABELS } from "@/lib/crm/labels";

type Upcoming = {
  from: string; to: string;
  fetes: { day: string; label: string; recipients: number }[];
  birthdays: { id: string; name: string; societe: string; produit: string; day: string; blocked: string | null; sameDayFete: string | null }[];
  switches: { fetes: boolean; birthdays: boolean };
  cpaNote: boolean;
};

const day = (ymd: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${ymd}T12:00:00Z`));

export default function CrmUpcoming() {
  const [u, setU] = useState<Upcoming | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { fetchJson<Upcoming>("/api/crm/upcoming").then(setU, (e) => setError(errorMessage(e, "Données indisponibles."))); }, []);

  if (error) return <p className="text-sm text-rose-700">{error}</p>;
  if (!u) return <div className="skeleton h-48" />;
  const off = (on: boolean) => (on ? null : <span className="badge badge-yellow ml-2">Envois désactivés</span>);

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-500">
        Messages prévus à 10 h (heure de Paris), du lundi au samedi : une fête qui tombe un dimanche part le samedi, un anniversaire du
        dimanche part le lundi. Au plus un message automatique par jour et par personne : le jour d&apos;une fête, l&apos;anniversaire passe
        en premier.{u.cpaNote ? " Les leads CPA ne reçoivent rien tant que CPA n'a pas de numéro WhatsApp." : ""}
      </p>
      <div className="card">
        <div className="card-header"><h2 className="font-semibold text-ink">Fêtes{off(u.switches.fetes)}</h2></div>
        <div className="p-5 space-y-1">
          {u.fetes.length === 0 && <p className="text-sm text-slate-500">Aucune fête dans les 30 prochains jours.</p>}
          {u.fetes.map((f) => (
            <div key={f.day} className="flex justify-between text-sm">
              <span><span className="font-medium text-ink">{f.label}</span> · {day(f.day)}</span>
              <span className="text-slate-600 tabular">{f.recipients} destinataire{f.recipients > 1 ? "s" : ""} possible{f.recipients > 1 ? "s" : ""}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="card overflow-x-auto">
        <div className="card-header"><h2 className="font-semibold text-ink">Anniversaires ({u.birthdays.length}){off(u.switches.birthdays)}</h2></div>
        {u.birthdays.length === 0 && <p className="p-5 text-sm text-slate-500">Aucun anniversaire connu dans les 30 prochains jours.</p>}
        {u.birthdays.length > 0 && (
          <table className="w-full" style={{ minWidth: 600 }}>
            <thead><tr className="border-b border-slate-200">
              <th className="table-th">Jour d&apos;envoi</th><th className="table-th">Prospect</th><th className="table-th">Société</th>
              <th className="table-th">Produit</th><th className="table-th">Message</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {u.birthdays.map((b) => (
                <tr key={`${b.id}-${b.day}`}>
                  <td className="table-td whitespace-nowrap">{day(b.day)}</td>
                  <td className="table-td font-medium text-ink">{b.name}</td>
                  <td className="table-td">{b.societe}</td>
                  <td className="table-td">{PRODUIT_LABELS[b.produit] ?? b.produit}</td>
                  <td className="table-td">
                    {b.blocked ? <span className="text-slate-500">Non : {b.blocked}</span> : <span className="badge badge-green">Prévu</span>}
                    {!b.blocked && b.sameDayFete && <span className="block text-xs text-slate-500">remplace le message {b.sameDayFete}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
