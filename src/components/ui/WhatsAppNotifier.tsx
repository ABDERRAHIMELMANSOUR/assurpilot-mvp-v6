"use client";
// src/components/ui/WhatsAppNotifier.tsx
//
// Alerts for new WhatsApp messages from clients, on every page of the dashboard,
// shown like the coach-action alerts (the bell toast at the bottom right, see
// src/components/ui/Toast.tsx and src/lib/routingAlerts.ts): a chime (can be
// muted), the toast (a click opens the conversation), a browser notification when
// the tab is in the background (once the user has allowed them), the number of
// conversations with unread messages on the WhatsApp menu entry and in the tab
// title. Who is alerted is decided by the server (GET /api/whatsapp/notifications):
// the assigned adviser; their coach; the administrators (whole platform, or the
// queue only with their sidebar switch).
//
// Also mounted for teams without WhatsApp, where it only asks, once a minute, whether
// that changed. When it did (either way), the page's server parts are refreshed: the menu
// entry appears or disappears without a reload, and an open chat page closes.
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  NEW_MESSAGES_EVENT, OPEN_EVENT, alertScope, announceWhatsAppUnread, firstTimeSeen, isOpenAndVisible, playChime,
  soundEnabled, unlockAudio, useAlertScope, useWhatsAppSound, useWhatsAppUnread,
} from "@/lib/whatsapp/notify";
import { useToast } from "@/components/ui/Toast";
import { ROUTING_PAGE } from "@/lib/routingAlerts";
import UiIcon from "@/components/ui/UiIcon";

type Item = {
  messageId: string; conversationId: string; client: string; text: string; at: string;
  unassigned: boolean; owner: string | null;
};

/** Same rhythm as the coach-action alerts. */
const POLL_MS = 10_000;
/** A team without WhatsApp: only checks whether it now has one. */
const NO_ACCESS_POLL_MS = 60_000;
/** Meta's timestamp can be a little older than the arrival: ask again over this margin. */
const OVERLAP_MS = 2 * 60 * 1000;
/** At most this many toasts per round; the rest is summed up in one. */
const MAX_TOASTS = 3;
const TITLE_PREFIX = /\(\d+\+? WhatsApp\)\s*/;

const INBOX_PATH: Record<string, string> = {
  CONSEILLER: "/conseiller/whatsapp",
  SUPERVISEUR: "/superviseur/whatsapp",
  ADMINISTRATEUR: "/admin/whatsapp",
};

export default function WhatsAppNotifier({ hasWhatsApp }: { hasWhatsApp: boolean }) {
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  const inbox = INBOX_PATH[role];
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [scope] = useAlertScope();
  const unread = useWhatsAppUnread();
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
  }, [inbox, pathname, router]);

  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);
  const toastRef = useRef(toast);
  useEffect(() => { toastRef.current = toast; });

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

  // The tab title carries the count, so a waiting client is visible from another
  // tab. Not on the routing page, whose title already carries the coach actions.
  useEffect(() => {
    const base = document.title.replace(TITLE_PREFIX, "");
    document.title = unread > 0 && !pathname?.startsWith(ROUTING_PAGE) ? `(${unread > 99 ? "99+" : unread} WhatsApp) ${base}` : base;
  }, [unread, pathname]);

  useEffect(() => {
    if (!inbox) return;
    let stopped = false;
    let busy = false;

    const notify = (items: Item[]) => {
      const fresh = items.filter((m) => !shown.current.has(m.messageId));
      fresh.forEach((m) => shown.current.add(m.messageId));
      if (fresh.length) window.dispatchEvent(new CustomEvent(NEW_MESSAGES_EVENT));
      // Not for the conversation the user is reading, nor twice across tabs.
      const toShow = fresh.filter((m) => !isOpenAndVisible(m.conversationId) && firstTimeSeen(m.messageId));
      if (!toShow.length) return;

      if (soundEnabled()) playChime();
      for (const m of toShow.slice(-MAX_TOASTS)) {
        toastRef.current.whatsapp({
          title: m.client,
          message: m.text,
          tag: m.unassigned ? "Non attribuée" : m.owner ?? undefined,
          footer: "Nouveau message WhatsApp · cliquer pour ouvrir",
          onClick: () => openRef.current(m.conversationId),
        });
      }
      if (toShow.length > MAX_TOASTS) {
        toastRef.current.whatsapp({
          title: "WhatsApp",
          message: `… et ${toShow.length - MAX_TOASTS} autre(s) nouveau(x) message(s)`,
          footer: "Cliquer pour ouvrir les conversations",
          onClick: () => { if (inbox) router.push(inbox); },
        });
      }

      if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
        for (const m of toShow) {
          try {
            const n = new Notification(`WhatsApp · ${m.client}${m.unassigned ? " (non attribuée)" : m.owner ? ` (${m.owner})` : ""}`, {
              body: m.text,
              tag: `wa-${m.conversationId}`,
            });
            n.onclick = () => { window.focus(); openRef.current(m.conversationId); n.close(); };
          } catch {
            // Some browsers only allow notifications from a service worker: the toast is enough.
          }
        }
      }
    };

    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const params = new URLSearchParams();
        const since = lastNow.current === null ? null : Math.max(startedAt.current ?? 0, lastNow.current - OVERLAP_MS);
        if (since !== null) params.set("since", new Date(since).toISOString());
        if (role === "ADMINISTRATEUR" && alertScope() === "queue") params.set("scope", "queue");
        const qs = params.toString();
        const res = await fetch(`/api/whatsapp/notifications${qs ? `?${qs}` : ""}`, { cache: "no-store" });
        if (!res.ok || stopped) return;
        const data = (await res.json()) as { now: string; access?: boolean; unread?: number; items: Item[] };
        if (typeof data.access === "boolean" && data.access !== hasWhatsApp) {
          announceWhatsAppUnread(0);
          router.refresh();
          return;
        }
        if (!hasWhatsApp) return;
        const now = new Date(data.now).getTime();
        if (startedAt.current === null) startedAt.current = now;
        lastNow.current = now;
        announceWhatsAppUnread(data.unread ?? 0);
        if (data.items.length) notify(data.items);
      } catch {
        // Offline for a moment: the next round catches up (within the overlap).
      } finally {
        busy = false;
      }
    };

    void poll();
    // Keeps running in a background tab (the browser slows it down), for the notifications.
    const timer = setInterval(() => void poll(), hasWhatsApp ? POLL_MS : NO_ACCESS_POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
    // The admin's switch restarts the round at once (the badge follows it).
  }, [inbox, role, scope, router, hasWhatsApp]);

  return null;
}

/** Sidebar controls: the sound switch and the browser notifications permission. */
export function WhatsAppAlertSettings({ isAdmin = false }: { isAdmin?: boolean }) {
  const [sound, setSound] = useWhatsAppSound();
  const [scope, setScope] = useAlertScope();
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
      {isAdmin && (
        <button type="button" className={cls} onClick={() => setScope(scope === "all" ? "queue" : "all")}
          title={scope === "all"
            ? "Vous êtes alerté pour chaque message client de la plateforme. Cliquer pour n'être alerté que pour la file non attribuée et vos conversations."
            : "Vous n'êtes alerté que pour la file non attribuée et vos conversations. Cliquer pour être alerté pour toute la plateforme."}>
          <UiIcon name="bell" className="w-3.5 h-3.5" />{scope === "all" ? "Alertes : toute la plateforme" : "Alertes : file seulement"}
        </button>
      )}
      {perm === "default" && (
        <button type="button" className={cls} onClick={() => void askPermission()}><UiIcon name="monitor" className="w-3.5 h-3.5" />Activer les notifications du navigateur</button>
      )}
      {perm === "denied" && (
        <p className="px-3 py-1 text-[11px] text-slate-500">Notifications du navigateur bloquées (réglage du site dans le navigateur).</p>
      )}
    </div>
  );
}
