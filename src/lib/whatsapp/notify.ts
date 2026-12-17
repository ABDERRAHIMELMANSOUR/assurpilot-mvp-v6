"use client";
// src/lib/whatsapp/notify.ts
//
// Browser side of the WhatsApp alerts (src/components/ui/WhatsAppNotifier.tsx):
// the sound switch (kept in this browser), the chime, the conversation the user is
// looking at (no alert for it), and "open this conversation" when the inbox is
// already on screen. Storage can be blocked (private window...): everything falls
// back to the defaults.
import { useEffect, useState } from "react";

const SOUND_KEY = "assurpilot:whatsapp:sound";
const SEEN_KEY = "assurpilot:whatsapp:notified";
const SOUND_EVENT = "assurpilot:whatsapp:sound";
export const OPEN_EVENT = "assurpilot:whatsapp:open";
/** Fired by the alerts when new client messages arrived: the chat panel refreshes at once. */
export const NEW_MESSAGES_EVENT = "assurpilot:whatsapp:new-messages";

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, on ? "on" : "off");
  } catch {
    // Not kept: applies to this page only.
  }
  window.dispatchEvent(new CustomEvent(SOUND_EVENT, { detail: on }));
}

/** The sound switch, shared by every component of the page and other tabs. */
export function useWhatsAppSound(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(soundEnabled());
    const local = (e: Event) => setOn((e as CustomEvent<boolean>).detail);
    const other = (e: StorageEvent) => { if (e.key === SOUND_KEY) setOn(e.newValue !== "off"); };
    window.addEventListener(SOUND_EVENT, local);
    window.addEventListener("storage", other);
    return () => {
      window.removeEventListener(SOUND_EVENT, local);
      window.removeEventListener("storage", other);
    };
  }, []);
  return [on, setSoundEnabled];
}

let ctx: AudioContext | null = null;

/** Browsers only allow sound after a click on the page: call this from one. */
export function unlockAudio(): void {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    // No sound on this browser.
  }
}

/** Two short notes, generated (no audio file to load). */
export function playChime(): void {
  try {
    unlockAudio();
    if (!ctx || ctx.state !== "running") return;
    const t0 = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = t0 + i * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.32);
    });
  } catch {
    // Sound is a bonus: the toast still shows.
  }
}

/**
 * True the first time a message is seen in this browser (several open tabs must not
 * ring several times). Keeps the last 300 ids.
 */
export function firstTimeSeen(messageId: string): boolean {
  try {
    const seen: string[] = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    if (seen.includes(messageId)) return false;
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen.slice(-299), messageId]));
    return true;
  } catch {
    return true;
  }
}

/** The conversation open in the inbox of this tab, if any. */
let openConversationId: string | null = null;
export function setOpenConversation(id: string | null): void {
  openConversationId = id;
}
export function isOpenAndVisible(id: string): boolean {
  return openConversationId === id && document.visibilityState === "visible";
}

/* ── Administrators: alerts for the whole platform, or the queue only ──────── */
const SCOPE_KEY = "assurpilot:whatsapp:alert-scope";
const SCOPE_EVENT = "assurpilot:whatsapp:alert-scope";
export type AlertScope = "all" | "queue";

export function alertScope(): AlertScope {
  try {
    return localStorage.getItem(SCOPE_KEY) === "queue" ? "queue" : "all";
  } catch {
    return "all";
  }
}

export function setAlertScope(scope: AlertScope): void {
  try {
    localStorage.setItem(SCOPE_KEY, scope);
  } catch {
    // Not kept: applies to this page only.
  }
  window.dispatchEvent(new CustomEvent(SCOPE_EVENT, { detail: scope }));
}

/** The administrator's alert switch, shared by the sidebar, the notifier and other tabs. */
export function useAlertScope(): [AlertScope, (scope: AlertScope) => void] {
  const [scope, setScope] = useState<AlertScope>("all");
  useEffect(() => {
    setScope(alertScope());
    const local = (e: Event) => setScope((e as CustomEvent<AlertScope>).detail);
    const other = (e: StorageEvent) => { if (e.key === SCOPE_KEY) setScope(e.newValue === "queue" ? "queue" : "all"); };
    window.addEventListener(SCOPE_EVENT, local);
    window.addEventListener("storage", other);
    return () => {
      window.removeEventListener(SCOPE_EVENT, local);
      window.removeEventListener("storage", other);
    };
  }, []);
  return [scope, setAlertScope];
}

/* ── Unread conversations, for the badge of the WhatsApp menu entry ───────── */
const UNREAD_EVENT = "assurpilot:whatsapp:unread";
let lastUnread = 0;

export function announceWhatsAppUnread(count: number): void {
  lastUnread = count;
  window.dispatchEvent(new CustomEvent<number>(UNREAD_EVENT, { detail: count }));
}

/** The count the notifier last read from the server. */
export function useWhatsAppUnread(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(lastUnread);
    const handler = (e: Event) => setCount((e as CustomEvent<number>).detail);
    window.addEventListener(UNREAD_EVENT, handler);
    return () => window.removeEventListener(UNREAD_EVENT, handler);
  }, []);
  return count;
}
