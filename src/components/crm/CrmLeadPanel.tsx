"use client";
// src/components/crm/CrmLeadPanel.tsx — the lead fiche, in a side panel: identity, consent,
// source, automatic messages, WhatsApp conversation, calls, next occasions; for the
// administrator, deletion on the prospect's request.
import { useEffect, useState } from "react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import {
  FETE_LABELS, PHONE_VERIFIED_LABEL, PLATFORM_LABELS, PRODUIT_LABELS, SEND_KIND_LABEL, SEND_STATE_LABEL, WA_STATUS_LABEL, WA_STATUS_TONE,
} from "@/lib/crm/labels";

type MetaFiche = {
  leadId: string; consentCall: boolean; consentCallAt: string | null; consentCallText: string; phoneVerified: string;
  form: { id: string; name: string }; campaign: { id: string; name: string }; adset: { id: string; name: string }; ad: { id: string; name: string };
  platform: string; isOrganic: boolean; answers: { question: string; answer: string }[];
};

type Fiche = {
  id: string; societe: string; produit: string; siteCode: string; site: string; page: string;
  civilite: string; prenom: string; nom: string; phone: string; email: string; codePostal: string; dateNaissance: string | null;
  consent: boolean; consentAt: string | null; consentText: string; utm: Record<string, string> | null; gclid: string;
  details: Record<string, unknown> | null; receivedCount: number; createdAt: string; lastContactAt: string; isTest: boolean; waStatus: string;
  source: string; meta: MetaFiche | null;
  sends: { kind: string; occasion: string; state: string; detail: string | null; at: string }[];
  upcoming: { kind: string; label: string; day: string }[];
  conversation: { id: string; owner: string | null; messages: { id: string; direction: string; body: string; at: string; status: string; auto: boolean }[] } | null;
  calls: { id: string; at: string; durationSeconds: number; line: string | null; resultat: string | null }[];
};

const dt = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
const day = (ymd: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "long" }).format(new Date(`${ymd}T12:00:00Z`));
const birth = (ymd: string) => ymd.split("-").reverse().join("/");
const phone = (p: string) => (p.startsWith("meta:") ? "Non renseigné" : p.startsWith("+") ? p : p.replace(/(\d{2})(?=\d)/g, "$1 "));
const duration = (s: number) => `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")}`;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 text-sm py-1">
      <span className="w-36 flex-shrink-0 text-slate-500">{label}</span>
      <span className="text-ink min-w-0 break-words">{children}</span>
    </div>
  );
}

export default function CrmLeadPanel({ id, isAdmin, onClose, onDeleted }: { id: string; isAdmin: boolean; onClose: () => void; onDeleted: () => void }) {
  const [f, setF] = useState<Fiche | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [alsoMessages, setAlsoMessages] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setF(null);
    fetchJson<Fiche>(`/api/crm/leads/${id}`).then(setF, (err) => setError(errorMessage(err, "Fiche introuvable.")));
  }, [id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function remove() {
    setBusy(true);
    try {
      await fetchJson(`/api/crm/leads/${id}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: alsoMessages }) });
      onDeleted();
    } catch (err) {
      setError(errorMessage(err, "Suppression impossible."));
      setBusy(false);
    }
  }

  const details = Object.entries(f?.details ?? {}).filter(([, v]) => v !== "" && v !== null);
  const utm = Object.entries(f?.utm ?? {}).filter(([, v]) => v);

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0 bg-slate-900/20" aria-label="Fermer" onClick={onClose} />
      <div className="relative w-full max-w-xl h-full bg-white border-l border-slate-200 overflow-y-auto">
        <div className="card-header sticky top-0 bg-white z-10">
          <div className="min-w-0">
            <h2 className="font-semibold text-ink truncate">{f ? [f.civilite, f.prenom, f.nom].filter(Boolean).join(" ") || "Prospect" : "Fiche"}</h2>
            {f && (
              <p className="text-xs text-slate-500">
                {f.societe} · {PRODUIT_LABELS[f.produit] ?? f.produit} · {f.meta ? "formulaire Meta envoyé" : "reçu"} le {dt(f.createdAt)}
              </p>
            )}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Fermer</button>
        </div>

        <div className="p-5 space-y-6">
          {error && <p className="text-sm text-rose-700">{error}</p>}
          {!f && !error && <div className="space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-6" />)}</div>}
          {f && (
            <>
              {f.meta && (
                <div className={`rounded-lg border px-4 py-3 ${f.meta.consentCall ? "border-emerald-200 bg-emerald-50" : "border-rose-200 bg-rose-50"}`}>
                  <p className={`text-sm font-semibold ${f.meta.consentCall ? "text-emerald-800" : "text-rose-800"}`}>
                    {f.meta.consentCall ? "Accord pour être rappelé" : "Pas d'accord d'appel : ne pas appeler"}
                  </p>
                  {f.meta.consentCall && f.meta.consentCallAt && (
                    <p className="text-xs text-emerald-800 mt-0.5">Case cochée dans le formulaire Meta le {dt(f.meta.consentCallAt)}</p>
                  )}
                  {f.meta.consentCallText && <p className="text-xs text-slate-600 mt-1">« {f.meta.consentCallText} »</p>}
                  {!f.meta.consentCall && (
                    <p className="text-xs text-rose-800 mt-0.5">Le prospect n&apos;a pas coché la case, ou son formulaire n&apos;en avait pas.</p>
                  )}
                </div>
              )}

              <section>
                <h3 className="text-sm font-semibold text-ink mb-1">Prospect</h3>
                {f.isTest && <p className="badge badge-gray mb-2">Lead TEST : aucun message ne part</p>}
                <Row label="Téléphone">{phone(f.phone)}</Row>
                {f.email && <Row label="E-mail">{f.email}</Row>}
                {f.codePostal && <Row label="Code postal">{f.codePostal}</Row>}
                {f.dateNaissance && <Row label="Date de naissance">{birth(f.dateNaissance)}</Row>}
                {f.meta && <Row label="Vérification SMS">{PHONE_VERIFIED_LABEL[f.meta.phoneVerified] ?? f.meta.phoneVerified}</Row>}
                <Row label="Consentement WhatsApp">
                  {f.consent ? `Oui${f.consentAt ? `, le ${dt(f.consentAt)}` : ""}` : "Non"}
                  {f.consentText && <span className="block text-xs text-slate-500">« {f.consentText} »</span>}
                </Row>
                <Row label="Statut WhatsApp">
                  <span className={`badge ${WA_STATUS_TONE[f.waStatus] ?? "badge-gray"}`}>{WA_STATUS_LABEL[f.waStatus] ?? f.waStatus}</span>
                </Row>
                {details.map(([k, v]) => <Row key={k} label={k.replace(/_/g, " ")}>{String(v)}</Row>)}
              </section>

              {f.meta && f.meta.answers.length > 0 && (
                <section>
                  <h3 className="text-sm font-semibold text-ink mb-2">Réponses au formulaire</h3>
                  <dl className="space-y-2">
                    {f.meta.answers.map((a, i) => (
                      <div key={i} className="rounded-md bg-slate-50 px-3 py-2">
                        <dt className="text-xs text-slate-500">{a.question}</dt>
                        <dd className="text-sm font-medium text-ink">{a.answer}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}

              {f.meta && (
                <section>
                  <h3 className="text-sm font-semibold text-ink mb-1">Publicité Meta</h3>
                  <Row label="Campagne">{f.meta.campaign.name || f.meta.campaign.id || "—"}</Row>
                  <Row label="Ensemble de pubs">{f.meta.adset.name || f.meta.adset.id || "—"}</Row>
                  <Row label="Publicité">{f.meta.ad.name || f.meta.ad.id || "—"}</Row>
                  <Row label="Formulaire">{f.meta.form.name || f.meta.form.id || "—"}</Row>
                  <Row label="Plateforme">
                    {PLATFORM_LABELS[f.meta.platform] ?? (f.meta.platform || "—")}
                    {f.meta.isOrganic ? " · sans publicité (organique)" : ""}
                  </Row>
                  <Row label="Envoyé le">{dt(f.createdAt)}</Row>
                  <Row label="N° du lead Meta"><span className="tabular text-xs">{f.meta.leadId}</span></Row>
                </section>
              )}

              {f.source !== "META" && <section>
                <h3 className="text-sm font-semibold text-ink mb-1">Origine</h3>
                <Row label="Site">{f.site || f.siteCode}</Row>
                {f.page && <Row label="Page">{f.page}</Row>}
                {utm.map(([k, v]) => <Row key={k} label={k}>{v}</Row>)}
                {f.gclid && <Row label="gclid">{f.gclid}</Row>}
                {f.receivedCount > 1 && <Row label="Envois du formulaire">{f.receivedCount} le même jour</Row>}
              </section>}

              <section>
                <h3 className="text-sm font-semibold text-ink mb-1">Messages automatiques</h3>
                {f.sends.length === 0 && <p className="text-sm text-slate-500">Aucun pour l&apos;instant.</p>}
                {f.sends.map((s, i) => (
                  <Row key={i} label={s.kind === "FETE" ? FETE_LABELS[s.occasion.split("-")[0]] ?? "Fête" : SEND_KIND_LABEL[s.kind] ?? s.kind}>
                    {SEND_STATE_LABEL[s.state] ?? s.state}, {dt(s.at)}
                    {s.detail && <span className="block text-xs text-slate-500">{s.detail}</span>}
                  </Row>
                ))}
                {f.upcoming.length > 0 && (
                  <p className="text-xs text-slate-500 mt-1">
                    Prochaines occasions : {f.upcoming.map((u) => `${u.label} (${day(u.day)})`).join(", ")}
                  </p>
                )}
              </section>

              <section>
                <h3 className="text-sm font-semibold text-ink mb-1">
                  Conversation WhatsApp
                  {f.conversation?.owner && <span className="font-normal text-slate-500"> · suivie par {f.conversation.owner}</span>}
                </h3>
                {!f.conversation && <p className="text-sm text-slate-500">Pas de conversation.</p>}
                {f.conversation && (
                  <div className="space-y-2">
                    {f.conversation.messages.map((m) => (
                      <div key={m.id} className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.direction === "IN" ? "bg-slate-100" : "bg-brand-50 ml-auto"}`}>
                        <p className="whitespace-pre-wrap break-words text-ink">{m.body || "(pièce jointe)"}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{dt(m.at)}{m.auto ? " · automatique" : ""}</p>
                      </div>
                    ))}
                    <a className="text-sm text-brand-700 hover:underline" href={isAdmin ? "/admin/whatsapp" : "/superviseur/whatsapp"}>
                      Ouvrir dans les chats WhatsApp
                    </a>
                  </div>
                )}
              </section>

              <section>
                <h3 className="text-sm font-semibold text-ink mb-1">Appels</h3>
                {f.calls.length === 0 && <p className="text-sm text-slate-500">Aucun appel de ce numéro.</p>}
                {f.calls.map((c) => (
                  <Row key={c.id} label={dt(c.at)}>
                    {c.line ?? "Ligne inconnue"} · {duration(c.durationSeconds)}{c.resultat ? ` · ${c.resultat}` : ""}
                  </Row>
                ))}
              </section>

              {isAdmin && (
                <section className="border-t border-slate-200 pt-4">
                  <h3 className="text-sm font-semibold text-ink mb-1">Suppression sur demande du prospect</h3>
                  <p className="text-xs text-slate-500 mb-2">
                    Supprime tous les leads de ce numéro (ALM et CPA). Le numéro reste sur la liste STOP sous forme chiffrée : il ne
                    recevra plus aucun message automatique. Les appels et les fiches AZZUR / ProAssur ne sont pas touchés.
                  </p>
                  {!confirm && <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm(true)}>Supprimer ce prospect</button>}
                  {confirm && (
                    <div className="space-y-2">
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={alsoMessages} onChange={(e) => setAlsoMessages(e.target.checked)} />
                        Supprimer aussi ses messages WhatsApp dans AssurPilot
                      </label>
                      <div className="flex gap-2">
                        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void remove()}>
                          {busy ? "Suppression…" : "Confirmer la suppression définitive"}
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setConfirm(false)}>Annuler</button>
                      </div>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
