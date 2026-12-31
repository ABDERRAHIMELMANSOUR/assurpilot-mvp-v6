"use client";
// src/components/ui/WhatsAppWelcomeCard.tsx
//
// /admin/whatsapp/config, card "Accueil automatique des nouveaux clients": the switch (off by
// default), the emergency stop WHATSAPP_WELCOME_DISABLED, the wording sent, what happened to
// the conversations of the last 7 days, and the latest phone appointments asked.
// Rules in src/lib/whatsapp/welcome.ts.
import { useCallback, useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { WELCOME_LABEL, askAgainText, askSlotText, confirmText, greetingText, type WelcomeState } from "@/lib/whatsapp/welcomeRules";

type State = {
  enabled: boolean;
  killed: boolean;
  fallbackPhone: string;
  counts: Partial<Record<WelcomeState, number>>;
  callbacks: {
    id: string; waId: string; clientName: string; callbackSlot: string; callbackSlotAt: string | null;
    owner: { prenom: string; nom: string } | null;
  }[];
};

const SHOWN: WelcomeState[] = ["ASKED", "ASKED_SLOT", "MESSAGES", "CALLBACK", "MANUAL", "WAITING_OWNER", "EXPIRED", "FAILED"];

export default function WhatsAppWelcomeCard() {
  const [s, setS] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showText, setShowText] = useState(false);

  const load = useCallback(async () => {
    try { setS(await fetchJson<State>("/api/admin/whatsapp/welcome")); setError(""); }
    catch (err) { setError(errorMessage(err, "Impossible de charger l'accueil automatique.")); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function toggle() {
    if (!s) return;
    setBusy(true); setError("");
    try {
      setS(await fetchJson<State>("/api/admin/whatsapp/welcome", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !s.enabled }),
      }));
    } catch (err) {
      setError(errorMessage(err, "Enregistrement impossible."));
    } finally {
      setBusy(false);
    }
  }

  const sample = { adviser: "Prénom Nom", client: "Julie" };

  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-semibold">Accueil automatique des nouveaux clients</h2>
          <p className="text-xs text-slate-500 max-w-2xl mt-0.5">
            Quand un client ouvre une conversation WhatsApp, le conseiller attribué se présente automatiquement et
            demande « messages ou appel ? ». S&apos;il choisit l&apos;appel, son créneau est demandé (une relance si l&apos;heure manque),
            confirmé avec la ligne du conseiller, et affiché au conseiller. Une question, un refus ou « vous êtes une IA ? » arrête
            l&apos;automatisme : c&apos;est au conseiller de répondre. Une seule fois par nouvelle conversation ;
            dès qu&apos;un conseiller écrit, l&apos;automatisme s&apos;arrête. Sans conseiller attribué, il attend jusqu&apos;à 2 h une attribution.
          </p>
        </div>
        {s && (
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            disabled={busy}
            onClick={() => void toggle()}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50 ${s.enabled ? "bg-emerald-500" : "bg-slate-300"}`}
          >
            <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${s.enabled ? "translate-x-4" : "translate-x-0.5"}`} />
          </button>
        )}
      </div>

      {error && <p className="text-sm text-rose-700">{error}</p>}
      {!s && !error && <p className="text-sm text-slate-500">Chargement…</p>}

      {s && (
        <>
          <ul className="text-sm space-y-1">
            <li>
              <span className={`badge ${s.enabled && !s.killed ? "badge-green" : "badge-red"}`}>
                {s.killed ? "Arrêt d'urgence" : s.enabled ? "Activé" : "Désactivé"}
              </span>{" "}
              Accueil automatique {s.killed ? "(WHATSAPP_WELCOME_DISABLED est défini : rien ne part, quel que soit l'interrupteur)" : ""}
            </li>
            <li className="text-slate-600">
              Numéro annoncé au client : la ligne directe du conseiller (fiche utilisateur), sinon{" "}
              {s.fallbackPhone ? <span className="font-mono">{s.fallbackPhone}</span> : "aucun numéro (WHATSAPP_WELCOME_FALLBACK_PHONE non défini)"}.
            </li>
          </ul>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {SHOWN.map((k) => (
              <span key={k} className="px-2 py-0.5 rounded-full border border-slate-200 text-slate-600">
                {WELCOME_LABEL[k]} : <b>{s.counts[k] ?? 0}</b>
              </span>
            ))}
            <span className="text-slate-400 self-center">(conversations des 7 derniers jours)</span>
          </div>

          <button type="button" className="text-xs underline text-slate-600" onClick={() => setShowText((v) => !v)}>
            {showText ? "Masquer les messages envoyés" : "Voir les messages envoyés"}
          </button>
          {showText && (
            <div className="grid gap-2 md:grid-cols-2 text-xs">
              {[greetingText(sample) + "\n\n[Par messages] [RDV téléphonique]", askSlotText(), askAgainText("demain"), confirmText("mardi vers 14h", "03 74 00 00 00")].map((t, i) => (
                <p key={i} className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 whitespace-pre-wrap text-slate-800">{t}</p>
              ))}
            </div>
          )}

          <div>
            <h3 className="text-sm font-medium text-slate-800 mb-1">Derniers rendez-vous téléphoniques demandés</h3>
            {s.callbacks.length === 0 ? (
              <p className="text-sm text-slate-500">Aucun pour l&apos;instant.</p>
            ) : (
              <ul className="text-sm space-y-1">
                {s.callbacks.map((c) => (
                  <li key={c.id} className="text-slate-700">
                    {c.callbackSlotAt ? new Date(c.callbackSlotAt).toLocaleString("fr-FR") : ""} · {c.clientName || `+${c.waId}`} ·
                    « {c.callbackSlot} » · {c.owner ? `${c.owner.prenom} ${c.owner.nom}` : "sans conseiller"}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
