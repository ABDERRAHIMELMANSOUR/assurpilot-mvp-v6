// src/lib/whatsapp/replyState.ts
//
// Where each conversation stands, from its last message:
//   - "waiting": the client wrote last, nobody has answered yet;
//   - "seen"   : we wrote last and WhatsApp says the client read it (blue ticks),
//                but they have not answered.
// Left out of "last message": messages deleted from the CRM, our failed sends (the
// client never got them, so they are still waiting) and reactions (a 👍 is not a
// question to answer, nor an answer).
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { ReplyState } from "@/lib/whatsapp/replyStateLabels";
export { isReplyState, type ReplyState } from "@/lib/whatsapp/replyStateLabels";

const LAST_MESSAGE = Prisma.sql`
  SELECT DISTINCT ON (m."conversationId") m."conversationId" AS id, m."direction", m."status"
  FROM public."wa_messages" m
  WHERE m."deletedAt" IS NULL
    AND m."type" <> 'reaction'
    AND NOT (m."direction" = 'OUT' AND m."status" = 'failed')`;

/** Ids of every conversation in each state, in one pass (the caller adds the viewer's scope). */
export async function conversationIdsByState(): Promise<Record<ReplyState, string[]>> {
  const rows = await prisma.$queryRaw<{ id: string; direction: string; status: string }[]>`
    SELECT t.id, t."direction", t."status" FROM (${LAST_MESSAGE} ORDER BY m."conversationId", m."createdAt" DESC) t
    WHERE t."direction" = 'IN' OR (t."direction" = 'OUT' AND t."status" = 'read')`;
  const out: Record<ReplyState, string[]> = { waiting: [], seen: [] };
  for (const r of rows) out[r.direction === "IN" ? "waiting" : "seen"].push(r.id);
  return out;
}

/** The state of each of these conversations; those in neither state are left out. */
export async function replyStatesOf(ids: string[]): Promise<Map<string, ReplyState>> {
  if (!ids.length) return new Map();
  const rows = await prisma.$queryRaw<{ id: string; direction: string; status: string }[]>`
    SELECT t.id, t."direction", t."status" FROM (
      ${LAST_MESSAGE} AND m."conversationId" IN (${Prisma.join(ids)})
      ORDER BY m."conversationId", m."createdAt" DESC
    ) t`;
  const out = new Map<string, ReplyState>();
  for (const r of rows) {
    if (r.direction === "IN") out.set(r.id, "waiting");
    else if (r.direction === "OUT" && r.status === "read") out.set(r.id, "seen");
  }
  return out;
}
