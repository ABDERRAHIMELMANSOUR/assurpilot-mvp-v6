"use client";
// src/components/ui/LoginApprovalsPanel.tsx
//
// Conseillers waiting for their sign-in to be accepted (src/lib/loginApproval.ts),
// on every page of the dashboard of a responsable (their own conseillers) and of
// an administrator (everyone). A panel at the bottom left lists the requests with
// Accepter / Refuser; it folds into a small badge. A new request rings the same
// chime as the WhatsApp alerts (if sound is on) and raises an alert toast.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { errorMessage, fetchJson } from "@/lib/fetchJson";
import { usePolling } from "@/lib/usePolling";
import { playChime, soundEnabled } from "@/lib/whatsapp/notify";
import { useToast } from "@/components/ui/Toast";

type Pending = {
  id: string; userId: string; name: string; email: string; coachName: string | null;
  ip: string; device: string; createdAt: string; expiresAt: string;
};

const POLL_MS = 10_000;

function minutesLeft(iso: string, now: number): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 60_000));
}

function since(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "à l'instant";
  return `il y a ${Math.floor(s / 60)} min`;
}

export default function LoginApprovalsPanel() {
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  const isApprover = role === "ADMINISTRATEUR" || role === "SUPERVISEUR";
  const isAdmin = role === "ADMINISTRATEUR";
  const toast = useToast();
  const [items, setItems] = useState<Pending[]>([]);
  const [active, setActive] = useState(true);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const known = useRef<Set<string> | null>(null);
  const toastRef = useRef(toast);
  useEffect(() => { toastRef.current = toast; });

  const load = useCallback(async () => {
    try {
      const data = await fetchJson<{ mode: string; pending: Pending[] }>("/api/login-approvals");
      if (data.mode !== "approval") { setActive(false); setItems([]); return; }
      const fresh = data.pending.filter((p) => known.current && !known.current.has(p.id));
      if (fresh.length) {
        setOpen(true);
        if (soundEnabled()) playChime();
        toastRef.current.alert(
          fresh.length === 1
            ? `${fresh[0].name} demande à se connecter`
            : `${fresh.length} conseillers demandent à se connecter`
        );
      }
      known.current = new Set(data.pending.map((p) => p.id));
      setItems(data.pending);
      setNow(Date.now());
    } catch {
      // Silent: the next round tries again.
    }
  }, []);

  useEffect(() => { if (isApprover) void load(); }, [isApprover, load]);
  usePolling(load, POLL_MS, isApprover && active);
  // Keeps "il y a …" and the countdown moving between two rounds.
  usePolling(() => setNow(Date.now()), 15_000, items.length > 0);

  async function decideOne(p: Pending, decision: "accept" | "reject") {
    setBusy(p.id);
    try {
      await fetchJson("/api/login-approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: p.id, decision }),
      });
      toast.success(decision === "accept" ? `Connexion de ${p.name} acceptée` : `Connexion de ${p.name} refusée`);
    } catch (err) {
      toast.error(errorMessage(err, "Décision non enregistrée"));
    } finally {
      setBusy(null);
      setItems((list) => list.filter((x) => x.id !== p.id));
      void load();
    }
  }

  if (!isApprover || !active || items.length === 0) return null;

  const count = items.length;
  const title = `${count} connexion${count > 1 ? "s" : ""} en attente`;

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="fixed bottom-4 left-4 lg:left-[17rem] z-40 flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-medium text-amber-900 shadow-lift hover:bg-amber-100">
        <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-semibold text-white">{count}</span>
        {title}
      </button>
    );
  }

  return (
    <section aria-label="Connexions en attente de validation"
      className="fixed bottom-4 left-4 lg:left-[17rem] z-40 w-[calc(100vw-2rem)] max-w-sm rounded-xl border border-amber-300 bg-white shadow-lift">
      <header className="flex items-center justify-between gap-2 border-b border-amber-100 bg-amber-50 px-4 py-2.5 rounded-t-xl">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-semibold text-white">{count}</span>
          <h2 className="text-sm font-semibold text-amber-950">{title}</h2>
        </div>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-amber-800 hover:underline">Réduire</button>
      </header>
      <ul className="max-h-[50vh] overflow-y-auto divide-y divide-slate-100">
        {items.map((p) => (
          <li key={p.id} className="px-4 py-3">
            <p className="text-sm font-semibold text-ink truncate">{p.name}</p>
            <p className="text-xs text-slate-500 truncate">
              {p.email}{isAdmin ? ` · ${p.coachName ? `équipe de ${p.coachName}` : "sans responsable"}` : ""}
            </p>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {p.device}{p.ip ? ` · IP ${p.ip}` : ""} · {since(p.createdAt, now)} · expire dans {minutesLeft(p.expiresAt, now)} min
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" disabled={busy === p.id} onClick={() => decideOne(p, "accept")}
                className="btn btn-sm btn-primary flex-1">Accepter</button>
              <button type="button" disabled={busy === p.id} onClick={() => decideOne(p, "reject")}
                className="btn btn-sm btn-danger flex-1">Refuser</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
