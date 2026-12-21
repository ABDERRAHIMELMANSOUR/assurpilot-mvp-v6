// src/lib/whatsapp/replyStateLabels.ts
// The reply states of a conversation (src/lib/whatsapp/replyState.ts), without the
// database: usable in the browser.
export const REPLY_STATES = ["waiting", "seen"] as const;
export type ReplyState = (typeof REPLY_STATES)[number];

export function isReplyState(v: unknown): v is ReplyState {
  return typeof v === "string" && (REPLY_STATES as readonly string[]).includes(v);
}

export const REPLY_STATE_LABEL: Record<ReplyState, string> = {
  // "À répondre", not "en attente": "En attente du client" already names the
  // opposite case (after a template, we wait for the client).
  waiting: "À répondre",
  seen: "Vu sans réponse",
};
