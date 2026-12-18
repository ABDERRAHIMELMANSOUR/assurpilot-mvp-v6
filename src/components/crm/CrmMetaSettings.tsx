"use client";
// src/components/crm/CrmMetaSettings.tsx — CRM > Réglages, block "Leads Meta" (administrator):
// state of the Meta Lead Ads import, webhook URL to give Meta, last run, import buttons.
// API: /api/crm/meta. Nothing here sends anything to the prospects.
import { useCallback, useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";

type Report = { at: string; since: string; forms: number; read: number; created: number; merged: number; already: number; deleted: number; errors: string[]; manual?: boolean };
type State = {
  configured: boolean; disabled: boolean; pageId: string; societe: string; hasToken: boolean; ownToken: boolean; hasVerifyToken: boolean; hasAppSecret: boolean;
  webhookUrl: string; last: Report | null; stored: number; last24h: number;
  realtime?: { subscribed: boolean; apps: string[]; error?: string };
};

const dt = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className={`badge ${ok ? "badge-green" : "badge-gray"}`}>{ok ? "OK" : "À faire"}</span>
      <span className="text-slate-600">{label}</span>
    </div>
  );
}

export default function CrmMetaSettings() {
  const [s, setS] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      setS(await fetchJson<State>("/api/crm/meta"));
    } catch (err) {
      setError(errorMessage(err, "État de l'import Meta indisponible."));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(days?: number) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const r = await fetchJson<State & { report: Report | null }>("/api/crm/meta", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(days ? { days } : {}),
      });
      setS(r);
      const rep = r.report;
      if (rep) setNote(`${rep.read} lead(s) lu(s) chez Meta : ${rep.created} nouveau(x), ${rep.merged} rattaché(s) à un lead du même jour, ${rep.already} déjà présent(s).`);
    } catch (err) {
      setError(errorMessage(err, "Import impossible."));
    } finally {
      setBusy(false);
    }
  }

  async function subscribe() {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const r = await fetchJson<State>("/api/crm/meta", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "subscribe" }),
      });
      setS(r);
      setNote(r.realtime?.subscribed ? "Page abonnée : chaque nouveau lead arrive tout de suite." : "Demande envoyée, abonnement non confirmé par Meta.");
    } catch (err) {
      setError(errorMessage(err, "Abonnement impossible."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5 space-y-3">
      <h2 className="font-semibold text-ink">Leads Meta (formulaires instantanés)</h2>
      <p className="text-xs text-slate-500 max-w-3xl">
        Les leads des formulaires des pubs Meta arrivent dans la liste des leads (source « Meta »), avec les réponses, l&apos;accord
        d&apos;appel et la pub d&apos;origine. Réception immédiate par webhook, et rattrapage automatique toutes les 10 minutes. Aucun
        message WhatsApp ni appel ne part vers ces leads. Meta ne garde les leads que 90 jours.
      </p>
      {error && <p className="text-sm text-rose-700">{error}</p>}
      {note && <p className="text-sm text-emerald-700">{note}</p>}
      {!s && !error && <div className="skeleton h-24" />}
      {s && (
        <>
          {s.disabled && <p className="badge badge-red">META_LEADS_DISABLED est défini : aucun import.</p>}
          <div className="grid sm:grid-cols-2 gap-2">
            <Check ok={!!s.pageId} label={s.pageId ? `Page Facebook ${s.pageId} (META_LEADS_PAGE_ID)` : "META_LEADS_PAGE_ID : la Page des formulaires"} />
            <Check
              ok={s.ownToken}
              label={s.ownToken ? "META_LEADS_ACCESS_TOKEN : jeton dédié aux leads" : s.hasToken ? "Jeton Meta existant utilisé (META_LEADS_ACCESS_TOKEN conseillé si Meta refuse)" : "META_LEADS_ACCESS_TOKEN : jeton avec le droit leads_retrieval"}
            />
            <Check ok={s.hasVerifyToken} label="META_LEADS_VERIFY_TOKEN : code de vérification du webhook" />
            <Check ok={s.hasAppSecret} label="Clé secrète de l'app Meta (META_LEADS_APP_SECRET ou celle de WhatsApp)" />
            <Check
              ok={!!s.realtime?.subscribed}
              label={s.realtime?.subscribed ? `Temps réel : Page abonnée (${s.realtime.apps.join(", ")})` : "Temps réel : Page pas encore abonnée au webhook leadgen"}
            />
          </div>
          {s.realtime?.error && <p className="text-xs text-rose-700">Abonnement temps réel : {s.realtime.error}</p>}
          <div className="text-sm">
            <span className="text-slate-500">URL du webhook à donner à Meta (objet Page, champ leadgen) :</span>
            <code className="block break-all bg-slate-50 border border-slate-200 rounded px-2 py-1 text-xs mt-1">{s.webhookUrl}</code>
          </div>
          <p className="text-sm text-slate-600">
            Société : <span className="font-medium text-ink">{s.societe}</span> · {s.stored} lead(s) Meta enregistré(s), dont {s.last24h} ces 24 h
          </p>
          {s.last && (
            <p className="text-xs text-slate-500">
              Dernier import {s.last.manual ? "(manuel)" : "(automatique)"} le {dt(s.last.at)} : {s.last.forms} formulaire(s), {s.last.read} lead(s) lu(s),
              {" "}{s.last.created} nouveau(x).
              {s.last.errors.length > 0 && <span className="block text-rose-700">Erreur Meta : {s.last.errors.join(" · ")}</span>}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !s.configured || s.disabled} onClick={() => void run()}>
              {busy ? "Import en cours…" : "Importer les nouveaux leads"}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !s.configured || s.disabled} onClick={() => void run(90)}>
              Rattraper les 90 derniers jours
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !s.configured || s.disabled || !s.hasVerifyToken} onClick={() => void subscribe()}>
              {s.realtime?.subscribed ? "Renouveler l'abonnement temps réel" : "Activer le temps réel"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
