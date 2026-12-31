"use client";
// src/components/ui/WhatsAppInbox.tsx
//
// The WhatsApp chat panel, one component for the three roles. What each role
// sees is decided by the API (src/lib/whatsapp/scope.ts), never here:
//   - conseiller : their own clients' conversations, and they answer them;
//   - coach      : their team's conversations and the unassigned queue, filterable
//                  by adviser; answer in their advisers' conversations too; may assign
//                  inside the team (including taking from the queue);
//   - admin      : every conversation, the unassigned queue, assignment.
// The composer follows the 24-hour rule: free text, files and voice messages
// while the client's window is open on the active number; after a template, nothing
// until the client answers; otherwise one message typed freely (sent inside the "Message libre"
// template, once Meta has approved it) or one of the approved templates, with a
// preview of the exact message. The adviser's coach and the administrators answer
// in the adviser's conversations too; every message shows who wrote it. "Nouvelle conversation" writes first to a
// client with a template (src/components/ui/WhatsAppNewConversation.tsx).
// Administrators and responsables get a "⋯" menu on each message to delete it from
// the CRM (src/lib/whatsapp/deleteMessage.ts); the client keeps it on their phone.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { fetchJson, errorMessage } from "@/lib/fetchJson";
import { usePolling } from "@/lib/usePolling";
import { STATUS_LABEL } from "@/lib/whatsapp/rules";
import WhatsAppTemplateFields, { PreviewText, emptyParams, templateReady, withAdviser, type TemplateInfo } from "@/components/ui/WhatsAppTemplateFields";
import WhatsAppNewConversation from "@/components/ui/WhatsAppNewConversation";
import { AZZUR_OUTCOME_LABEL } from "@/components/ui/WhatsAppAzzurCard";
import { NEW_MESSAGES_EVENT, OPEN_EVENT, setOpenConversation } from "@/lib/whatsapp/notify";
import { COMPOSER_LABEL, FREE_TEXT_MAX, LEAD_LABEL, LEAD_STATUSES, templateAllowedFor, type ComposerState, type LeadStatus } from "@/lib/whatsapp/rules";
import { ACCEPT, PendingFile, VoiceRecorder, preparePickedFile } from "@/components/ui/WhatsAppAttach";
import { failureHint } from "@/lib/whatsapp/errors";
import { WELCOME_LABEL, isActiveWelcome, type WelcomeState } from "@/lib/whatsapp/welcomeRules";
import UiIcon from "@/components/ui/UiIcon";
import SearchSelect from "@/components/ui/SearchSelect";
import { REPLY_STATES, REPLY_STATE_LABEL, type ReplyState } from "@/lib/whatsapp/replyStateLabels";

type Mode = "conseiller" | "coach" | "admin";

const DETAIL_POLL_MS = 10_000;
const LIST_POLL_MS = 20_000;

/** A request that hangs is given up after this, so the next refresh can run. */
const REQUEST_TIMEOUT_MS = 20_000;
function timeoutSignal(): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined;
}
type Person = { id: string; nom: string; prenom: string };

type ConversationRow = {
  id: string;
  waId: string;
  clientPhone: string;
  clientName: string;
  owner: Person | null;
  initiatedByMe: boolean;
  lastMessageAt: string;
  lastMessagePreview: string;
  unreadCount: number;
  windowOpen: boolean;
  composerState: ComposerState;
  fromAd: boolean;
  leadStatus: LeadStatus | null;
  callbackSlot?: string | null;
  welcomeState?: WelcomeState | null;
  /** The client wrote last ("waiting") or read our last message without answering ("seen"). */
  replyState?: ReplyState | null;
};

type Message = {
  id: string;
  direction: "IN" | "OUT";
  type: string;
  body: string;
  templateName: string | null;
  status: string;
  errorCode: string | null;
  errorTitle: string | null;
  createdAt: string;
  media: { url: string; mime: string; filename: string | null } | null;
  sentBy: { id: string; name: string; role: string } | null;
  /** Sent by the automatic welcome on behalf of the adviser. */
  autoStep?: string | null;
};

type Detail = {
  conversation: { id: string; waId: string; clientPhone: string; clientName: string; owner: Person | null; ownerPole: string | null };
  messages: Message[];
  activeNumber: { slot: string; label: string; displayNumber: string; wabaId: string };
  window: { open: boolean; closesAt: string | null };
  composer: { state: ComposerState; awaitingUntil: string | null };
  lead: {
    fromAd: boolean;
    adVia: "referral" | "prefill" | null;
    adHeadline: string | null;
    adSourceUrl: string | null;
    adAt: string | null;
    status: LeadStatus | null;
    qualifiedAt: string | null;
    conversions: { eventName: string; leadStatus: string; status: string; detail: string | null; createdAt: string }[];
  };
  canReply: boolean;
  canQualify: boolean;
  canAssign: boolean;
  /** Administrators and responsables: "⋯ > Supprimer" on each message (checked again by the API and the database). */
  canDelete?: boolean;
  azzur: { outcome: string; ficheId: string | null; at: string | null; detail: string | null } | null;
  welcome?: { state: WelcomeState; at: string | null; detail: string | null; callbackSlot: string | null; callbackSlotAt: string | null } | null;
};

type Meta = {
  templates: TemplateInfo[];
  me: (Person & { pole: string | null }) | null;
  assignees: (Person & { role: string; pole: string | null })[];
};

const fullName = (p: Person | null) => (p ? `${p.prenom} ${p.nom}`.trim() : "Non attribué");

function formatPhone(waId: string, national: string): string {
  const n = national && /^0\d{9}$/.test(national) ? national : "";
  return n ? n.replace(/(\d{2})(?=\d)/g, "$1 ") : `+${waId}`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " +
        d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

/** An image, voice message, video, document or sticker, received or sent (served after a scope check). */
function MediaView({ m }: { m: Message }) {
  return (
    <div>
      <MediaBody m={m} />
      {m.media && (
        <div className="mt-1">
          <a href={`${m.media.url}?download=1`} className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-brand-700 underline">
            ⬇ Télécharger
          </a>
        </div>
      )}
    </div>
  );
}

function MediaBody({ m }: { m: Message }) {
  const [failed, setFailed] = useState(false);
  if (!m.media) return null;
  const { url, filename } = m.media;
  if (failed) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="text-xs text-rose-600 underline">
        Fichier non affichable (trop lourd ou expiré chez Meta) : voir le détail
      </a>
    );
  }
  if (m.type === "image" || m.type === "sticker") {
    return (
      <a href={url} target="_blank" rel="noreferrer" title="Ouvrir en grand">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-checked file */}
        <img
          src={url}
          alt={m.type === "sticker" ? "Sticker" : "Image reçue"}
          loading="lazy"
          onError={() => setFailed(true)}
          className={`rounded-lg ${m.type === "sticker" ? "max-h-32" : "max-h-64"} max-w-full object-contain bg-white`}
        />
      </a>
    );
  }
  if (m.type === "audio") {
    return <audio controls preload="none" src={url} onError={() => setFailed(true)} className="max-w-full w-64" />;
  }
  if (m.type === "video") {
    return <video controls preload="metadata" src={url} onError={() => setFailed(true)} className="rounded-lg max-h-64 max-w-full" />;
  }
  return (
    <a href={url} className="inline-flex items-center gap-1 text-sm text-brand-700 underline break-all">
      <UiIcon name="paperclip" /> {filename || "Document"}
    </a>
  );
}

/** "[Image]", "[Message vocal]"...: placeholder bodies, not shown next to the media itself. */
const isPlaceholder = (body: string) => /^\[[^\]]*\]$/.test(body.trim());

const STATE_CLASS: Record<ComposerState, string> = {
  open: "border-emerald-200 text-emerald-700 bg-emerald-50",
  awaiting_reply: "border-amber-200 text-amber-700 bg-amber-50",
  template_required: "border-slate-200 text-slate-500",
};

const REPLY_CLASS: Record<ReplyState, string> = {
  waiting: "border-rose-200 text-rose-700 bg-rose-50",
  seen: "border-cyan-200 text-cyan-700 bg-cyan-50",
};

const LEAD_CLASS: Record<LeadStatus, string> = {
  INTERESSE: "border-emerald-300 text-emerald-800 bg-emerald-50",
  CURIEUX: "border-sky-200 text-sky-700 bg-sky-50",
  PAS_INTERESSE: "border-slate-300 text-slate-600 bg-slate-100",
};

/** "⋯" next to a message (administrators and responsables): its menu holds "Supprimer". */
function MessageMenu({ open, onToggle, onDelete, align }: { open: boolean; onToggle: () => void; onDelete: () => void; align: "left" | "right" }) {
  return (
    <div className="relative self-center">
      <button
        type="button"
        aria-label="Actions sur le message"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
        title="Actions sur le message"
        className={`rounded-full px-1.5 leading-none text-lg hover:text-slate-700 hover:bg-slate-200 ${
          open ? "text-slate-700 bg-slate-200" : "text-slate-400"
        }`}
      >
        ⋯
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={onToggle} aria-hidden />
          <div
            role="menu"
            className={`absolute z-20 mt-1 w-36 rounded-lg border border-slate-200 bg-white py-1 shadow-lg ${align === "right" ? "right-0" : "left-0"}`}
          >
            <button type="button" role="menuitem" onClick={onDelete} className="w-full px-3 py-1.5 text-left text-sm text-rose-700 hover:bg-rose-50">
              <span className="inline-flex items-center gap-1.5"><UiIcon name="trash" />Supprimer</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function StatusMark({ status }: { status: string }) {
  const cls =
    status === "read" ? "text-cyan-600" :
    status === "failed" ? "text-rose-600" :
    "text-slate-400";
  const mark = status === "pending" ? "…" : status === "sent" ? "✓" : status === "failed" ? "!" : "✓✓";
  return <span className={`ml-1 text-[11px] font-semibold ${cls}`} title={STATUS_LABEL[status] ?? status}>{mark}</span>;
}

/** Meta ad the client came from, and their qualification (sent to Meta when it maps to an event). */
function LeadPanel({ detail, busy, note, onQualify }: { detail: Detail; busy: boolean; note: string; onQualify: (s: LeadStatus | null) => void }) {
  const { lead } = detail;
  if (!lead.fromAd && !lead.status && !detail.canQualify) return null;
  const last = lead.conversions[0];
  return (
    <div className="mt-1 text-xs space-y-1">
      {lead.fromAd && (
        <p className="text-indigo-700">
          Lead pub Meta{lead.adHeadline ? ` : « ${lead.adHeadline} »` : lead.adVia === "prefill" ? " (message pré-rempli de la pub)" : ""}
          {lead.adAt ? ` (${formatTime(lead.adAt)})` : ""}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-slate-500 mr-1">Qualification :</span>
        {LEAD_STATUSES.map((l) => (
          <button
            key={l}
            type="button"
            disabled={busy || !detail.canQualify}
            onClick={() => onQualify(lead.status === l ? null : l)}
            className={`px-2 py-0.5 rounded-full border ${lead.status === l ? LEAD_CLASS[l] + " font-semibold" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
            title={lead.status === l ? "Cliquer pour retirer la qualification" : undefined}
          >
            {LEAD_LABEL[l]}
          </button>
        ))}
      </div>
      {(note || (last && lead.fromAd)) && (
        <p className={note ? "text-slate-600" : last?.status === "sent" ? "text-emerald-700" : last?.status === "failed" ? "text-rose-700" : "text-slate-500"}>
          {note || `Meta (${last!.eventName}) : ${last!.detail ?? last!.status} · ${formatTime(last!.createdAt)}`}
        </p>
      )}
    </div>
  );
}

export default function WhatsAppInbox({ mode }: { mode: Mode }) {
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [meta, setMeta] = useState<Meta | null>(null);

  // Filters
  const [ownerFilter, setOwnerFilter] = useState(""); // "" = all, "__none" = unassigned (admin, coach)
  const [q, setQ] = useState("");
  // The search is sent once typing pauses, not on every key.
  const [debouncedQ, setDebouncedQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 350);
    return () => clearTimeout(t);
  }, [q]);
  const [total, setTotal] = useState(0);
  const [leadFilter, setLeadFilter] = useState(""); // "" | ad | todo | INTERESSE | CURIEUX | PAS_INTERESSE
  const [replyFilter, setReplyFilter] = useState<ReplyState | "">("");
  const [replyCounts, setReplyCounts] = useState<Record<ReplyState, number> | null>(null);

  // Composer
  const [text, setText] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [params, setParams] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [qualifying, setQualifying] = useState(false);
  const [leadNote, setLeadNote] = useState("");
  // "⋯" menu of a message, its confirmation, and messages deleted here: a poll that
  // left before the deletion must not bring them back on screen.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletedIds = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  const listUrl = useMemo(() => {
    const sp = new URLSearchParams();
    if (ownerFilter === "__none") sp.set("unassigned", "1");
    else if (ownerFilter) sp.set("owner", ownerFilter);
    if (debouncedQ.trim()) sp.set("q", debouncedQ.trim());
    if (leadFilter) sp.set("lead", leadFilter);
    if (replyFilter) sp.set("reply", replyFilter);
    const s = sp.toString();
    return "/api/whatsapp/conversations" + (s ? `?${s}` : "");
  }, [ownerFilter, debouncedQ, leadFilter, replyFilter]);

  // Answers can come back out of order (a poll still running when a filter changes or
  // another conversation is opened). An answer is shown when it is for what is on
  // screen now (the current filters, the conversation still open) and is not older
  // than the one already shown. It must never wait for a later request to finish:
  // the first answer for the conversation just opened is shown at once.
  const listSeq = useRef(0);
  const listShown = useRef(0);
  const listUrlRef = useRef(listUrl);
  listUrlRef.current = listUrl;
  const detailSeq = useRef(0);
  const detailShown = useRef(0);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const loadList = useCallback(async () => {
    const seq = ++listSeq.current;
    const url = listUrl;
    const current = () => url === listUrlRef.current && seq > listShown.current;
    try {
      const data = await fetchJson<{ conversations: ConversationRow[]; total?: number; replyCounts?: Record<ReplyState, number> }>(url, { signal: timeoutSignal() });
      if (!current()) return;
      listShown.current = seq;
      setRows(data.conversations);
      setTotal(data.total ?? data.conversations.length);
      setReplyCounts(data.replyCounts ?? null);
      setListError("");
    } catch (err) {
      if (!current()) return;
      setListError(errorMessage(err, "Impossible de charger les conversations."));
    } finally {
      setLoading(false);
    }
  }, [listUrl]);

  const loadDetail = useCallback(async (id: string) => {
    const seq = ++detailSeq.current;
    const current = () => selectedRef.current === id && seq > detailShown.current;
    try {
      const data = await fetchJson<Detail>(`/api/whatsapp/conversations/${id}`, { signal: timeoutSignal() });
      if (!current()) return;
      detailShown.current = seq;
      const gone = deletedIds.current;
      setDetail(gone.size ? { ...data, messages: data.messages.filter((m) => !gone.has(m.id)) } : data);
      setDetailError("");
    } catch (err) {
      if (!current()) return;
      setDetailError(errorMessage(err, "Impossible d'ouvrir la conversation."));
    }
  }, []);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => {
    void fetchJson<Meta>("/api/whatsapp/meta").then(setMeta).catch(() => setMeta({ templates: [], me: null, assignees: [] }));
  }, []);
  useEffect(() => {
    setDetail(null);
    setDetailError("");
    setSendError("");
    setPending(null);
    setLeadNote("");
    setMenuFor(null);
    setConfirmDelete(null);
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // Opened from a new-message alert (src/components/ui/WhatsAppNotifier.tsx): ?c=<id> on
  // arrival, or an event when this page is already on screen.
  const loadListRef = useRef(loadList);
  useEffect(() => { loadListRef.current = loadList; }, [loadList]);
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("c");
    if (fromUrl) setSelectedId(fromUrl);
    const onOpen = (e: Event) => { setSelectedId((e as CustomEvent<string>).detail); void loadListRef.current(); };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);
  // No alert for the conversation being read.
  useEffect(() => {
    setOpenConversation(selectedId);
    return () => setOpenConversation(null);
  }, [selectedId]);

  // No push channel on serverless: a short poll, paused while the tab is hidden.
  // A round is skipped while the previous one is still running (slow network), so
  // requests never pile up.
  // The open conversation is refreshed every 10 s and the list every 20 s; a new client
  // message seen by the alerts (WhatsAppNotifier) refreshes both at once. A round is
  // skipped while the previous one is still running, so requests never pile up.
  const pollingDetail = useRef(false);
  const pollingList = useRef(false);
  const refreshDetail = useCallback(async () => {
    const id = selectedRef.current;
    if (!id || pollingDetail.current) return;
    pollingDetail.current = true;
    try { await loadDetail(id); } finally { pollingDetail.current = false; }
  }, [loadDetail]);
  const refreshList = useCallback(async () => {
    if (pollingList.current) return;
    pollingList.current = true;
    try { await loadList(); } finally { pollingList.current = false; }
  }, [loadList]);
  usePolling(refreshDetail, DETAIL_POLL_MS);
  usePolling(refreshList, LIST_POLL_MS);
  useEffect(() => {
    const onNew = () => { void refreshList(); void refreshDetail(); };
    window.addEventListener(NEW_MESSAGES_EVENT, onNew);
    return () => window.removeEventListener(NEW_MESSAGES_EVENT, onNew);
  }, [refreshList, refreshDetail]);

  // Down to the newest message when one arrives (not when one is deleted higher up).
  const shownCount = useRef(0);
  useEffect(() => {
    const n = detail?.messages.length ?? 0;
    if (n >= shownCount.current) bottomRef.current?.scrollIntoView({ block: "end" });
    shownCount.current = n;
  }, [detail?.messages.length]);

  // Templates of the pôle of the conversation's adviser (the sender's for an unassigned one).
  const pole = detail ? (detail.conversation.owner ? detail.conversation.ownerPole : meta?.me?.pole ?? null) : null;
  const usable = (meta?.templates ?? []).filter((t) => !t.freeParam && t.sendable && templateAllowedFor(t, pole));
  // Window closed: what the adviser types leaves inside the "Message libre" template of the number
  // that writes to this client (none until Meta has approved it: the list of templates only).
  const freeTemplate = detail
    ? (meta?.templates ?? []).find((t) => t.freeParam && t.sendable && t.body !== null && t.wabaId === detail.activeNumber.wabaId) ?? null
    : null;
  const template = usable.find((t) => t.name === templateName) ?? null;
  useEffect(() => { setParams(emptyParams(template)); }, [template]);
  // The adviser named in a template: the client's conseiller, or the sender for an unassigned conversation.
  const adviserOwner = detail?.conversation.owner ?? meta?.me ?? null;
  const adviser = adviserOwner ? `${adviserOwner.prenom} ${adviserOwner.nom}`.trim() : "";

  const freeParams = (t: TemplateInfo) => {
    const out = withAdviser(t, emptyParams(t), adviser);
    out[t.freeParam! - 1] = text.replace(/\s+/g, " ").trim();
    return out;
  };

  async function send(kind: "text" | "template" | "free") {
    if (!selectedId) return;
    setSending(true); setSendError("");
    try {
      await fetchJson(`/api/whatsapp/conversations/${selectedId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          kind === "text" ? { type: "text", body: text }
            : kind === "free" && freeTemplate ? { type: "template", templateName: freeTemplate.name, params: freeParams(freeTemplate) }
            : { type: "template", templateName, params }
        ),
      });
      if (kind !== "template") setText(""); else setTemplateName("");
    } catch (err) {
      setSendError(errorMessage(err, "Envoi impossible."));
    } finally {
      setSending(false);
      void loadDetail(selectedId);
      void loadList();
    }
  }

  async function pickFile(f: File | null | undefined) {
    if (!f) return;
    setSendError("");
    const r = await preparePickedFile(f);
    if ("error" in r) setSendError(r.error);
    else setPending(r.file);
  }

  async function sendFile() {
    if (!selectedId || !pending) return;
    setSending(true); setSendError("");
    try {
      const form = new FormData();
      form.append("file", pending, pending.name);
      if (!pending.type.startsWith("audio/") && text.trim()) form.append("caption", text.trim());
      await fetchJson(`/api/whatsapp/conversations/${selectedId}/files`, { method: "POST", body: form });
      setPending(null);
      if (!pending.type.startsWith("audio/")) setText("");
    } catch (err) {
      setSendError(errorMessage(err, "Envoi du fichier impossible."));
    } finally {
      setSending(false);
      void loadDetail(selectedId);
      void loadList();
    }
  }

  async function qualify(status: LeadStatus | null) {
    if (!selectedId) return;
    setQualifying(true); setLeadNote("");
    try {
      const r = await fetchJson<{ meta: { status: string; detail: string } | null }>(`/api/whatsapp/conversations/${selectedId}/lead`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (r.meta) setLeadNote(`Meta : ${r.meta.detail}`);
    } catch (err) {
      setLeadNote(errorMessage(err, "Qualification impossible."));
    } finally {
      setQualifying(false);
      void loadDetail(selectedId);
      void loadList();
    }
  }

  async function retryAzzur() {
    if (!selectedId) return;
    try {
      const r = await fetchJson<{ azzur: Detail["azzur"] }>(`/api/whatsapp/conversations/${selectedId}/azzur`, { method: "POST" });
      if (!r.azzur) setDetailError("Aucune fiche créée : vérifiez la liste « Clients sans fiche AZZUR » de Config. WhatsApp pour la raison.");
    } catch (err) {
      setDetailError(errorMessage(err, "Nouvel essai impossible."));
    } finally {
      void loadDetail(selectedId);
    }
  }

  async function deleteMessage(messageId: string) {
    if (!selectedId) return;
    const convId = selectedId;
    setDeleting(true);
    try {
      await fetchJson(`/api/whatsapp/conversations/${convId}/messages/${messageId}`, { method: "DELETE" });
      deletedIds.current.add(messageId);
      // Any poll still in flight is now stale: its answer is ignored (older than what is shown).
      detailShown.current = detailSeq.current;
      setDetail((d) => (d && d.conversation.id === convId ? { ...d, messages: d.messages.filter((m) => m.id !== messageId) } : d));
      setConfirmDelete(null);
      void loadDetail(convId);
      void loadList();
    } catch (err) {
      setDetailError(errorMessage(err, "Suppression impossible."));
      setConfirmDelete(null);
    } finally {
      setDeleting(false);
    }
  }

  async function assign(ownerUserId: string | null) {
    if (!selectedId) return;
    try {
      await fetchJson(`/api/whatsapp/conversations/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerUserId }),
      });
      void loadDetail(selectedId);
      void loadList();
    } catch (err) {
      setDetailError(errorMessage(err, "Attribution impossible."));
    }
  }

  const title = mode === "conseiller" ? "Mes conversations WhatsApp" : mode === "coach" ? "WhatsApp de l'équipe" : "Toutes les conversations WhatsApp";

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
      <div className="mb-4 flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="page-title">{title}</h1>
          <p className="page-subtitle">
            {rows.length} conversation{rows.length > 1 ? "s" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode !== "conseiller" && (
            <Link
              className="btn btn-secondary"
              href={mode === "admin" ? "/admin/whatsapp/dispatching" : "/superviseur/whatsapp/dispatching"}
            >
              Dispatching
            </Link>
          )}
          <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={!meta}>
            Nouvelle conversation
          </button>
          {mode !== "conseiller" && (
            <SearchSelect
              className="w-56"
              aria-label="Filtrer par conseiller"
              searchPlaceholder="Rechercher un conseiller…"
              value={ownerFilter}
              onChange={setOwnerFilter}
              active={!!ownerFilter}
              options={[
                { value: "", label: mode === "coach" ? "Toute l'équipe" : "Tous les conseillers", pinned: true },
                { value: "__none", label: "Non attribuées", pinned: true },
                ...(meta?.assignees ?? []).map((a) => ({ value: a.id, label: `${a.prenom} ${a.nom}` })),
              ]}
            />
          )}
          <SearchSelect
            className="w-48"
            title="Leads Meta"
            aria-label="Filtrer les clients"
            value={leadFilter}
            onChange={setLeadFilter}
            active={!!leadFilter}
            options={[
              { value: "", label: "Tous les clients", pinned: true },
              { value: "ad", label: "Venus d'une pub Meta" },
              { value: "todo", label: "Pub Meta à qualifier" },
              ...LEAD_STATUSES.map((l) => ({ value: l, label: LEAD_LABEL[l] })),
            ]}
          />
          <input className="input w-56" placeholder="Nom ou numéro" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {creating && meta && (
        <WhatsAppNewConversation
          mode={mode}
          templates={meta.templates}
          me={meta.me}
          assignees={meta.assignees}
          onClose={() => setCreating(false)}
          onOpened={(id) => { setOwnerFilter(""); setQ(""); setReplyFilter(""); setSelectedId(id); void loadList(); }}
        />
      )}

      {listError && <div className="card p-3 mb-3 text-sm text-rose-700 bg-rose-50 border-rose-200">{listError}</div>}

      <div className="card overflow-hidden grid grid-cols-1 md:grid-cols-[320px_1fr] min-h-[560px]">
        {/* Conversation list */}
        <div className="border-b md:border-b-0 md:border-r border-slate-200 overflow-y-auto max-h-[70vh]">
          {/* À répondre: the client wrote last. Vu sans réponse: they read our last message (blue ticks) and did not answer. */}
          <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-2 py-2 flex gap-1 overflow-x-auto" role="group" aria-label="Filtrer par réponse">
            {(["", ...REPLY_STATES] as const).map((s) => {
              const on = replyFilter === s;
              const count = s && replyCounts ? replyCounts[s] : null;
              return (
                <button
                  key={s || "all"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setReplyFilter(s)}
                  title={
                    s === "waiting" ? "Le client a écrit en dernier : personne ne lui a encore répondu"
                      : s === "seen" ? "Le client a lu notre dernier message (coches bleues) mais n'a pas répondu"
                      : undefined
                  }
                  className={`shrink-0 whitespace-nowrap text-xs px-2 py-1 rounded-full border ${
                    on ? (s ? REPLY_CLASS[s] + " font-semibold" : "border-slate-300 bg-slate-100 text-slate-800 font-semibold")
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {s ? REPLY_STATE_LABEL[s] : "Toutes"}
                  {count !== null && <span className="ml-1 tabular-nums">{count}</span>}
                </button>
              );
            })}
          </div>
          {loading && <p className="p-4 text-sm text-slate-500">Chargement…</p>}
          {!loading && rows.length === 0 && <p className="p-4 text-sm text-slate-500">Aucune conversation.</p>}
          {total > rows.length && (
            <p className="px-4 py-2 text-xs text-slate-500 bg-slate-50 border-b border-slate-100">
              {rows.length} conversations les plus récentes sur {total} : utilisez la recherche ou les filtres pour les autres.
            </p>
          )}
          {rows.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedId(c.id)}
              className={`w-full text-left px-4 py-3 border-b border-slate-100 hover:bg-slate-50 ${selectedId === c.id ? "bg-brand-50" : ""}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-sm text-slate-900 truncate">
                  {c.clientName || formatPhone(c.waId, c.clientPhone)}
                </span>
                <span className="text-[11px] text-slate-400 whitespace-nowrap">{formatTime(c.lastMessageAt)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-0.5">
                <span className="text-xs text-slate-500 truncate">{c.lastMessagePreview || "—"}</span>
                {c.unreadCount > 0 && (
                  <span className="text-[11px] font-semibold bg-emerald-500 text-white rounded-full px-1.5 min-w-[18px] text-center">{c.unreadCount}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                {mode !== "conseiller" && <span className="text-[11px] text-slate-500">{fullName(c.owner)}</span>}
                {mode === "conseiller" && c.initiatedByMe && c.owner?.id !== meta?.me?.id && (
                  <span className="text-[11px] text-slate-500">Suivie par {fullName(c.owner)}</span>
                )}
                <span className={`text-[10px] px-1.5 rounded-full border ${STATE_CLASS[c.composerState]}`}>
                  {COMPOSER_LABEL[c.composerState]}
                </span>
                {c.replyState && (
                  <span className={`text-[10px] px-1.5 rounded-full border ${REPLY_CLASS[c.replyState]}`}>{REPLY_STATE_LABEL[c.replyState]}</span>
                )}
                {c.fromAd && !c.leadStatus && (
                  <span className="text-[10px] px-1.5 rounded-full border border-indigo-200 text-indigo-700 bg-indigo-50">Pub Meta</span>
                )}
                {c.leadStatus && (
                  <span className={`text-[10px] px-1.5 rounded-full border ${LEAD_CLASS[c.leadStatus]}`}>{LEAD_LABEL[c.leadStatus]}</span>
                )}
                {c.callbackSlot && (
                  <span className="text-[10px] px-1.5 rounded-full border border-amber-200 text-amber-800 bg-amber-50 truncate max-w-[10rem]" title={`Rendez-vous téléphonique demandé : ${c.callbackSlot}`}>
                    <UiIcon name="phone" className="w-3 h-3" /> {c.callbackSlot}
                  </span>
                )}
                {!c.callbackSlot && isActiveWelcome(c.welcomeState) && (
                  <span className="text-[10px] px-1.5 rounded-full border border-sky-200 text-sky-700 bg-sky-50">Accueil auto</span>
                )}
              </div>
            </button>
          ))}
        </div>

        {/* Conversation */}
        <div className="flex flex-col min-h-[560px]">
          {!selectedId && <div className="m-auto text-sm text-slate-500">Choisissez une conversation.</div>}
          {selectedId && detailError && <div className="p-4 text-sm text-rose-700">{detailError}</div>}
          {selectedId && !detail && !detailError && <div className="m-auto text-sm text-slate-500">Ouverture de la conversation…</div>}
          {selectedId && detail && detail.conversation.id === selectedId && (
            <>
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
                <div>
                  <p className="font-semibold text-slate-900">
                    {detail.conversation.clientName || formatPhone(detail.conversation.waId, detail.conversation.clientPhone)}
                  </p>
                  <p className="text-xs text-slate-500">
                    +{detail.conversation.waId} · Conseiller : {fullName(detail.conversation.owner)}
                  </p>
                  {detail.azzur && (
                    <p className="text-xs mt-0.5">
                      <span
                        className={`px-1.5 rounded-full border ${
                          detail.azzur.outcome === "sent" ? "border-emerald-200 text-emerald-700 bg-emerald-50"
                            : detail.azzur.outcome === "failed" ? "border-rose-200 text-rose-700 bg-rose-50"
                            : "border-slate-200 text-slate-600"
                        }`}
                        title={detail.azzur.detail ?? undefined}
                      >
                        AZZUR : {AZZUR_OUTCOME_LABEL[detail.azzur.outcome] ?? detail.azzur.outcome}
                        {detail.azzur.ficheId ? ` n° ${detail.azzur.ficheId}` : ""}
                      </span>
                      {mode === "admin" && (detail.azzur.outcome === "failed" || detail.azzur.outcome === "skipped") && (
                        <button className="ml-2 underline text-slate-600" onClick={() => void retryAzzur()}>Réessayer</button>
                      )}
                    </p>
                  )}
                  {detail.welcome?.callbackSlot && (
                    <p className="text-xs mt-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-2 py-1">
                      <UiIcon name="phone" className="w-3.5 h-3.5" /> Rendez-vous téléphonique demandé : <b>« {detail.welcome.callbackSlot} »</b>
                      {detail.welcome.callbackSlotAt ? ` (le ${formatTime(detail.welcome.callbackSlotAt)})` : ""}
                    </p>
                  )}
                  {detail.welcome && detail.welcome.state !== "SKIPPED" && !(detail.welcome.state === "CALLBACK" && detail.welcome.callbackSlot) && (
                    <p className="text-xs mt-0.5 text-sky-700" title={detail.welcome.detail ?? undefined}>
                      {WELCOME_LABEL[detail.welcome.state] ?? detail.welcome.state}
                      {detail.welcome.state === "MANUAL" && detail.welcome.detail ? ` · ${detail.welcome.detail}` : ""}
                      {isActiveWelcome(detail.welcome.state) ? " · écrire au client arrête l'accueil automatique" : ""}
                    </p>
                  )}
                  <LeadPanel detail={detail} busy={qualifying} note={leadNote} onQualify={(st) => void qualify(st)} />
                </div>
                {detail.canAssign && meta && meta.assignees.length > 0 && (
                  <SearchSelect
                    className="w-56"
                    aria-label="Attribuer la conversation"
                    searchPlaceholder="Rechercher un conseiller…"
                    value={detail.conversation.owner?.id ?? ""}
                    onChange={(v) => void assign(v || null)}
                    options={[
                      ...(mode === "admin"
                        ? [{ value: "", label: "Non attribuée", pinned: true }]
                        : !detail.conversation.owner ? [{ value: "", label: "—", pinned: true }] : []),
                      ...meta.assignees.map((a) => ({ value: a.id, label: `${a.prenom} ${a.nom}` })),
                    ]}
                  />
                )}
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2 bg-slate-50 max-h-[55vh]">
                {detail.messages.length === 0 && <p className="text-sm text-slate-500">Aucun message.</p>}
                {detail.messages.map((m) => (
                  <div key={m.id} className={`group flex items-start gap-1 ${m.direction === "OUT" ? "justify-end" : "justify-start"}`}>
                    {detail.canDelete && m.direction === "OUT" && (
                      <MessageMenu
                        open={menuFor === m.id}
                        onToggle={() => setMenuFor(menuFor === m.id ? null : m.id)}
                        onDelete={() => { setMenuFor(null); setConfirmDelete(m.id); }}
                        align="right"
                      />
                    )}
                    <div
                      className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm shadow-soft whitespace-pre-wrap break-words ${
                        m.direction === "OUT" ? "bg-emerald-50 border border-emerald-100" : "bg-white border border-slate-200"
                      }`}
                    >
                      {m.templateName && <p className="text-[11px] font-semibold text-emerald-700 mb-0.5">Modèle {m.templateName}</p>}
                      {m.media && <div className="mb-1"><MediaView m={m} /></div>}
                      {!(m.media && isPlaceholder(m.body)) && <p className="text-slate-800">{m.body}</p>}
                      <p className="text-[11px] text-slate-400 text-right mt-0.5">
                        {m.direction === "OUT" && m.sentBy && <span className="mr-1" title="Auteur du message">{m.sentBy.name} ·</span>}
                        {m.direction === "OUT" && !m.sentBy && m.autoStep && (
                          <span className="mr-1" title="Envoyé automatiquement au nom du conseiller">Accueil automatique ·</span>
                        )}
                        {formatTime(m.createdAt)}
                        {m.direction === "OUT" && <StatusMark status={m.status} />}
                      </p>
                      {m.status === "failed" && (m.errorCode || m.errorTitle) && (
                        <p className="text-[11px] text-rose-600 mt-0.5" title={m.errorTitle ?? undefined}>{failureHint(m.errorCode, m.errorTitle)}</p>
                      )}
                      {confirmDelete === m.id && (
                        <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs text-rose-800 whitespace-normal">
                          <p>
                            Supprimer ce message{m.media ? " et son fichier" : ""} d&apos;AssurPilot ? Le client le garde sur son
                            téléphone : WhatsApp ne permet pas de le lui retirer.
                          </p>
                          <div className="mt-1.5 flex gap-2 justify-end">
                            <button type="button" className="btn btn-secondary text-xs py-0.5 px-2" disabled={deleting} onClick={() => setConfirmDelete(null)}>
                              Annuler
                            </button>
                            <button
                              type="button"
                              className="rounded-md bg-rose-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                              disabled={deleting}
                              onClick={() => void deleteMessage(m.id)}
                            >
                              {deleting ? "Suppression…" : "Supprimer"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    {detail.canDelete && m.direction === "IN" && (
                      <MessageMenu
                        open={menuFor === m.id}
                        onToggle={() => setMenuFor(menuFor === m.id ? null : m.id)}
                        onDelete={() => { setMenuFor(null); setConfirmDelete(m.id); }}
                        align="left"
                      />
                    )}
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>

              <div className="border-t border-slate-200 p-3 space-y-2">
                <p className="text-xs text-slate-500">
                  Envoi depuis {detail.activeNumber.label}
                  {detail.activeNumber.displayNumber ? ` (${detail.activeNumber.displayNumber})` : ""} ·{" "}
                  {detail.composer.state === "open" && detail.window.closesAt
                    ? `fenêtre 24 h ouverte jusqu'à ${formatTime(detail.window.closesAt)}`
                    : detail.composer.state === "awaiting_reply"
                      ? "en attente de la réponse du client"
                      : freeTemplate
                        ? "plus de 24 h sans message du client : un seul message, puis attendre sa réponse"
                        : "fenêtre 24 h fermée sur ce numéro : modèle uniquement"}
                </p>
                {!detail.canReply ? (
                  <p className="text-sm text-slate-500">
                    Lecture seule : seul le conseiller de ce client, son responsable ou un administrateur peut écrire.
                  </p>
                ) : detail.composer.state === "awaiting_reply" ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    Un message a été envoyé au client : la conversation s&apos;ouvrira dès qu&apos;il répondra. Aucun autre envoi
                    n&apos;est possible d&apos;ici là.
                    {detail.composer.awaitingUntil && (
                      <> Sans réponse, un nouveau modèle pourra être envoyé à partir du {formatTime(detail.composer.awaitingUntil)}.</>
                    )}
                  </div>
                ) : (
                  <>
                    {detail.composer.state === "open" && (
                      <div
                        className={`space-y-2 rounded-lg ${dragOver ? "ring-2 ring-brand-300 bg-brand-50" : ""}`}
                        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                        onDragLeave={() => setDragOver(false)}
                        onDrop={(e) => { e.preventDefault(); setDragOver(false); void pickFile(e.dataTransfer.files?.[0]); }}
                      >
                        {pending && <PendingFile file={pending} onRemove={() => setPending(null)} />}
                        <div className="flex gap-2">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept={ACCEPT}
                            className="hidden"
                            onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary self-end"
                            title="Joindre une image, un document, un audio ou une vidéo (4 Mo au plus)"
                            disabled={sending}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <UiIcon name="paperclip" />
                          </button>
                          <textarea
                            className="input flex-1 min-h-[44px]"
                            rows={2}
                            placeholder={pending && !pending.type.startsWith("audio/") ? "Légende (facultative)…" : "Votre message… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)"}
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            onPaste={(e) => {
                              const f = Array.from(e.clipboardData.files ?? [])[0];
                              if (f) { e.preventDefault(); void pickFile(f); }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                if (sending) return;
                                if (pending) void sendFile();
                                else if (text.trim()) void send("text");
                              }
                            }}
                          />
                          <VoiceRecorder disabled={sending || !!pending} onRecorded={(f) => setPending(f)} onError={setSendError} />
                          <button
                            className="btn btn-primary self-end"
                            disabled={sending || (!pending && !text.trim())}
                            onClick={() => void (pending ? sendFile() : send("text"))}
                          >
                            {sending ? "Envoi…" : "Envoyer"}
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Glissez-déposez ou collez une image ici. Images, PDF, Word, Excel, audio et vidéos MP4, 4 Mo au plus.
                        </p>
                      </div>
                    )}
                    {detail.composer.state === "template_required" && freeTemplate && (
                      <div className="space-y-2">
                        <div className="flex gap-2">
                          <textarea
                            className="input flex-1 min-h-[44px]"
                            rows={2}
                            maxLength={FREE_TEXT_MAX}
                            aria-label="Votre message"
                            placeholder="Votre message…"
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                if (!sending && text.trim() && adviser) void send("free");
                              }
                            }}
                          />
                          <button className="btn btn-primary self-end" disabled={sending || !text.trim() || !adviser} onClick={() => void send("free")}>
                            {sending ? "Envoi…" : "Envoyer"}
                          </button>
                        </div>
                        {text.trim() && (
                          <div>
                            <p className="text-xs font-medium text-slate-500 mb-1">Le client recevra</p>
                            <div className="rounded-2xl px-3 py-2 text-sm bg-emerald-50 border border-emerald-100 whitespace-pre-wrap break-words text-slate-800">
                              <PreviewText body={freeTemplate.body ?? ""} params={freeParams(freeTemplate)} />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    <div className="space-y-2">
                      <SearchSelect
                        className="w-64"
                        aria-label="Envoyer un modèle"
                        searchPlaceholder="Rechercher un modèle…"
                        value={templateName}
                        onChange={setTemplateName}
                        options={[
                          { value: "", label: "Envoyer un modèle…", pinned: true },
                          ...usable.map((t) => ({ value: t.name, label: t.label, hint: `(${t.name})` })),
                        ]}
                      />
                      {meta && usable.length === 0 && (
                        <p className="text-[11px] text-amber-700">Aucun modèle approuvé pour le pôle de ce conseiller.</p>
                      )}
                      {template && (
                        <>
                          <WhatsAppTemplateFields template={template} params={params} onChange={setParams} adviser={adviser} />
                          <button
                            className="btn btn-secondary"
                            disabled={sending || !templateReady(template, params, adviser)}
                            onClick={() => void send("template")}
                          >
                            Envoyer le modèle
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
                {sendError && <p className="text-sm text-rose-700">{sendError}</p>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
