"use client";
import { useEffect, useState, useCallback } from "react";
import { phonesLabel } from "@/lib/phone";

type UserActivity = {
  id: string; prenom: string; nom: string; email: string; phoneNumber?: string; phoneNumber2?: string;
  isActive: boolean; lastLoginAt: string | null;
  loginLogs: { id: string; createdAt: string; ip: string }[];
};

function timeAgo(d: string): string {
  const diff = Date.now() - new Date(d).getTime();
  const mins = Math.floor(diff/60000), h = Math.floor(mins/60), days = Math.floor(h/24);
  if (mins < 2) return "À l'instant";
  if (mins < 60) return `Il y a ${mins} min`;
  if (h < 24) return `Il y a ${h}h`;
  if (days === 1) return "Hier";
  return `Il y a ${days} jours`;
}

function dot(lastLoginAt: string | null) {
  if (!lastLoginAt) return { cls: "bg-slate-300", label: "Jamais connecté" };
  const h = (Date.now() - new Date(lastLoginAt).getTime()) / 3600000;
  if (h < 1)  return { cls: "bg-emerald-500",  label: "En ligne récemment" };
  if (h < 8)  return { cls: "bg-green-300",  label: "Actif aujourd'hui" };
  if (h < 48) return { cls: "bg-yellow-400", label: "Actif hier" };
  return { cls: "bg-slate-300", label: "Inactif" };
}

export default function CoachActivitePage() {
  const [users,    setUsers]    = useState<UserActivity[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const data = await fetch("/api/activity").then((r) => r.json());
    setUsers(Array.isArray(data) ? data : []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl mx-auto">
      <div className="mb-6">
        <h1 className="page-title">Activité de l'équipe</h1>
        <p className="page-subtitle">Dernières connexions de vos conseillers</p>
      </div>

      {loading ? (
        <div className="space-y-2 animate-pulse">
          {[...Array(3)].map((_, i) => <div key={i} className="h-14 bg-slate-100 rounded-xl" />)}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="divide-y divide-slate-100">
            {users.length === 0 && (
              <p className="p-8 text-center text-sm text-slate-400">Aucun conseiller dans votre équipe.</p>
            )}
            {users.map((u) => {
              const d = dot(u.lastLoginAt);
              const open = expanded === u.id;
              return (
                <div key={u.id}>
                  <div className="px-5 py-3.5 flex items-center gap-3 hover:bg-slate-50 cursor-pointer"
                    onClick={() => setExpanded(open ? null : u.id)}>
                    <div className="w-8 h-8 rounded-full bg-brand-50 flex items-center justify-center text-xs font-semibold text-brand-700 flex-shrink-0">
                      {u.prenom[0]}{u.nom[0]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-slate-900">{u.prenom} {u.nom}</p>
                      <p className="text-xs text-slate-400 font-mono">{phonesLabel(u) || u.email}</p>
                    </div>
                    <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${d.cls}`} title={d.label} />
                    <div className="text-right min-w-[90px]">
                      {u.lastLoginAt
                        ? <p className="text-xs font-medium text-slate-700">{timeAgo(u.lastLoginAt)}</p>
                        : <p className="text-xs text-slate-400 italic">Jamais</p>}
                    </div>
                    <svg className={`w-4 h-4 text-slate-400 flex-shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
                      fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                  {open && (
                    <div className="px-5 pb-4 bg-slate-50 border-t border-slate-100">
                      <p className="text-sm font-semibold text-ink mt-3 mb-2">
                        Connexions récentes
                      </p>
                      {u.loginLogs.length === 0
                        ? <p className="text-xs text-slate-400 italic">Aucune connexion enregistrée</p>
                        : u.loginLogs.map((log) => (
                          <div key={log.id} className="flex items-center gap-2 text-xs text-slate-600 mb-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                            <span>
                              {new Date(log.createdAt).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })}
                              {" à "}
                              {new Date(log.createdAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
