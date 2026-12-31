"use client";
// src/components/ui/WhatsAppNewConversation.tsx
//
// "Nouvelle conversation": write first to a client with an approved template.
// The client number, the owner (a coach or an admin may write for one of their
// conseillers), the template and its variables, then a preview of the exact
// message before it leaves. The server re-checks everything
// (POST /api/whatsapp/conversations) and sets the adviser variable itself.
import { useEffect, useMemo, useState } from "react";
import { HttpError, errorMessage, fetchJson } from "@/lib/fetchJson";
import { templateAllowedFor, toWaId } from "@/lib/whatsapp/rules";
import SearchSelect from "@/components/ui/SearchSelect";
import WhatsAppTemplateFields, { emptyParams, templateReady, type TemplateInfo } from "@/components/ui/WhatsAppTemplateFields";

type Person = { id: string; nom: string; prenom: string; pole?: string | null };

export default function WhatsAppNewConversation({
  mode,
  templates,
  me,
  assignees,
  onClose,
  onOpened,
}: {
  mode: "conseiller" | "coach" | "admin";
  templates: TemplateInfo[];
  me: Person | null;
  assignees: Person[];
  onClose: () => void;
  /** Called with the conversation to open (created, or the existing one). */
  onOpened: (conversationId: string) => void;
}) {
  const [phone, setPhone] = useState("");
  const [clientName, setClientName] = useState("");
  const [ownerId, setOwnerId] = useState(mode === "admin" ? "" : me?.id ?? "");
  const [templateName, setTemplateName] = useState("");
  const [params, setParams] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [existingId, setExistingId] = useState<string | null>(null);

  const waId = toWaId(phone);
  const owner = mode === "conseiller" ? me : assignees.find((a) => a.id === ownerId) ?? null;
  // Only the templates of the pôle of the conversation's adviser (Santé, Auto...).
  const pole = (owner ?? me)?.pole ?? null;
  const sendable = templates.filter((t) => !t.freeParam && t.sendable && templateAllowedFor(t, pole));
  const template = sendable.find((t) => t.name === templateName) ?? null;
  useEffect(() => { setParams(emptyParams(template)); }, [template]);
  // The adviser named in the message: the owner, or the sender for an unassigned conversation.
  const adviser = useMemo(() => {
    const p = owner ?? me;
    return p ? `${p.prenom} ${p.nom}`.trim() : "";
  }, [owner, me]);

  const ready = !!waId && !!template && templateReady(template, params, adviser);

  async function submit() {
    if (!template || !ready) return;
    setSending(true); setError(""); setExistingId(null);
    try {
      const res = await fetchJson<{ conversationId: string }>("/api/whatsapp/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          clientName,
          ...(mode !== "conseiller" ? { ownerUserId: ownerId || null } : {}),
          templateName: template.name,
          params,
        }),
      });
      onOpened(res.conversationId);
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Envoi impossible."));
      const id = err instanceof HttpError ? (err.body as { conversationId?: string } | null)?.conversationId : undefined;
      if (id) setExistingId(id);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/30 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="card w-full max-w-xl mt-10 p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Nouvelle conversation</h2>
            <p className="text-xs text-slate-500">Premier message par modèle approuvé (le client n&apos;a pas encore écrit).</p>
          </div>
          <button className="text-slate-400 hover:text-slate-700 text-xl leading-none" onClick={onClose} aria-label="Fermer">×</button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs text-slate-500">Numéro du client</span>
            <input className="input w-full mt-1" placeholder="06 12 34 56 78 ou +32…" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
            <span className={`text-[11px] ${phone && !waId ? "text-rose-600" : "text-slate-400"}`}>
              {phone ? (waId ? `Envoyé à +${waId}` : "Numéro invalide") : "Mobile français ou numéro international"}
            </span>
          </label>
          <label className="block">
            <span className="text-xs text-slate-500">Nom du client (facultatif)</span>
            <input className="input w-full mt-1" value={clientName} onChange={(e) => setClientName(e.target.value)} />
          </label>
        </div>

        {mode !== "conseiller" && (
          <label className="block">
            <span className="text-xs text-slate-500">Conseiller de la conversation</span>
            <SearchSelect
              className="mt-1"
              placeholder="Choisir un conseiller…"
              searchPlaceholder="Rechercher un conseiller…"
              value={ownerId}
              onChange={setOwnerId}
              options={[
                ...(mode === "admin" ? [{ value: "", label: "Non attribuée (file admin)", pinned: true }] : []),
                ...assignees.map((a) => ({ value: a.id, label: `${a.prenom} ${a.nom}${a.id === me?.id ? " (moi)" : ""}` })),
              ]}
            />
          </label>
        )}

        <label className="block">
          <span className="text-xs text-slate-500">Modèle</span>
          <SearchSelect
            className="mt-1"
            searchPlaceholder="Rechercher un modèle…"
            value={templateName}
            onChange={setTemplateName}
            options={[
              { value: "", label: "Choisir un modèle approuvé…", pinned: true },
              ...sendable.map((t) => ({ value: t.name, label: t.label, hint: `(${t.name})` })),
            ]}
          />
          {templates.some((t) => !t.freeParam && !t.sendable && templateAllowedFor(t, pole)) && (
            <span className="text-[11px] text-slate-400">
              Non approuvé(s) par Meta, donc masqué(s) : {templates.filter((t) => !t.freeParam && !t.sendable && templateAllowedFor(t, pole)).map((t) => t.name).join(", ")}
            </span>
          )}
          {sendable.length === 0 && (
            <span className="text-[11px] text-amber-700">Aucun modèle approuvé pour le pôle de ce conseiller.</span>
          )}
        </label>

        {template && <WhatsAppTemplateFields template={template} params={params} onChange={setParams} adviser={adviser} />}

        {error && (
          <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">
            {error}
            {existingId && (
              <button className="ml-2 underline" onClick={() => { onOpened(existingId); onClose(); }}>
                Ouvrir la conversation
              </button>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={!ready || sending} onClick={() => void submit()}>
            {sending ? "Envoi…" : "Envoyer le modèle"}
          </button>
        </div>
      </div>
    </div>
  );
}
