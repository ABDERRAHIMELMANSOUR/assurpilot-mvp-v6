// src/lib/whatsapp/errors.ts
//
// What a failed WhatsApp message means for the adviser, in French. Meta returns an
// error code and an English title ("Message Undeliverable."), which says nothing
// about what to do next. Pure module: used by the chat panel in the browser.
// Codes: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes

const HINTS: Record<string, string> = {
  // The number cannot receive WhatsApp messages: no WhatsApp account, a landline,
  // an outdated app, or the client has not accepted WhatsApp's latest terms.
  "131026":
    "Non distribué : ce numéro ne reçoit pas WhatsApp (pas de compte WhatsApp, numéro fixe ou application pas à jour). Appelez le client ou vérifiez le numéro.",
  // Meta's per-client limit on marketing templates.
  "131049":
    "Non distribué par Meta : ce client a déjà reçu trop de messages de marque récemment. Réessayez dans quelques jours ou appelez-le.",
  "131047": "Fenêtre de 24 h fermée : seul un modèle peut être envoyé tant que le client n'a pas répondu.",
  "131050": "Le client a refusé les messages marketing de cette entreprise.",
  "131051": "Type de message non pris en charge par WhatsApp.",
  "131052": "Le fichier envoyé par le client n'a pas pu être téléchargé.",
  "131053": "Le fichier n'a pas pu être envoyé (format ou taille non acceptés par WhatsApp).",
  "132000": "Le modèle n'a pas le bon nombre de variables.",
  "132001": "Ce modèle n'existe pas (ou pas dans cette langue) sur le numéro qui écrit.",
  "132015": "Ce modèle est suspendu par Meta (qualité trop basse).",
  "132016": "Ce modèle est désactivé par Meta.",
  "130472": "Message non envoyé : Meta teste ce client dans un groupe de contrôle marketing.",
  "131031": "Le compte WhatsApp Business est bloqué par Meta.",
  "131042": "Problème de paiement sur le compte WhatsApp Business (Meta).",
  "10": "Configuration Meta : le numéro n'a pas accès au compte WhatsApp Business. Prévenez l'administrateur.",
  "190": "Configuration Meta : le jeton d'accès WhatsApp a expiré. Prévenez l'administrateur.",
};

/** The French explanation of a failed message, or Meta's own title when the code is unknown. */
export function failureHint(code: string | null | undefined, title: string | null | undefined): string {
  const hint = code ? HINTS[code.trim()] : undefined;
  return hint ?? (title || "Message non distribué.");
}
