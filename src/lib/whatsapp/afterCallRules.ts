// src/lib/whatsapp/afterCallRules.ts
//
// The automatic WhatsApp message sent after an adviser qualifies a call
// (src/lib/whatsapp/afterCall.ts), as pure functions: no database, no network, so the
// wording and the guards can be checked on their own (scripts/check-wa-after-call.ts).
//
// Which qualification sends what:
//   CONTRATS                 -> CONTRAT      thanks + "write to me here or call my line"
//   NRP                      -> NRP          we tried to reach you from the standard;
//                                            messages or phone appointment? (2 reply buttons,
//                                            then the welcome journey of PR 24 takes over)
//   ORIENTATION, HORS_CIBLE  -> ORIENTATION  we could not follow up; our role; call or write
// Every other qualification sends nothing.
//
// After a call the client has not written on WhatsApp, so these are Meta TEMPLATES, approved
// in the WhatsApp Business Account of each pôle's number. The texts below are the ones to
// submit to Meta (and the preview shown in the app when Meta's own copy can't be read).
import type { RouteKey } from "@/lib/azzurRouting";

export const AFTER_CALL_KINDS = ["CONTRAT", "NRP", "ORIENTATION"] as const;
export type AfterCallKind = (typeof AFTER_CALL_KINDS)[number];

export const AFTER_CALL_LABEL: Record<AfterCallKind, string> = {
  CONTRAT: "Contrat",
  NRP: "NRP (ne répond pas)",
  ORIENTATION: "Orientation / Hors cible",
};

/** Qualification value (call_result_options.value) -> message. */
export const AFTER_CALL_BY_RESULT: Record<string, AfterCallKind> = {
  CONTRATS: "CONTRAT",
  CONTRAT_SIGNE: "CONTRAT",
  NRP: "NRP",
  ORIENTATION: "ORIENTATION",
  HORS_CIBLE: "ORIENTATION",
};

export function afterCallKindFor(resultat: string | null | undefined): AfterCallKind | null {
  return AFTER_CALL_BY_RESULT[String(resultat ?? "").trim().toUpperCase()] ?? null;
}

/** Template names, identical in every pôle's WhatsApp Business Account. */
export const AFTER_CALL_TEMPLATE: Record<AfterCallKind, string> = {
  CONTRAT: "alm_apres_appel_contrat",
  NRP: "alm_apres_appel_nrp",
  ORIENTATION: "alm_apres_appel_orientation",
};

/** Quick reply buttons of the NRP template: the same titles as the welcome's (PR 24). */
export const AFTER_CALL_NRP_BUTTONS = ["Par messages", "RDV téléphonique"] as const;

/** A client gets at most one automatic after-call message in this period. */
export const AFTER_CALL_CLIENT_GAP_MS = 7 * 24 * 60 * 60 * 1000;
/** No message if the WhatsApp conversation with this client was active in this period. */
export const AFTER_CALL_RECENT_CONVERSATION_MS = 7 * 24 * 60 * 60 * 1000;
/** No message for a call older than this (old imports, late re-qualifications). */
export const AFTER_CALL_MAX_CALL_AGE_MS = 48 * 60 * 60 * 1000;
/** Sending hours, Paris time, Monday to Saturday: [from, to). */
export const AFTER_CALL_HOURS = { from: 8, to: 20 } as const;

/**
 * Meta's number (33612345678) for a French mobile in any form the imports store it
 * ("33612345678", "0612345678", "+33 6 12 34 56 78"), or null: landlines, foreign
 * numbers and "anonymous" get no WhatsApp message.
 */
export function frenchMobileWaId(raw: string | null | undefined): string | null {
  let d = String(raw ?? "").replace(/[^\d]/g, "");
  if (d.startsWith("0033")) d = d.slice(4);
  else if (d.startsWith("33") && d.length === 11) d = d.slice(2);
  else if (d.startsWith("0") && d.length === 10) d = d.slice(1);
  else return null;
  return /^[67]\d{8}$/.test(d) ? `33${d}` : null;
}

/** "0612345678" for "33612345678" (the clientPhone key of wa_conversations). */
export function nationalOf(waId: string): string {
  return waId.startsWith("33") ? `0${waId.slice(2)}` : waId;
}

/** Inside the sending hours (Paris, Monday to Saturday, 8 h to 20 h)? */
export function inSendingHours(now: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  if (weekday === "Sun") return false;
  return hour >= AFTER_CALL_HOURS.from && hour < AFTER_CALL_HOURS.to;
}

/** "complémentaire santé" / "assurance auto" in the Orientation message. */
export function poleProduct(pole: RouteKey | null): string {
  return pole && pole.startsWith("AUTO") ? "de votre assurance auto" : "de votre complémentaire santé";
}

/** The template body as submitted to Meta for this pôle, with its {{n}} placeholders. */
export function afterCallTemplateBody(kind: AfterCallKind, pole: RouteKey | null): string {
  switch (kind) {
    case "CONTRAT":
      return (
        "Bonjour,\n\nMerci pour la confiance que vous nous accordez. Je suis {{1}}, votre conseiller.\n\n" +
        "Pour toute question ou tout besoin à l'avenir, vous pouvez m'écrire directement ici sur WhatsApp, ou m'appeler au {{2}}.\n\nÀ bientôt !"
      );
    case "NRP":
      return (
        "Bonjour,\n\nSuite à votre demande, nous avons tenté de vous joindre depuis notre standard au {{1}}, puis de vous rappeler, sans réponse.\n\n" +
        "Je suis {{2}}, votre conseiller. Préférez-vous continuer par messages ici sur WhatsApp, ou fixer un rendez-vous pour être rappelé au moment qui vous convient ?"
      );
    case "ORIENTATION":
      return (
        "Bonjour,\n\nMerci pour votre appel et pour l'échange que nous avons eu. Nous sommes désolés de ne pas avoir pu donner une suite favorable à votre demande cette fois-ci.\n\n" +
        `Notre rôle est de vous accompagner et de vous conseiller dans le choix ${poleProduct(pole)}.\n\n` +
        "Si un jour vous avez besoin d'un conseil ou d'une réponse à une question, appelez notre standard au {{1}} ou écrivez-nous ici sur WhatsApp, à tout moment.\n\nBonne journée."
      );
  }
}

/** The template variables, in order: {{1}}, {{2}}... */
export function afterCallParams(kind: AfterCallKind, v: { adviser: string; adviserPhone: string; standard: string }): string[] {
  switch (kind) {
    case "CONTRAT":
      return [v.adviser, v.adviserPhone || v.standard];
    case "NRP":
      return [v.standard, v.adviser];
    case "ORIENTATION":
      return [v.standard];
  }
}

export type AfterCallInput = {
  resultat: string;
  callStartedAt: Date;
  callerNumber: string;
  adviserId: string | null;
  adviserName: string;
  pole: RouteKey | null;
  poleHasNumber: boolean;
  standard: string;
};

/**
 * Why nothing is sent for this call (a French sentence for the journal), or null when it may
 * go on to the database checks (recent message, active conversation, template approved).
 */
export function afterCallBlocker(input: AfterCallInput, now: Date = new Date()): string | null {
  if (!input.adviserId || !input.adviserName) return "appel sans conseiller attribué";
  if (now.getTime() - input.callStartedAt.getTime() > AFTER_CALL_MAX_CALL_AGE_MS) return "appel de plus de 48 h";
  if (!frenchMobileWaId(input.callerNumber)) return "numéro qui n'est pas un mobile français";
  if (!input.pole) return "pôle de l'appel inconnu";
  if (!input.poleHasNumber) return "pas de numéro WhatsApp pour ce pôle";
  if (!input.standard) return "numéro du standard inconnu";
  if (!inSendingHours(now)) return "hors des heures d'envoi (lun.-sam., 8 h-20 h, heure de Paris)";
  return null;
}

/**
 * Pôles where the after-call message runs. CPA (Santé CPA, Auto CPA) is left out until its
 * WhatsApp numbers and templates exist at Meta: its calls are ignored, with no row, no send, no error.
 */
export const AFTER_CALL_POLES: readonly RouteKey[] = ["SANTE_ALM", "AUTO_ALM"];

export function afterCallPoleActive(pole: RouteKey | null): boolean {
  return !!pole && AFTER_CALL_POLES.includes(pole);
}
