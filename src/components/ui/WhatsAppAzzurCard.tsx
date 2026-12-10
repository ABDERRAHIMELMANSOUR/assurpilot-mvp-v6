"use client";
// src/components/ui/WhatsAppAzzurCard.tsx
//
// /admin/whatsapp/config, card "Fiches AZZUR depuis WhatsApp": the switch (off by default),
// the pôle of each WhatsApp number, each pôle's provenance link (pasted once, shown without
// its key) and advisers' AZZUR ids, the clients still without a fiche (with the reason and
// a catch-up button), and the latest fiches. Rules in src/lib/whatsapp/azzur.ts.
import { useCallback, useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";

type Pole = "SANTE_ALM" | "AUTO_ALM" | "SANTE_CPA" | "AUTO_CPA";
type State = {
  enabled: boolean;
  azzurEnabled: boolean;
  numbers: { slot: string; label: string; displayNumber: string; pole: Pole; fixed?: boolean }[];
  poles: {
    key: Pole; label: string; link: string | null;
    advisers: { id: string; nom: string; prenom: string; team: string | null; azzurId: string | null }[];
  }[];
  recent: {
    id: string; waId: string; clientName: string; azzurOutcome: string; azzurFicheId: string | null;
    azzurSentAt: string | null; azzurDetail: string | null; owner: { nom: string; prenom: string } | null;
  }[];
  waiting: {
    id: string; waId: string; clientName: string; lastInboundAt: string | null;
    pole: Pole;
    owner: { id: string; nom: string; prenom: string; team: string | null } | null;
    outcome: string | null; detail: string | null; reason: string | null;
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
  const [links, setLinks] = useState<Partial<Record<Pole, string>>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try { setS(await fetchJson<State>("/api/admin/whatsapp/azzur")); setError(""); }
    catch (err) { setError(errorMessage(err, "Impossible de charger le réglage AZZUR.")); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function put(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      setS(await fetchJson<State>("/api/admin/whatsapp/azzur", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      if ("link" in body) setLinks((l) => ({ ...l, [body.pole as Pole]: "" }));
    } catch (err) {
      setError(errorMessage(err, "Enregistrement impossible."));
    } finally {
      setBusy(false);
    }
  }

  async function catchUp() {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await fetchJson<State & { result: { tried: number; sent: number; duplicate: number; failed: number; other: number } }>(
        "/api/admin/whatsapp/azzur",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "catchup" }) }
      );
      setS(r);
      const { tried, sent, duplicate, failed, other } = r.result;
      setNotice(tried ? `${sent} fiche(s) créée(s), ${duplicate} doublon(s), ${failed} échec(s)${other ? `, ${other} non envoyée(s)` : ""}.` : "Aucune fiche à créer.");
    } catch (err) {
      setError(errorMessage(err, "Création des fiches impossible."));
    } finally {
      setBusy(false);
    }
  }

  async function createOne(id: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await fetchJson(`/api/whatsapp/conversations/${id}/azzur`, { method: "POST" });
      await load();
    } catch (err) {
      setError(errorMessage(err, "Création de la fiche impossible."));
    } finally {
      setBusy(false);
    }
  }

  const label = (p: Pole) => s?.poles.find((x) => x.key === p)?.label ?? p;
  const anyLink = !!s?.poles.some((p) => p.link);
  // Pôles that matter: those with a link or a number.
  const shown = s?.poles.filter((p) => p.link || s.numbers.some((n) => n.pole === p.key)) ?? [];
  const hidden = s?.poles.filter((p) => !shown.includes(p)) ?? [];
  const creatable = s?.waiting.filter((w) => !w.reason).length ?? 0;

  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-semibold">Fiches AZZUR depuis WhatsApp</h2>
          <p className="text-xs text-slate-500 max-w-2xl mt-0.5">
            Chaque numéro WhatsApp appartient à un pôle (Santé ALM, Auto ALM, Santé CPA, Auto CPA). Quand un client écrit et que
            sa conversation a un conseiller de ce pôle, une fiche est créée dans AZZUR (provenance du lien du pôle) chez ce
            conseiller, au nom du profil WhatsApp du client (sinon « Whatsapp Assurpilot »). Une fiche par conversation ; rien
            pour les conversations lancées par un conseiller.
          </p>
        </div>
        {s && (
          <button
            type="button"
            role="switch"
            aria-checked={s.enabled}
            disabled={busy || (!s.enabled && !anyLink)}
            title={!anyLink ? "Enregistrez d'abord le lien d'un pôle" : undefined}
            onClick={() => void put({ enabled: !s.enabled })}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50 ${s.enabled ? "bg-emerald-500" : "bg-slate-300"}`}
          >
            <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${s.enabled ? "translate-x-4" : "translate-x-0.5"}`} />
          </button>
        )}
      </div>

      {error && <p className="text-sm text-rose-700">{error}</p>}
      {notice && <p className="text-sm text-emerald-700">{notice}</p>}
      {!s && !error && <p className="text-sm text-slate-500">Chargement…</p>}

      {s && (
        <>
          <ul className="text-sm space-y-1">
            <li><span className={`badge ${s.enabled ? "badge-green" : "badge-red"}`}>{s.enabled ? "Activé" : "Désactivé"}</span> Création des fiches WhatsApp</li>
            <li>
              <span className={`badge ${s.azzurEnabled ? "badge-green" : "badge-red"}`}>{s.azzurEnabled ? "OK" : "Coupé"}</span> Intégration AZZUR
              (interrupteur général de /admin/azzur) {s.azzurEnabled ? "" : ": rien ne part tant qu'il est coupé"}
            </li>
          </ul>

          <div className="space-y-1">
            <h3 className="text-sm font-medium text-slate-700">Numéros WhatsApp et pôle</h3>
            {s.numbers.length === 0 && <p className="text-sm text-slate-500">Aucun numéro configuré.</p>}
            {s.numbers.map((n) => (
              <div key={n.slot} className="flex items-center gap-2 text-sm flex-wrap">
                <span className="min-w-[220px]">{n.label}{n.displayNumber ? ` · ${n.displayNumber}` : ""}</span>
                <select className="input !w-auto min-w-[160px]" value={n.pole} disabled={busy || n.fixed} title={n.fixed ? "Numéro dédié : son pôle est fixé par les variables d'environnement" : undefined} onChange={(e) => void put({ slot: n.slot, pole: e.target.value })}>
                  {s.poles.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </select>
              </div>
            ))}
            <p className="text-[11px] text-slate-400">Un client est rattaché au pôle du numéro sur lequel il a écrit en premier.</p>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-medium text-slate-700">Lien AZZUR (provenance) et conseillers par pôle</h3>
            {shown.map((p) => {
              const missing = p.advisers.filter((a) => !a.azzurId);
              return (
                <div key={p.key} className="rounded-lg border border-slate-200 p-3 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap text-sm">
                    <span className="font-medium">{p.label}</span>
                    <span className={`badge ${p.link ? "badge-green" : "badge-red"}`}>{p.link ? "Lien OK" : "Lien manquant"}</span>
                    {p.link && <span className="text-slate-500">{p.link}</span>}
                  </div>
                  <div className="flex gap-2 flex-wrap items-center">
                    <input
                      className="input flex-1 min-w-[260px]"
                      type="password"
                      autoComplete="off"
                      placeholder={p.link ? "Remplacer le lien (URL MER complète avec id_prov et cle_ws)" : "Coller l'URL MER complète (id_prov=… & cle_ws=…)"}
                      value={links[p.key] ?? ""}
                      onChange={(e) => setLinks((l) => ({ ...l, [p.key]: e.target.value }))}
                    />
                    <button className="btn btn-primary" disabled={busy || !(links[p.key] ?? "").trim()} onClick={() => void put({ pole: p.key, link: links[p.key] })}>Enregistrer</button>
                    {p.link && <button className="btn btn-secondary" disabled={busy} onClick={() => void put({ pole: p.key, link: "" })}>Retirer</button>}
                  </div>
                  <p className="text-xs text-slate-500">
                    <span className={`badge ${missing.length ? "badge-red" : "badge-green"}`}>{p.advisers.length - missing.length}/{p.advisers.length}</span>{" "}
                    conseillers {p.label} avec leur Id AZZUR
                    {missing.length > 0 && <> · sans Id (fiche non attribuée, id_user par défaut de l&apos;espace ou 0) : {missing.map((a) => `${a.prenom} ${a.nom}`).join(", ")}</>}
                  </p>
                </div>
              );
            })}
            {hidden.length > 0 && (
              <p className="text-[11px] text-slate-400">
                {hidden.map((p) => p.label).join(", ")} : aucun numéro WhatsApp pour l&apos;instant. Leur lien se règle ici dès qu&apos;un numéro leur est attribué.
              </p>
            )}
            <p className="text-[11px] text-slate-400">La clé (cle_ws) est stockée en base, jamais affichée ni écrite dans les journaux.</p>
          </div>

          {s.waiting.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-sm font-medium text-slate-700">
                  Clients sans fiche AZZUR (30 derniers jours) · {s.waiting.length}
                </h3>
                <button className="btn btn-primary" disabled={busy || !creatable} onClick={() => void catchUp()}>
                  {creatable ? `Créer les ${creatable} fiche(s) manquante(s)` : "Aucune fiche créable maintenant"}
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="py-1 pr-3 font-medium">Dernier message</th><th className="py-1 pr-3 font-medium">Client</th>
                      <th className="py-1 pr-3 font-medium">Pôle</th><th className="py-1 pr-3 font-medium">Conseiller</th>
                      <th className="py-1 pr-3 font-medium">Pourquoi pas de fiche</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {s.waiting.map((w) => (
                      <tr key={w.id} className="border-t border-slate-100 align-top">
                        <td className="py-1 pr-3 whitespace-nowrap text-slate-500">{w.lastInboundAt ? new Date(w.lastInboundAt).toLocaleString("fr-FR") : "—"}</td>
                        <td className="py-1 pr-3">{w.clientName || `+${w.waId}`}</td>
                        <td className="py-1 pr-3 whitespace-nowrap">{label(w.pole)}</td>
                        <td className="py-1 pr-3">
                          {w.owner ? `${w.owner.prenom} ${w.owner.nom}` : "—"}
                          {w.owner?.team && <span className="block text-xs text-slate-500">{w.owner.team}</span>}
                        </td>
                        <td className="py-1 pr-3">
                          {w.reason ?? (w.outcome === "failed" ? "échec du dernier envoi" : w.outcome === "skipped" ? "non envoyée la dernière fois" : "prête à créer")}
                          {w.detail && w.outcome !== "pending" && <span className="block text-xs text-slate-500">{w.detail}</span>}
                        </td>
                        <td className="py-1 text-right">
                          {!w.reason && (
                            <button className="btn btn-secondary whitespace-nowrap" disabled={busy} onClick={() => void createOne(w.id)}>Créer la fiche</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-400">
                Une conversation sans conseiller, ou chez un conseiller d&apos;un autre pôle, se débloque en l&apos;attribuant à un
                conseiller du pôle (la fiche part alors toute seule).
              </p>
            </div>
          )}

          {s.recent.length > 0 && (
            <div className="overflow-x-auto">
              <h3 className="text-sm font-medium text-slate-700 mb-1">Dernières fiches</h3>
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
