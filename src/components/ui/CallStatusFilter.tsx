"use client";
// Dropdown filter of the call lists (« Appels de l'équipe », « Tous les appels »): one choice among
// the call STATUS (Reçu / Manqué / En cours) or its RESULT (Hors cible, NRP, Devis…, or « À
// qualifier »). Applied by the server (/api/calls ?statut= / ?resultat=), so it covers the whole
// period, not only the rows already on screen.
import { useEffect, useState } from "react";
import { withParam } from "@/lib/query";
import SearchSelect from "@/components/ui/SearchSelect";

type ResultOption = { value: string; label: string; isActive?: boolean };

/** "" = no filter; "statut:REPONDU"; "resultat:HORS_CIBLE"; "resultat:A_QUALIFIER". */
export type CallStatusChoice = string;

export const CALL_STATUTS: Array<{ value: string; label: string }> = [
  { value: "REPONDU", label: "Reçu (répondu)" },
  { value: "MANQUE", label: "Manqué" },
  { value: "EN_COURS", label: "En cours" },
];

/** Adds the choice (?statut= or ?resultat=) to a query string that may be empty or start with "?". */
export function withStatus(query: string, choice: CallStatusChoice): string {
  const [kind, value] = choice.split(":");
  if (!value || (kind !== "statut" && kind !== "resultat")) return query;
  return withParam(query, kind, value);
}

export default function CallStatusFilter({ value, onChange }: { value: CallStatusChoice; onChange: (v: CallStatusChoice) => void }) {
  const [options, setOptions] = useState<ResultOption[]>([]);
  useEffect(() => {
    fetch("/api/call-result-options")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setOptions(Array.isArray(d) ? d : []))
      .catch(() => setOptions([]));
  }, []);

  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
      <span className="whitespace-nowrap">Statut</span>
      <SearchSelect
        aria-label="Filtrer par statut"
        size="sm"
        className="w-48"
        searchPlaceholder="Rechercher un statut…"
        value={value}
        onChange={onChange}
        active={!!value}
        options={[
          { value: "", label: "Tous les statuts", pinned: true },
          ...CALL_STATUTS.map((s) => ({ value: `statut:${s.value}`, label: s.label, group: "Appel" })),
          { value: "resultat:A_QUALIFIER", label: "À qualifier (sans résultat)", group: "Résultat" },
          ...options.map((o) => ({
            value: `resultat:${o.value}`,
            label: o.label,
            hint: o.isActive === false ? "(désactivé)" : undefined,
            group: "Résultat",
          })),
        ]}
      />
    </label>
  );
}
