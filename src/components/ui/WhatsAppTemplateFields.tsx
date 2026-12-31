"use client";
// src/components/ui/WhatsAppTemplateFields.tsx
//
// The variables of a WhatsApp template and a preview of the exact message the
// client will receive. The adviser variable ({{2}} in the ALM templates) is
// shown read-only: the server always fills it with the conseiller's name.
import { renderTemplate } from "@/lib/whatsapp/rules";

export type TemplateInfo = {
  name: string;
  label: string;
  status: string | null;
  category: string | null;
  language: string;
  body: string | null;
  params: number | null;
  adviserParam: number | null;
  freeParam: number | null;
  wabaId: string;
  sendable: boolean;
  poles: string[];
};

export const CATEGORY_LABEL: Record<string, string> = {
  UTILITY: "Utilitaire",
  MARKETING: "Marketing",
  AUTHENTICATION: "Authentification",
};

/** The params as they will be sent: the adviser's slot filled in. */
export function withAdviser(t: TemplateInfo, params: string[], adviser: string): string[] {
  const out = [...params];
  if (t.adviserParam) {
    while (out.length < t.adviserParam) out.push("");
    out[t.adviserParam - 1] = adviser;
  }
  return out;
}

/** True when every variable the user must type is filled. */
export function templateReady(t: TemplateInfo, params: string[], adviser: string): boolean {
  const full = withAdviser(t, params, adviser);
  if (t.params !== null && full.length !== t.params) return false;
  return full.every((p) => p.trim() !== "");
}

export function emptyParams(t: TemplateInfo | null): string[] {
  return t?.params ? Array(t.params).fill("") : [];
}

const PARAM_HINT: Record<number, string> = { 1: "Civilité + nom du client (ex. M. Dupont)" };

export default function WhatsAppTemplateFields({
  template,
  params,
  onChange,
  adviser,
}: {
  template: TemplateInfo;
  params: string[];
  onChange: (next: string[]) => void;
  adviser: string;
}) {
  const full = withAdviser(template, params, adviser);
  const set = (i: number, v: string) => onChange(full.map((x, j) => (j === i ? v : x)));

  return (
    <div className="space-y-3">
      {template.params === null ? (
        <label className="block">
          <span className="text-xs text-slate-500">Variables, séparées par « ; » (nombre inconnu)</span>
          <input
            className="input w-full mt-1"
            value={params.join(";")}
            onChange={(e) => onChange(e.target.value ? e.target.value.split(";") : [])}
          />
        </label>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {full.map((p, i) => {
            const isAdviser = template.adviserParam === i + 1;
            return (
              <label key={i} className="block">
                <span className="text-xs text-slate-500">
                  {`{{${i + 1}}}`} · {isAdviser ? "Conseiller (automatique)" : PARAM_HINT[i + 1] ?? "Variable"}
                </span>
                <input
                  className={`input w-full mt-1 ${isAdviser ? "bg-slate-50 text-slate-600" : ""}`}
                  value={isAdviser ? adviser || "—" : p}
                  readOnly={isAdviser}
                  onChange={(e) => !isAdviser && set(i, e.target.value)}
                />
              </label>
            );
          })}
        </div>
      )}

      <div>
        <p className="text-xs font-medium text-slate-500 mb-1">Aperçu du message envoyé</p>
        <div className="rounded-2xl px-3 py-2 text-sm bg-emerald-50 border border-emerald-100 whitespace-pre-wrap break-words text-slate-800">
          {template.body !== null ? (
            <PreviewText body={template.body} params={full} />
          ) : (
            <span className="text-slate-500">
              Texte du modèle indisponible (Meta non joignable). Variables envoyées :{" "}
              {full.filter(Boolean).join(" · ") || "aucune"}
            </span>
          )}
        </div>
        <p className="text-[11px] text-slate-400 mt-1">
          {template.name} · {template.language}
          {template.category ? ` · ${CATEGORY_LABEL[template.category] ?? template.category}` : ""}
          {template.status && template.status !== "APPROVED" ? ` · statut Meta : ${template.status}` : ""}
        </p>
      </div>
    </div>
  );
}

/** The rendered body, with any variable still empty highlighted. */
export function PreviewText({ body, params }: { body: string; params: string[] }) {
  const text = renderTemplate(body, params);
  const parts = text.split(/(\{\{\s*\d+\s*\}\})/g);
  return (
    <>
      {parts.map((part, i) =>
        /^\{\{\s*\d+\s*\}\}$/.test(part) ? (
          <span key={i} className="px-1 rounded bg-amber-100 text-amber-800">{part}</span>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}
