"use client";
// src/components/ui/WhatsAppAzzurCard.tsx
//
// /admin/whatsapp/config, card "Fiches AZZUR (ALM Santé)": the switch (off by default),
// the provenance link (pasted once, shown without its key), the prerequisites, and the
// latest fiches. Rules in src/lib/whatsapp/azzur.ts.
import { useCallback, useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";

type State = {
  enabled: boolean;
  link: string | null;
  azzurEnabled: boolean;
  advisers: { id: string; nom: string; prenom: string; team: string | null; azzurId: string | null }[];
  recent: {
    id: string; waId: string; clientName: string; azzurOutcome: string; azzurFicheId: string | null;
    azzurSentAt: string | null; azzurDetail: string | null; owner: { nom: string; prenom: string } | null;
  }[];
};

export const AZZUR_OUTCOME_LABEL: Record<string, string> = {
  pending: "En cours",
  sent: "Fiche créée",
  duplicate: "Doublon",
  failed: "Échec",
  skipped: "Non envoyée",
};

export default function WhatsAppAzzurCard() {
  const [s, setS] = useState<State | null>(null);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setS(await fetchJson<State>("/api/admin/whatsapp/azzur")); setError(""); }
    catch (err) { setError(errorMessage(err, "Impossible de charger le réglage AZZUR.")); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function put(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      setS(await fetchJson<State>("/api/admin/whatsapp/azzur", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      if ("link" in body) setLink("");
    } catch (err) {
      setError(errorMessage(err, "Enregistrement impossible."));
    } finally {
      setBusy(false);
    }
  }

  const missingIds = s?.advisers.filter((a) => !a.azzurId) ?? [];

  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-semibold">Fiches AZZUR depuis WhatsApp (ALM Santé)</h2>
          <p className="text-xs text-slate-500 max-w-2xl mt-0.5">
            Quand un client écrit et que sa conversation a un conseiller d&apos;une équipe Santé ALM, une fiche est créée dans
            AZZUR (provenance du lien) chez ce conseiller, au nom du profil WhatsApp du client (sinon « Whatsapp Assurpilot »).
            Une fiche par conversation ; rien pour les conversations lancées par un conseiller ni pour les conseillers Auto.
          </p>
        </div>
        {s && (
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            disabled={busy || (!s.enabled && !s.link)}
            title={!s.link ? "Enregistrez d'abord le lien" : undefined}
            onClick={() => void put({ enabled: !s.enabled })}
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
            <li><span className={`badge ${s.enabled ? "badge-green" : "badge-red"}`}>{s.enabled ? "Activé" : "Désactivé"}</span> Création des fiches WhatsApp</li>
            <li><span className={`badge ${s.link ? "badge-green" : "badge-red"}`}>{s.link ? "OK" : "Manquant"}</span> Lien MER : {s.link ?? "non enregistré"}</li>
            <li>
              <span className={`badge ${s.azzurEnabled ? "badge-green" : "badge-red"}`}>{s.azzurEnabled ? "OK" : "Coupé"}</span> Intégration AZZUR
              (interrupteur général de /admin/azzur) {s.azzurEnabled ? "" : ": rien ne part tant qu'il est coupé"}
            </li>
            <li>
              <span className={`badge ${missingIds.length ? "badge-red" : "badge-green"}`}>{s.advisers.length - missingIds.length}/{s.advisers.length}</span>{" "}
              conseillers Santé ALM avec leur Id AZZUR
              {missingIds.length > 0 && (
                <span className="text-slate-500"> · sans Id (fiche non attribuée, id_user par défaut de l&apos;espace ou 0) : {missingIds.map((a) => `${a.prenom} ${a.nom}`).join(", ")}</span>
              )}
            </li>
          </ul>

          <div className="flex gap-2 flex-wrap items-center">
            <input
              className="input flex-1 min-w-[260px]"
              type="password"
              autoComplete="off"
              placeholder={s.link ? "Remplacer le lien (URL MER complète avec id_prov et cle_ws)" : "Coller l'URL MER complète (id_prov=54 & cle_ws=…)"}
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
            <button className="btn btn-primary" disabled={busy || !link.trim()} onClick={() => void put({ link })}>Enregistrer le lien</button>
            {s.link && <button className="btn btn-secondary" disabled={busy || s.enabled} title={s.enabled ? "Désactivez d'abord" : undefined} onClick={() => void put({ link: "" })}>Retirer</button>}
          </div>
          <p className="text-[11px] text-slate-400">La clé (cle_ws) est stockée en base, jamais affichée ni écrite dans les journaux.</p>

          {s.recent.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th className="py-1 pr-3 font-medium">Date</th><th className="py-1 pr-3 font-medium">Client</th>
                    <th className="py-1 pr-3 font-medium">Conseiller</th><th className="py-1 pr-3 font-medium">Résultat</th>
                  </tr>
                </thead>
                <tbody>
                  {s.recent.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100 align-top">
                      <td className="py-1 pr-3 whitespace-nowrap text-slate-500">{r.azzurSentAt ? new Date(r.azzurSentAt).toLocaleString("fr-FR") : "—"}</td>
                      <td className="py-1 pr-3">{r.clientName || `+${r.waId}`}</td>
                      <td className="py-1 pr-3">{r.owner ? `${r.owner.prenom} ${r.owner.nom}` : "—"}</td>
                      <td className="py-1 pr-3">
                        {AZZUR_OUTCOME_LABEL[r.azzurOutcome] ?? r.azzurOutcome}
                        {r.azzurFicheId ? ` n° ${r.azzurFicheId}` : ""}
                        {r.azzurOutcome !== "sent" && r.azzurDetail && <span className="block text-xs text-slate-500">{r.azzurDetail}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
