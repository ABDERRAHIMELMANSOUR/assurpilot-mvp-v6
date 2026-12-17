"use client";
// src/app/(dashboard)/crm/page.tsx — Relation client › CRM: the ALM and CPA website leads and the Meta Lead Ads leads.
// Tabs: Leads, Statistiques, À venir, Réglages (administrator). Data: /api/crm/*.
import { useState } from "react";
import CrmLeads from "@/components/crm/CrmLeads";
import CrmStats from "@/components/crm/CrmStats";
import CrmUpcoming from "@/components/crm/CrmUpcoming";
import CrmSettings from "@/components/crm/CrmSettings";
import { useSession } from "next-auth/react";

type Tab = "leads" | "stats" | "upcoming" | "settings";

export default function CrmPage() {
  const { data } = useSession();
  const isAdmin = data?.user.role === "ADMINISTRATEUR";
  const [tab, setTab] = useState<Tab>("leads");
  const tabs: { id: Tab; label: string }[] = [
    { id: "leads", label: "Leads" },
    { id: "stats", label: "Statistiques" },
    { id: "upcoming", label: "À venir" },
    ...(isAdmin ? [{ id: "settings" as Tab, label: "Réglages" }] : []),
  ];
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
      <div className="mb-4">
        <h1 className="page-title">CRM</h1>
        <p className="page-subtitle">Leads des sites ALM et CPA et des formulaires Meta (Santé, Auto), et messages WhatsApp automatiques.</p>
      </div>
      <div className="flex gap-1 border-b border-slate-200 mb-5 overflow-x-auto" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-3 h-9 text-sm whitespace-nowrap border-b-2 -mb-px ${tab === t.id ? "border-brand-500 text-ink font-semibold" : "border-transparent text-slate-500 hover:text-ink"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "leads" && <CrmLeads />}
      {tab === "stats" && <CrmStats />}
      {tab === "upcoming" && <CrmUpcoming />}
      {tab === "settings" && isAdmin && <CrmSettings />}
    </div>
  );
}
