// src/lib/whatsapp/optout.ts
//
// The STOP list shared by every automatic WhatsApp message: the CRM (welcome of a web lead,
// fêtes, birthdays), the welcome of new clients (welcome.ts) and the message after a call
// (afterCall.ts). A number on the list gets no automatic message any more; advisers can still
// answer a client who writes first.
//
// A client is put on the list by writing STOP (or Arrêt, Désinscription...), by tapping Meta's
// "Stop promotions" button of a marketing template, by a deletion on request (GDPR: kept as a
// hash only) or by an administrator. One confirmation is sent back, once.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withCrmTables } from "@/lib/crm/tables";
import { isStopRequest, sha256, STOP_CONFIRMATION } from "@/lib/crm/rules";
import { accessToken } from "@/lib/whatsapp/config";
import { sendMessage } from "@/lib/whatsapp/graph";
import { preview } from "@/lib/whatsapp/rules";

export type OptoutSource = "MESSAGE" | "BOUTON" | "RGPD" | "ADMIN";

/** The key stored for a number deleted on request: no number in clear. */
export function hashedOptoutKey(waId: string): string {
  return `h:${sha256(`optout:${waId}`)}`;
}

/** Whether this number (33612345678) said STOP, in clear or as a hash. Fails closed. */
export async function isOptedOut(waId: string): Promise<boolean> {
  if (!waId) return false;
  try {
    const n = await withCrmTables(() => prisma.waOptout.count({ where: { waId: { in: [waId, hashedOptoutKey(waId)] } } }));
    return n > 0;
  } catch (error) {
    console.error("[optout] check failed:", error instanceof Error ? error.message : error);
    return true;
  }
}

/** Adds the number; true when it was not on the list yet. */
export async function recordOptout(waId: string, source: OptoutSource, detail = ""): Promise<boolean> {
  try {
    await withCrmTables(() => prisma.waOptout.create({ data: { waId, source, detail: detail.slice(0, 200) } }));
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return false;
    throw error;
  }
}

export async function removeOptout(waId: string): Promise<number> {
  const r = await withCrmTables(() => prisma.waOptout.deleteMany({ where: { waId: { in: [waId, hashedOptoutKey(waId)] } } }));
  return r.count;
}

/** Meta's quick reply of a marketing template that stops promotions. */
function isStopButton(type: string, body: string): boolean {
  if (type !== "button" && type !== "interactive") return false;
  return /stop|arr[eê]ter|promotions/i.test(body);
}

/**
 * For conversations that just received a client message: a STOP puts the number on the list,
 * marks its CRM leads STOP and sends one confirmation. Never throws.
 */
export async function handleStopMessages(conversationIds: string[]): Promise<void> {
  for (const id of conversationIds) {
    try {
      const conv = await prisma.waConversation.findUnique({ where: { id }, select: { id: true, waId: true } });
      if (!conv) continue;
      const last = await prisma.waMessage.findFirst({
        where: { conversationId: id, direction: "IN" },
        orderBy: { createdAt: "desc" },
        select: { body: true, type: true, phoneNumberId: true, createdAt: true },
      });
      if (!last || Date.now() - last.createdAt.getTime() > 10 * 60 * 1000) continue;
      const button = isStopButton(last.type, last.body);
      if (!button && !isStopRequest(last.body)) continue;

      const added = await recordOptout(conv.waId, button ? "BOUTON" : "MESSAGE", "demande du client");
      await withCrmTables(() =>
        prisma.webLead.updateMany({ where: { waId: conv.waId }, data: { waStatus: "STOP", waStatusAt: new Date() } })
      );
      if (!added || !accessToken() || !last.phoneNumberId) continue;
      // The client just wrote: the 24-hour window is open, a plain text may be sent.
      const saved = await prisma.waMessage.create({
        data: {
          conversationId: id, direction: "OUT", type: "text", body: STOP_CONFIRMATION,
          phoneNumberId: last.phoneNumberId, status: "pending", autoStep: "stop_confirm",
        },
        select: { id: true },
      });
      const result = await sendMessage(last.phoneNumberId, conv.waId, { kind: "text", body: STOP_CONFIRMATION });
      const at = new Date();
      await prisma.waMessage.update({
        where: { id: saved.id },
        data: result.ok
          ? { waMessageId: result.waMessageId, status: "sent", statusAt: at }
          : { status: "failed", statusAt: at, errorCode: result.code, errorTitle: result.title },
      });
      await prisma.waConversation.update({ where: { id }, data: { lastMessageAt: at, lastMessagePreview: preview(STOP_CONFIRMATION) } });
      console.info(`[optout] conversation ${id}: STOP recorded`);
    } catch (error) {
      console.error(`[optout] conversation ${id}:`, error instanceof Error ? error.message : error);
    }
  }
}
