"use client";
// src/components/crm/CrmSettings.tsx — CRM tab "Réglages" (administrator): automatic messages,
// welcome template per product, Meta status of the CRM templates, website keys, TEST lead,
// STOP list, receipts and audit journal. API: /api/crm/settings, /sites, /test-lead, /optouts.
import { useCallback, useEffect, useState } from "react";
import SearchSelect from "@/components/ui/SearchSelect";
import CrmMetaSettings from "@/components/crm/CrmMetaSettings";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { FETE_LABELS, PARAM_LABEL, PRODUIT_LABELS } from "@/lib/crm/labels";

type Template = { name: string; params: string[] };
type Site = { id: string; code: string; label: string; societe: string; produits: string[]; isActive: boolean; isTest: boolean; createdAt: string; revokedAt: string | null };
type State = {
  settings: { welcome: boolean; fetes: boolean; birthdays: boolean; feteList: string[]; welcomeTemplate: Record<string, Template | null> };
  killed: boolean;
  leadsDisabled: boolean;
  sites: Site[];
  numbers: {
    produit: string; pole: string; label: string; configured: boolean; metaReachable: boolean;
    crm: { name: string; status: string }[];
    approved: { name: string; body: string; params: number }[];
  }[];
  receipts: { id: string; createdAt: string; siteCode: string; status: number; outcome: string; detail: string }[];
  audit: { id: string; createdAt: string; actorName: string; action: string; detail: string }[];
  optouts: number;
  paramKeys: string[];
  fetes: string[];
};

const STATUS_LABEL: Record<string, string> = {
  APPROVED: "Approuvé", PENDING: "En revue", REJECTED: "Refusé", ABSENT: "Non créé", PAUSED: "En pause", DISABLED: "Désactivé", INCONNU: "Meta injoignable",
};
const dt = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

function Switch({ on, disabled, onClick, label }: { on: boolean; disabled?: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${on ? "bg-emerald-500" : "bg-slate-300"}`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${on ? "translate-x-4" : "translate-x-0.5"}`} />
    </button>
  );
}

function WelcomeTemplateEditor({ produit, current, approved, paramKeys, busy, onSave }: {
  produit: string; current: Template | null; approved: { name: string; body: string; params: number }[]; paramKeys: string[]; busy: boolean;
  onSave: (t: Template | null) => void;
}) {
  const [name, setName] = useState(current?.name ?? "");
  const [params, setParams] = useState<string[]>(current?.params ?? []);
  useEffect(() => { setName(current?.name ?? ""); setParams(current?.params ?? []); }, [current]);
  const t = approved.find((a) => a.name === name);
  const count = t?.params ?? params.length;
  const choose = (n: string) => {
    setName(n);
    const a = approved.find((x) => x.name === n);
    setParams(Array.from({ length: a?.params ?? 0 }, (_, i) => paramKeys[i] ?? paramKeys[0]));
  };
  const changed = name !== (current?.name ?? "") || params.join() !== (current?.params ?? []).join();
  return (
    <div className="border border-slate-200 rounded-lg p-4 space-y-2">
      <p className="text-sm font-medium text-ink">Bienvenue {PRODUIT_LABELS[produit]}</p>
      <SearchSelect
        value={name}
        onChange={choose}
        placeholder="Choisir un modèle approuvé"
        options={[{ value: "", label: "Aucun (pas de bienvenue)", pinned: true }, ...approved.map((a) => ({ value: a.name, label: a.name, hint: `${a.params} variable(s)` }))]}
      />
      {name && !t && <p className="text-xs text-amber-700">Ce modèle n&apos;est pas (ou plus) approuvé sur ce numéro : rien ne part.</p>}
      {t && <p className="text-xs text-slate-600 whitespace-pre-wrap bg-slate-50 rounded p-2">{t.body}</p>}
      {Array.from({ length: count }, (_, i) => (
        <label key={i} className="flex items-center gap-2 text-sm">
          <span className="w-12 text-slate-500 tabular">{`{{${i + 1}}}`}</span>
          <select className="input" value={params[i] ?? ""} onChange={(e) => setParams((p) => { const n = [...p]; n[i] = e.target.value; return n; })}>
            {paramKeys.map((k) => <option key={k} value={k}>{PARAM_LABEL[k] ?? k}</option>)}
          </select>
        </label>
      ))}
      {changed && (
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => onSave(name ? { name, params: params.slice(0, count) } : null)}>
          Enregistrer
        </button>
      )}
    </div>
  );
}

export default function CrmSettings() {
  const [s, setS] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newSite, setNewSite] = useState({ code: "", label: "", societe: "ALM", produits: ["SANTE"], isTest: false });
  const [secret, setSecret] = useState<{ code: string; secret: string } | null>(null);
  const [test, setTest] = useState({ site: "", produit: "SANTE", consentement: true });
  const [testResult, setTestResult] = useState("");
  const [stopPhone, setStopPhone] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try { setS(await fetchJson<State>("/api/crm/settings")); setError(""); }
    catch (err) { setError(errorMessage(err, "Impossible de charger les réglages.")); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function call(url: string, init: RequestInit, after?: (r: unknown) => void) {
    setBusy(true); setError(""); setNote("");
    try {
      const r = await fetchJson<unknown>(url, { ...init, headers: { "Content-Type": "application/json" } });
      after?.(r);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Action impossible."));
    } finally {
      setBusy(false);
    }
  }
  const save = (patch: Record<string, unknown>) => call("/api/crm/settings", { method: "PUT", body: JSON.stringify(patch) });

  if (!s) return error ? <p className="text-sm text-rose-700">{error}</p> : <div className="skeleton h-64" />;
  const testSites = s.sites.filter((x) => x.isActive && x.isTest);

  return (
    <div className="space-y-5">
      {error && <p className="text-sm text-rose-700">{error}</p>}
      {note && <p className="text-sm text-emerald-700">{note}</p>}

      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-ink">Messages WhatsApp automatiques</h2>
        <p className="text-xs text-slate-500 max-w-3xl">
          Uniquement aux leads ALM qui ont coché le consentement WhatsApp, sur un mobile, hors liste STOP. Du lundi au samedi de 9 h à
          20 h (Paris) ; au plus un message automatique par jour et par personne (tous automatismes confondus). Rien ne part tant que le
          modèle n&apos;est pas approuvé par Meta sur le numéro du pôle. Les leads CPA sont enregistrés sans message.
        </p>
        {s.killed && <p className="badge badge-red">Arrêt d&apos;urgence : CRM_WHATSAPP_DISABLED est défini, rien ne part.</p>}
        {s.leadsDisabled && <p className="badge badge-red">CRM_LEADS_DISABLED est défini : les sites reçoivent une erreur 503.</p>}
        {([["welcome", "Message de bienvenue", "dès l'arrivée du lead (ou au prochain créneau), abandonné après 24 h"],
           ["fetes", "Fêtes", "à 10 h le jour de la fête"],
           ["birthdays", "Anniversaires", "à 10 h le jour de l'anniversaire"]] as const).map(([k, label, sub]) => (
          <div key={k} className="flex items-center gap-3">
            <Switch on={s.settings[k]} disabled={busy} label={label} onClick={() => void save({ [k]: !s.settings[k] })} />
            <span className="text-sm"><span className="font-medium text-ink">{label}</span> <span className="text-slate-500">· {sub}</span></span>
          </div>
        ))}
        <div className="flex flex-wrap gap-4 text-sm pt-1">
          <span className="text-slate-500">Fêtes envoyées :</span>
          {s.fetes.map((f) => (
            <label key={f} className="inline-flex items-center gap-1.5">
              <input
                type="checkbox" disabled={busy} checked={s.settings.feteList.includes(f)}
                onChange={() => void save({ feteList: s.settings.feteList.includes(f) ? s.settings.feteList.filter((x) => x !== f) : [...s.settings.feteList, f] })}
              />
              {FETE_LABELS[f] ?? f}
            </label>
          ))}
        </div>
      </div>

      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-ink">Modèles WhatsApp</h2>
        <p className="text-xs text-slate-500">
          Bienvenue : le modèle approuvé de chaque numéro, et la donnée du lead mise dans chaque variable. Fêtes et anniversaire : modèles
          crm_voeux_noel, crm_voeux_nouvel_an et crm_anniversaire, variable {"{{1}}"} = prénom.
        </p>
        <div className="grid lg:grid-cols-2 gap-4">
          {s.numbers.map((n) => (
            <div key={n.pole} className="space-y-3">
              <p className="text-sm text-slate-600">
                {n.label} {!n.configured && <span className="badge badge-red">numéro non configuré</span>}
                {n.configured && !n.metaReachable && <span className="badge badge-yellow">Meta injoignable</span>}
              </p>
              <WelcomeTemplateEditor
                produit={n.produit} current={s.settings.welcomeTemplate[n.produit] ?? null} approved={n.approved}
                paramKeys={s.paramKeys} busy={busy} onSave={(t) => void save({ welcomeTemplate: { [n.produit]: t } })}
              />
              <div className="text-sm">
                {n.crm.map((t) => (
                  <div key={t.name} className="flex justify-between py-0.5">
                    <span className="text-slate-600">{t.name}</span>
                    <span className={`badge ${t.status === "APPROVED" ? "badge-green" : t.status === "REJECTED" ? "badge-red" : "badge-gray"}`}>{STATUS_LABEL[t.status] ?? t.status}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <CrmMetaSettings />

      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-ink">Sites autorisés</h2>
        <p className="text-xs text-slate-500">
          Chaque site a sa propre clé, liée à une société : un site ALM ne peut pas créer de lead CPA. La clé n&apos;est affichée qu&apos;une
          fois, à la création ; elle se met dans la configuration serveur du site, jamais dans une page web.
        </p>
        {secret && (
          <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 text-sm space-y-1">
            <p className="font-medium text-ink">Clé du site {secret.code} : copiez-la maintenant, elle ne sera plus affichée.</p>
            <code className="block break-all bg-white border border-slate-200 rounded px-2 py-1 text-xs">{secret.secret}</code>
            <div className="flex gap-2">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void navigator.clipboard?.writeText(secret.secret).then(() => setNote("Clé copiée."))}>Copier</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSecret(null)}>Masquer</button>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full" style={{ minWidth: 640 }}>
            <thead><tr className="border-b border-slate-200">
              <th className="table-th">Code (X-Lead-Site)</th><th className="table-th">Nom</th><th className="table-th">Société</th>
              <th className="table-th">Produits</th><th className="table-th">État</th><th className="table-th" />
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {s.sites.length === 0 && <tr><td className="table-td text-slate-500" colSpan={6}>Aucun site pour l&apos;instant.</td></tr>}
              {s.sites.map((x) => (
                <tr key={x.id}>
                  <td className="table-td font-mono text-xs">{x.code}</td>
                  <td className="table-td">{x.label}{x.isTest && <span className="badge badge-gray ml-1.5">TEST</span>}</td>
                  <td className="table-td">{x.societe}</td>
                  <td className="table-td">{x.produits.map((p) => PRODUIT_LABELS[p] ?? p).join(", ")}</td>
                  <td className="table-td">{x.isActive ? <span className="badge badge-green">Active</span> : <span className="badge badge-gray">Révoquée {x.revokedAt ? dt(x.revokedAt) : ""}</span>}</td>
                  <td className="table-td text-right">
                    {x.isActive && <button type="button" className="btn btn-ghost btn-sm text-rose-700" disabled={busy} onClick={() => void call(`/api/crm/sites/${x.id}`, { method: "DELETE" })}>Révoquer</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2 items-center pt-2">
          <input className="input w-44" placeholder="code, ex. mutuelle-sante" value={newSite.code} onChange={(e) => setNewSite({ ...newSite, code: e.target.value })} />
          <input className="input w-52" placeholder="Nom, ex. mutuelle-santé.fr" value={newSite.label} onChange={(e) => setNewSite({ ...newSite, label: e.target.value })} />
          <select className="input w-auto" value={newSite.societe} onChange={(e) => setNewSite({ ...newSite, societe: e.target.value })}>
            <option value="ALM">ALM</option><option value="CPA">CPA</option>
          </select>
          {["SANTE", "AUTO"].map((p) => (
            <label key={p} className="inline-flex items-center gap-1 text-sm">
              <input type="checkbox" checked={newSite.produits.includes(p)} onChange={() => setNewSite({ ...newSite, produits: newSite.produits.includes(p) ? newSite.produits.filter((x) => x !== p) : [...newSite.produits, p] })} />
              {PRODUIT_LABELS[p]}
            </label>
          ))}
          <label className="inline-flex items-center gap-1 text-sm">
            <input type="checkbox" checked={newSite.isTest} onChange={(e) => setNewSite({ ...newSite, isTest: e.target.checked })} /> Site TEST
          </label>
          <button
            type="button" className="btn btn-primary btn-sm" disabled={busy || !newSite.code}
            onClick={() => void call("/api/crm/sites", { method: "POST", body: JSON.stringify(newSite) }, (r) => {
              const site = (r as { site: { code: string; secret: string } }).site;
              setSecret({ code: site.code, secret: site.secret });
              setNewSite({ code: "", label: "", societe: "ALM", produits: ["SANTE"], isTest: false });
            })}
          >
            Créer la clé
          </button>
        </div>
      </div>

      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-ink">Envoyer un lead TEST</h2>
        <p className="text-xs text-slate-500">
          Passe par la vraie entrée des sites (signature, contrôles, doublons, journal) avec la clé d&apos;un site TEST. Un lead TEST
          n&apos;envoie jamais de WhatsApp et n&apos;entre pas dans les statistiques.
        </p>
        {testSites.length === 0 && <p className="text-sm text-slate-500">Créez d&apos;abord un site TEST ci-dessus.</p>}
        {testSites.length > 0 && (
          <div className="flex flex-wrap gap-2 items-center">
            <select className="input w-auto" value={test.site} onChange={(e) => setTest({ ...test, site: e.target.value })}>
              <option value="">Site TEST…</option>
              {testSites.map((x) => <option key={x.code} value={x.code}>{x.label || x.code} ({x.societe})</option>)}
            </select>
            <select className="input w-auto" value={test.produit} onChange={(e) => setTest({ ...test, produit: e.target.value })}>
              <option value="SANTE">Santé</option><option value="AUTO">Auto</option>
            </select>
            <label className="inline-flex items-center gap-1 text-sm">
              <input type="checkbox" checked={test.consentement} onChange={(e) => setTest({ ...test, consentement: e.target.checked })} /> Consentement WhatsApp
            </label>
            <button
              type="button" className="btn btn-secondary btn-sm" disabled={busy || !test.site}
              onClick={() => void call("/api/crm/test-lead", { method: "POST", body: JSON.stringify(test) }, (r) => setTestResult(JSON.stringify(r)))}
            >
              Envoyer
            </button>
          </div>
        )}
        {testResult && <code className="block text-xs bg-slate-50 border border-slate-200 rounded p-2 break-all">{testResult}</code>}
      </div>

      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-ink">Liste STOP</h2>
        <p className="text-sm text-slate-600">
          {s.optouts} numéro{s.optouts > 1 ? "s" : ""} ne reçoi{s.optouts > 1 ? "vent" : "t"} plus aucun message automatique (CRM, accueil, après appel).
          Un client y entre en répondant STOP ou par le bouton de Meta, et à chaque suppression sur demande.
        </p>
        <div className="flex flex-wrap gap-2 items-center">
          <input className="input w-48" placeholder="06 12 34 56 78" value={stopPhone} onChange={(e) => setStopPhone(e.target.value)} />
          <button
            type="button" className="btn btn-secondary btn-sm" disabled={busy || !stopPhone}
            onClick={() => void call("/api/crm/optouts", { method: "DELETE", body: JSON.stringify({ telephone: stopPhone }) }, (r) => {
              setNote((r as { removed: number }).removed ? "Numéro retiré de la liste STOP." : "Ce numéro n'est pas sur la liste STOP.");
              setStopPhone("");
            })}
          >
            Retirer de la liste STOP
          </button>
          <span className="text-xs text-slate-500">uniquement si le client a redemandé par écrit à recevoir des messages</span>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="card overflow-x-auto">
          <div className="card-header"><h2 className="font-semibold text-ink">Dernières réceptions</h2><span className="text-xs text-slate-500">conservées 90 jours</span></div>
          <table className="w-full">
            <tbody className="divide-y divide-slate-100">
              {s.receipts.length === 0 && <tr><td className="table-td text-slate-500">Aucune requête reçue.</td></tr>}
              {s.receipts.map((r) => (
                <tr key={r.id}>
                  <td className="table-td whitespace-nowrap text-xs">{dt(r.createdAt)}</td>
                  <td className="table-td text-xs font-mono">{r.siteCode || "—"}</td>
                  <td className="table-td text-xs"><span className={`badge ${r.status < 300 ? "badge-green" : "badge-red"}`}>{r.status} {r.outcome}</span></td>
                  <td className="table-td text-xs text-slate-500">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card overflow-x-auto">
          <div className="card-header"><h2 className="font-semibold text-ink">Journal des actions</h2></div>
          <table className="w-full">
            <tbody className="divide-y divide-slate-100">
              {s.audit.length === 0 && <tr><td className="table-td text-slate-500">Aucune action.</td></tr>}
              {s.audit.map((a) => (
                <tr key={a.id}>
                  <td className="table-td whitespace-nowrap text-xs">{dt(a.createdAt)}</td>
                  <td className="table-td text-xs">{a.actorName}</td>
                  <td className="table-td text-xs"><span className="badge badge-gray">{a.action}</span></td>
                  <td className="table-td text-xs text-slate-500">{a.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
