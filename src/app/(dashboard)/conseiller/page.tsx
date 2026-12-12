"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import { useSession } from "next-auth/react";
import CallsTable from "@/components/ui/CallsTable";
import StatCard from "@/components/ui/StatCard";
import DateFilter, { DateFilterState, buildQueryString } from "@/components/ui/DateFilter";
import GroupToggle from "@/components/ui/GroupToggle";
import { withGroup } from "@/lib/query";
import { usePolling } from "@/lib/usePolling";
import { formatTaux, tauxGlobal } from "@/lib/rates";

const EMPTY_FILTER: DateFilterState = { period: "", dateFrom: "", dateTo: "" };

export default function ConseillerPage() {
  const { data: session } = useSession();
  const currentUserId = (session?.user as { userId?: string } | undefined)?.userId;
  const [calls,   setCalls]   = useState<any[]>([]);
  const [stats,   setStats]   = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [filter,  setFilter]  = useState<DateFilterState>(EMPTY_FILTER);
  const [grouped, setGrouped] = useState(true);

  // `silent`: the live refresh below, without the loading skeleton.
  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const qs = buildQueryString(filter);
    const [callsRes, statsRes] = await Promise.all([
      fetch("/api/calls" + withGroup(qs, grouped)),
      fetch("/api/analytics" + qs),
    ]);
    const callsBody = await callsRes.json().catch(() => null);
    const statsBody = await statsRes.json().catch(() => null);
    // A failed request returns `{ error: ... }`; assigning that to `calls`
    // makes every `.filter` below throw, so the shape is checked here.
    setCalls(Array.isArray(callsBody) ? callsBody : []);
    setStats(statsRes.ok ? statsBody : null);
    setLoading(false);
  }, [filter, grouped]);

  useEffect(() => { fetchData(); }, [fetchData]);
  // Calls notified by Keyyo appear by themselves (« En cours », then « Répondu » / « Manqué »).
  // Every 15 s: every 2 s cost one serverless call per second per open page (Vercel Hobby was
  // paused for it in Dec 2026), and Ringover/Keyyo no longer create calls live. A refresh still
  // running is not doubled.
  const polling = useRef(false);
  usePolling(async () => {
    if (polling.current) return;
    polling.current = true;
    try { await fetchData(true); } finally { polling.current = false; }
  }, 15_000);

  const user         = session?.user as any;
  const pendingCount = calls.filter((c) => !c.result).length;

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="mb-5 flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Bonjour, {user?.name?.split(" ")[0]} 👋</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}
          </p>
        </div>
        <DateFilter value={filter} onChange={setFilter} />
      </div>

      {pendingCount > 0 && (
        <div className="mb-5 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center gap-3">
          <svg className="w-5 h-5 text-amber-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <p className="text-sm text-amber-800">
            <strong>{pendingCount} appel{pendingCount > 1 ? "s" : ""}</strong> {pendingCount > 1 ? "nécessitent" : "nécessite"} un résultat.
          </p>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 mb-6 animate-pulse">
          {[...Array(6)].map((_, i) => <div key={i} className="h-24 bg-slate-100 rounded-xl" />)}
        </div>
      ) : stats && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 mb-6">
          <StatCard label="Total prospects" tone="brand" value={stats.prospects ?? stats.total}
            sub={`${stats.total} appel${stats.total > 1 ? "s" : ""} · ${stats.repondus} répondus`} />
          <StatCard label="Doublons" tone="amber" value={stats.doublons ?? 0}
            sub="appels répétés"
            subColor={(stats.doublons ?? 0) > 0 ? "text-amber-600" : "text-slate-400"} />
          <StatCard label="Contrats signés" tone="emerald" value={stats.contrats ?? 0}
            sub={`Taux global ${formatTaux(stats.tauxGlobal ?? tauxGlobal(stats.contrats ?? 0, stats.prospects ?? stats.total ?? 0))}`} subColor="text-emerald-600" />
          <StatCard label="Appels manqués" tone="rose" value={stats.manques}
            sub={stats.total > 0 ? `${Math.round((stats.manques / stats.total) * 100)}% du total` : "0%"}
            subColor={stats.manques > 0 ? "text-rose-500" : "text-slate-400"} />
          <StatCard label="Devis réalisés" tone="indigo" value={stats.devis}
            sub={`sur ${stats.total} appel${stats.total > 1 ? "s" : ""}`} subColor="text-indigo-600" />
          <StatCard label="Durée moyenne" tone="amber"
            value={`${Math.floor(stats.dureeMoyenne / 60)}:${(stats.dureeMoyenne % 60).toString().padStart(2, "0")}`}
            sub="min:sec par appel" />
        </div>
      )}

      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-700">Mes appels</h2>
        <div className="flex items-center gap-3">
          <GroupToggle value={grouped} onChange={setGrouped} />
          <span className="text-xs text-slate-400">
            {grouped
              ? `${calls.length} numéro${calls.length > 1 ? "s" : ""}`
              : `${calls.length} appel${calls.length > 1 ? "s" : ""}`}
          </span>
        </div>
      </div>

      {loading
        ? <div className="card p-8 text-center text-slate-400 text-sm animate-pulse">Chargement...</div>
        : <CallsTable
            calls={calls}
            allowResult
            allowTransfer
            currentUserId={currentUserId}
            showNotes
            onRefresh={() => fetchData()}
          />
      }
    </div>
  );
}
