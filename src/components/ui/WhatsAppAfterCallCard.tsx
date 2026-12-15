"use client";
// src/components/ui/WhatsAppAfterCallCard.tsx
//
// /admin/whatsapp/config, card "Message après qualification d'appel": the switch (off by
// default), the emergency stop WHATSAPP_AFTER_CALL_DISABLED, which messages are on, the
// standard number per pôle, the state of the templates at Meta, and the latest calls handled.
// Rules in src/lib/whatsapp/afterCall.ts.
import { useCallback, useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { AFTER_CALL_KINDS, AFTER_CALL_LABEL, AFTER_CALL_NRP_BUTTONS, type AfterCallKind } from "@/lib/whatsapp/afterCallRules";

type Pole = {
  pole: string;
  label: string;
  canSend: boolean;
  number: { label: string; displayNumber: string } | null;
  lineNumbers: string[];
  standard: string;
  templates: { kind: AfterCallKind; name: string; status: string | null; body: string }[];
};
type State = {
  enabled: boolean;
  killed: boolean;
  kinds: AfterCallKind[];
  poles: Pole[];
  counts: { kind: string; state: string; n: number }[];
  recent: { id: string; createdAt: string; kind: string; resultat: string; state: string; detail: string | null; waId: string; pole: string | null; adviser: string }[];
};

const STATE_LABEL: Record<string, string> = { SENT: "Envoyé", SKIPPED: "Non envoyé", FAILED: "Refusé par Meta", PENDING: "En cours" };
const STATUS_LABEL: Record<string, string> = { APPROVED: "Approuvé", PENDING: "En revue", REJECTED: "Refusé", ABSENT: "Non créé", PAUSED: "En pause", DISABLED: "Désactivé" };

export default function WhatsAppAfterCallCard() {
  const [s, setS] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showText, setShowText] = useState(false);
  const [standards, setStandards] = useState<Record<string, string>>({});

  const apply = (next: State) => {
    setS(next);
    setStandards(Object.fromEntries(next.poles.map((p) => [p.pole, p.standard])));
  };

  const load = useCallback(async () => {
    try { apply(await fetchJson<State>("/api/admin/whatsapp/after-call")); setError(""); }
    catch (err) { setError(errorMessage(err, "Impossible de charger le message après appel.")); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(patch: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      apply(await fetchJson<State>("/api/admin/whatsapp/after-call", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
      }));
    } catch (err) {
      setError(errorMessage(err, "Enregistrement impossible."));
    } finally {
      setBusy(false);
    }
  }

  function toggleKind(kind: AfterCallKind) {
    if (!s) return;
    const kinds = s.kinds.includes(kind) ? s.kinds.filter((k) => k !== kind) : [...s.kinds, kind];
    void save({ kinds });
  }

  const sendable = s?.poles.filter((p) => p.canSend) ?? [];
  const count = (kind: string, state: string) => s?.counts.find((c) => c.kind === kind && c.state === state)?.n ?? 0;

  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-semibold">Message après qualification d&apos;appel</h2>
          <p className="text-xs text-slate-500 max-w-2xl mt-0.5">
            Quand un conseiller qualifie un appel en Contrat, NRP, Orientation ou Hors cible, un message WhatsApp part au client
            au nom du conseiller, depuis le numéro du pôle. Un seul message par appel, au plus un par client sur 7 jours, rien si
            une conversation WhatsApp a eu lieu ces 7 derniers jours, rien pour un appel de plus de 48 h, uniquement du lundi au
            samedi de 8 h à 20 h (heure de Paris). Ce sont des modèles Meta : rien ne part tant qu&apos;ils ne sont pas approuvés.
          </p>
        </div>
        {s && (
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            disabled={busy}
            onClick={() => void save({ enabled: !s.enabled })}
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
          <p className="text-sm">
            <span className={`badge ${s.enabled && !s.killed ? "badge-green" : "badge-red"}`}>
              {s.killed ? "Arrêt d'urgence" : s.enabled ? "Activé" : "Désactivé"}
            </span>{" "}
            {s.killed ? "WHATSAPP_AFTER_CALL_DISABLED est défini : rien ne part, quel que soit l'interrupteur." : ""}
          </p>

          <div className="flex flex-wrap gap-3 text-sm">
            {AFTER_CALL_KINDS.map((k) => (
              <label key={k} className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={s.kinds.includes(k)} disabled={busy} onChange={() => toggleKind(k)} />
                {AFTER_CALL_LABEL[k]}
                <span className="text-xs text-slate-400">({count(k, "SENT")} envoyés / {count(k, "SKIPPED") + count(k, "FAILED")} non envoyés, 7 j)</span>
              </label>
            ))}
          </div>

          <div className="space-y-2">
            {sendable.length === 0 && <p className="text-sm text-slate-500">Aucun pôle n&apos;a de numéro WhatsApp configuré.</p>}
            <p className="text-xs text-slate-500">Actif pour Santé ALM et Auto ALM uniquement. Les appels des lignes CPA sont ignorés (aucun envoi) tant que WhatsApp CPA n&apos;est pas prêt.</p>
            {sendable.map((p) => (
              <div key={p.pole} className="rounded-xl border border-slate-200 p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{p.label}</span>
                  <span className="text-slate-500">envoi depuis {p.number?.label}{p.number?.displayNumber ? ` (${p.number.displayNumber})` : ""}</span>
                </div>
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-slate-600">Numéro du standard annoncé</span>
                  <input
                    className="input text-sm py-1 w-44"
                    placeholder={p.lineNumbers[0] ? `ligne appelée (${p.lineNumbers[0]})` : "ligne appelée"}
                    value={standards[p.pole] ?? ""}
                    onChange={(e) => setStandards((v) => ({ ...v, [p.pole]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="btn-secondary text-xs py-1"
                    disabled={busy || (standards[p.pole] ?? "") === p.standard}
                    onClick={() => void save({ standards: { [p.pole]: standards[p.pole] ?? "" } })}
                  >
                    Enregistrer
                  </button>
                  <span className="text-xs text-slate-400">vide : la ligne que le client a appelée</span>
                </label>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {p.templates.map((t) => (
                    <span key={t.name} className="px-2 py-0.5 rounded-full border border-slate-200 text-slate-600">
                      <span className="font-mono">{t.name}</span> : <b>{t.status ? STATUS_LABEL[t.status] ?? t.status : "Meta injoignable"}</b>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <button type="button" className="text-xs underline text-slate-600" onClick={() => setShowText((v) => !v)}>
            {showText ? "Masquer les textes des modèles" : "Voir les textes des modèles"}
          </button>
          {showText && sendable[0] && (
            <div className="grid gap-2 md:grid-cols-3 text-xs">
              {sendable[0].templates.map((t) => (
                <div key={t.name} className="space-y-1">
                  <p className="font-medium text-slate-700">{AFTER_CALL_LABEL[t.kind]} · <span className="font-mono">{t.name}</span></p>
                  <p className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 whitespace-pre-wrap text-slate-800">
                    {t.body}
                    {t.kind === "NRP" ? `\n\n${AFTER_CALL_NRP_BUTTONS.map((b) => `[${b}]`).join(" ")}` : ""}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div>
            <h3 className="text-sm font-medium text-slate-800 mb-1">Derniers appels traités</h3>
            {s.recent.length === 0 ? (
              <p className="text-sm text-slate-500">Aucun pour l&apos;instant.</p>
            ) : (
              <ul className="text-sm space-y-1">
                {s.recent.map((r) => (
                  <li key={r.id} className="text-slate-700">
                    {new Date(r.createdAt).toLocaleString("fr-FR")} · {r.resultat} · {r.waId ? `+${r.waId}` : "numéro non mobile"} ·{" "}
                    {r.adviser || "sans conseiller"} ·{" "}
                    <span className={r.state === "SENT" ? "text-emerald-700" : r.state === "FAILED" ? "text-rose-700" : "text-slate-500"}>
                      {STATE_LABEL[r.state] ?? r.state}
                    </span>
                    {r.detail ? <span className="text-slate-500"> ({r.detail})</span> : null}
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
