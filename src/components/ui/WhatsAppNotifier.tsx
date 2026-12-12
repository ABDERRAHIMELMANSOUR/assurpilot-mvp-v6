"use client";
// src/components/ui/WhatsAppNotifier.tsx
//
// Alerts for new WhatsApp messages from clients, on every page of the dashboard:
// a chime (can be muted), a side pop-up in AssurPilot, and a browser notification
// when the tab is in the background (once the user has allowed them). A click opens
// the conversation. Who is alerted is decided by the server
// (GET /api/whatsapp/notifications): the assigned adviser, and the administrators
// and coaches for the unassigned queue.
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  NEW_MESSAGES_EVENT, OPEN_EVENT, firstTimeSeen, isOpenAndVisible, playChime, soundEnabled, unlockAudio, useWhatsAppSound,
} from "@/lib/whatsapp/notify";
import UiIcon from "@/components/ui/UiIcon";

type Item = { messageId: string; conversationId: string; client: string; text: string; at: string; unassigned: boolean };

const POLL_MS = 15_000;
/** Meta's timestamp can be a little older than the arrival: ask again over this margin. */
const OVERLAP_MS = 2 * 60 * 1000;
const TOAST_MS = 12_000;
const MAX_TOASTS = 4;

const INBOX_PATH: Record<string, string> = {
  CONSEILLER: "/conseiller/whatsapp",
  SUPERVISEUR: "/superviseur/whatsapp",
  ADMINISTRATEUR: "/admin/whatsapp",
};

export default function WhatsAppNotifier() {
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  const inbox = INBOX_PATH[role];
  const router = useRouter();
  const pathname = usePathname();
  const [toasts, setToasts] = useState<Item[]>([]);
  const [sound, setSound] = useWhatsAppSound();
  const startedAt = useRef<number | null>(null);
  const lastNow = useRef<number | null>(null);
  const shown = useRef(new Set<string>());

  const open = useCallback((conversationId: string) => {
    if (!inbox) return;
    if (pathname === inbox) {
      window.history.replaceState(null, "", `${inbox}?c=${encodeURIComponent(conversationId)}`);
      window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: conversationId }));
    } else {
      router.push(`${inbox}?c=${encodeURIComponent(conversationId)}`);
    }
    setToasts((t) => t.filter((x) => x.conversationId !== conversationId));
  }, [inbox, pathname, router]);

  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);

  // Sound is only allowed after a click on the page.
  useEffect(() => {
    const unlock = () => unlockAudio();
    document.addEventListener("pointerdown", unlock, { once: true });
    document.addEventListener("keydown", unlock, { once: true });
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    if (!inbox) return;
    let stopped = false;

    const notify = (items: Item[]) => {
      const fresh = items.filter((m) => !shown.current.has(m.messageId));
      fresh.forEach((m) => shown.current.add(m.messageId));
      if (fresh.length) window.dispatchEvent(new CustomEvent(NEW_MESSAGES_EVENT));
      // Not for the conversation the user is reading, nor twice across tabs.
      const toShow = fresh.filter((m) => !isOpenAndVisible(m.conversationId) && firstTimeSeen(m.messageId));
      if (!toShow.length) return;

      if (soundEnabled()) playChime();
      setToasts((t) => [...t, ...toShow].slice(-MAX_TOASTS));
      toShow.forEach((m) => {
        setTimeout(() => setToasts((t) => t.filter((x) => x.messageId !== m.messageId)), TOAST_MS);
      });

      if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
        for (const m of toShow) {
          try {
            const n = new Notification(`WhatsApp · ${m.client}${m.unassigned ? " (non attribuée)" : ""}`, {
              body: m.text,
              tag: `wa-${m.conversationId}`,
            });
            n.onclick = () => { window.focus(); openRef.current(m.conversationId); n.close(); };
          } catch {
            // Some browsers only allow notifications from a service worker: the pop-up is enough.
          }
        }
      }
    };

    const poll = async () => {
      try {
        const since = lastNow.current === null ? null : Math.max(startedAt.current ?? 0, lastNow.current - OVERLAP_MS);
        const res = await fetch(`/api/whatsapp/notifications${since === null ? "" : `?since=${new Date(since).toISOString()}`}`, { cache: "no-store" });
        if (!res.ok || stopped) return;
        const data = (await res.json()) as { now: string; items: Item[] };
        const now = new Date(data.now).getTime();
        if (startedAt.current === null) startedAt.current = now;
        lastNow.current = now;
        if (data.items.length) notify(data.items);
      } catch {
        // Offline for a moment: the next round catches up (within the overlap).
      }
    };

    void poll();
    // Keeps running in a background tab (the browser slows it down), for the notifications.
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [inbox]);

  if (!toasts.length) return null;

  return (
    <div className="fixed top-4 right-4 z-[60] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]" aria-live="polite">
      {toasts.map((m) => (
        <div key={m.messageId} className="rounded-xl border border-emerald-200 bg-white shadow-lift overflow-hidden">
          <button type="button" onClick={() => open(m.conversationId)} className="w-full text-left px-3.5 pt-2.5 pb-2 hover:bg-emerald-50/60">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0" />
              <span className="text-sm font-semibold text-slate-900 truncate">{m.client}</span>
              {m.unassigned && <span className="badge text-[10px] bg-amber-50 text-amber-700 border-amber-200">Non attribuée</span>}
            </div>
            <p className="text-sm text-slate-600 mt-0.5 line-clamp-2 break-words">{m.text}</p>
            <p className="text-[11px] text-emerald-700 mt-1">Nouveau message WhatsApp · cliquer pour ouvrir</p>
          </button>
          <div className="flex items-center justify-between border-t border-slate-100 px-3.5 py-1 text-xs text-slate-500">
            <button type="button" onClick={() => setSound(!sound)} className="hover:text-slate-800" aria-pressed={sound}>
              <span className="inline-flex items-center gap-1"><UiIcon name={sound ? "bell" : "bellOff"} className="w-3.5 h-3.5" />{sound ? "Son activé" : "Son coupé"}</span>
            </button>
            <button type="button" onClick={() => setToasts((t) => t.filter((x) => x.messageId !== m.messageId))} className="hover:text-slate-800" aria-label="Fermer">
              Fermer
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Sidebar controls: the sound switch and the browser notifications permission. */
export function WhatsAppAlertSettings() {
  const [sound, setSound] = useWhatsAppSound();
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("unsupported");
  useEffect(() => { setPerm("Notification" in window ? Notification.permission : "unsupported"); }, []);

  async function askPermission() {
    try { setPerm(await Notification.requestPermission()); } catch { /* refused by the browser */ }
  }

  const cls = "w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-600 hover:text-ink hover:bg-slate-100 rounded-lg transition-colors";
  return (
    <div className="mb-1">
      <button type="button" className={cls} onClick={() => { unlockAudio(); setSound(!sound); if (!sound) playChime(); }} aria-pressed={sound}
        title="Son joué à chaque nouveau message WhatsApp d'un client">
        <UiIcon name={sound ? "bell" : "bellOff"} className="w-3.5 h-3.5" />{sound ? "Son WhatsApp activé" : "Son WhatsApp coupé"}
      </button>
      {perm === "default" && (
        <button type="button" className={cls} onClick={() => void askPermission()}><UiIcon name="monitor" className="w-3.5 h-3.5" />Activer les notifications du navigateur</button>
      )}
      {perm === "denied" && (
        <p className="px-3 py-1 text-[11px] text-slate-500">Notifications du navigateur bloquées (réglage du site dans le navigateur).</p>
      )}
    </div>
  );
}
