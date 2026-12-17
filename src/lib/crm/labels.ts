// src/lib/crm/labels.ts — CRM wording shared by the server and the pages (no Node imports here).

export const WA_STATUS_LABEL: Record<string, string> = {
  NON_ENVOYE: "Non envoyé",
  SANS_CONSENTEMENT: "Sans consentement",
  FIXE: "Fixe",
  CPA_SANS_NUMERO: "CPA sans numéro",
  EN_ATTENTE: "En attente (créneau)",
  ENVOYE: "Envoyé",
  DELIVRE: "Délivré",
  LU: "Lu",
  REPONDU: "A répondu",
  ECHEC: "Échec",
  STOP: "STOP",
  TEST: "Lead TEST",
  COUPE: "Envois coupés",
  IGNORE: "Non envoyé (règle)",
};

/** Badge colour of each WhatsApp status in the lists. */
export const WA_STATUS_TONE: Record<string, string> = {
  REPONDU: "badge-green", LU: "badge-green", DELIVRE: "badge-blue", ENVOYE: "badge-blue",
  EN_ATTENTE: "badge-yellow", ECHEC: "badge-red", STOP: "badge-red",
};

export const PRODUIT_LABELS: Record<string, string> = { SANTE: "Santé", AUTO: "Auto", AUTRE: "Non classé" };

/** Meta Lead Ads (src/lib/crm/metaLeadRules.ts). */
export const PLATFORM_LABELS: Record<string, string> = { fb: "Facebook", ig: "Instagram", msg: "Messenger", an: "Audience Network", wa: "WhatsApp" };
export const PHONE_VERIFIED_LABEL: Record<string, string> = { VERIFIE: "Vérifié par SMS", IGNORE: "Vérification SMS ignorée", "": "Non transmise par Meta" };

export const SEND_KIND_LABEL: Record<string, string> = { BIENVENUE: "Bienvenue", FETE: "Fête", ANNIVERSAIRE: "Anniversaire" };
export const SEND_STATE_LABEL: Record<string, string> = { SENT: "Envoyé", SKIPPED: "Non envoyé", FAILED: "Refusé par Meta", PENDING: "En cours" };

export const PARAM_LABEL: Record<string, string> = {
  nom_whatsapp: "Prénom (ou « Client »)",
  civilite_nom_whatsapp: "Civilité + nom",
  birthdate_whatsapp: "Date de naissance",
  situation_mutuelle_whatsapp: "Situation mutuelle",
  echeance_souscription_whatsapp: "Échéance",
  regime_whatsapp: "Régime",
  besoins_whatsapp: "Besoins",
};

export const FETE_LABELS: Record<string, string> = { NOEL: "Noël", NOUVEL_AN: "Nouvel An" };
