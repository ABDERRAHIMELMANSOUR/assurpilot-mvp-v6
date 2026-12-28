// src/lib/whatsapp/store.ts
//
// Turns Meta's webhook payloads into conversations and messages, and records
// the messages we send.
//
// Ownership of a NEW conversation follows the calls: the client belongs to the
// FIRST adviser who had their number on a call (the same person the
// "Déjà contacté par" badge names). A number nobody has called from goes to the
// unassigned queue, which only administrators see, until someone assigns it.
// When the WhatsApp dispatching is on, src/lib/whatsapp/dispatch.ts decides
// instead (that adviser if they are active, otherwise in turn).
import { Prisma } from "@prisma/client";
import { isAdPrefill } from "@/lib/whatsapp/adPrefill";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/phone";
import { entityOfTeamName, type Entity } from "@/lib/entity";
import { entityOfPole } from "@/lib/whatsapp/access";
import { slotForPhoneNumberId } from "@/lib/whatsapp/config";
import { nextStatus, preview } from "@/lib/whatsapp/rules";
import { inboundMedia } from "@/lib/whatsapp/media";
import { loadDispatchEnabled, lockDispatch, pickDispatchOwner } from "@/lib/whatsapp/dispatch";
import { loadWaAzzurSettings, poleOfNumber } from "@/lib/whatsapp/azzur";

// ─── Webhook payload (the parts we read) ─────────────────────────────────────
type WaContact = { wa_id?: string; profile?: { name?: string } };
type WaInbound = {
  from?: string;
  id?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  image?: { id?: string; mime_type?: string; caption?: string };
  video?: { id?: string; mime_type?: string; caption?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
  sticker?: { id?: string; mime_type?: string };
  document?: { id?: string; mime_type?: string; caption?: string; filename?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  reaction?: { emoji?: string };
  location?: { name?: string; address?: string; latitude?: number; longitude?: number };
  // Set when the client wrote from a Meta "click to WhatsApp" ad.
  referral?: { source_url?: string; source_id?: string; source_type?: string; headline?: string; ctwa_clid?: string };
};
type WaStatus = {
  id?: string;
  status?: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};
type WaValue = {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: WaContact[];
  messages?: WaInbound[];
  statuses?: WaStatus[];
};
export type WaWebhookPayload = {
  object?: string;
  entry?: { id?: string; changes?: { field?: string; value?: WaValue }[] }[];
};

export type IngestReport = {
  messages: number;
  duplicates: number;
  statuses: number;
  ignored: number;
  /** Ids of the new messages that carry a file to download (src/lib/whatsapp/media.ts). */
  media: string[];
  /** Conversations that received a new client message (AZZUR fiche check, src/lib/whatsapp/azzur.ts). */
  conversations: string[];
};

/** Readable text for any inbound message type. */
export function inboundText(m: WaInbound): string {
  switch (m.type) {
    case "text": return m.text?.body ?? "";
    case "image": return m.image?.caption || "[Image]";
    case "video": return m.video?.caption || "[Vidéo]";
    case "document": return m.document?.caption || `[Document${m.document?.filename ? ` : ${m.document.filename}` : ""}]`;
    case "audio": return "[Message vocal]";
    case "sticker": return "[Sticker]";
    case "button": return m.button?.text ?? "[Bouton]";
    case "interactive": return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "[Réponse]";
    case "reaction": return m.reaction?.emoji ? `[Réaction ${m.reaction.emoji}]` : "[Réaction]";
    case "location": return m.location?.name || m.location?.address || "[Position]";
    default: return `[${m.type ?? "message"}]`;
  }
}

function tsToDate(ts: string | undefined): Date {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

/** Meta wa_id -> digits only. */
export function cleanWaId(raw: string | undefined): string {
  return String(raw ?? "").replace(/\D/g, "");
}

/**
 * The first adviser (conseiller or coach, still active) who had this number on
 * a call, or null: someone of `entity` (the company of the WhatsApp number the client
 * wrote to), never of the other one. Matched on the last nine digits like the calls' dedupe.
 */
export async function findOwnerForPhone(nationalPhone: string, entity: Entity): Promise<string | null> {
  const digits = nationalPhone.replace(/\D/g, "");
  if (digits.length < 9) return null;
  const tail = digits.slice(-9);
  // callerNumber is stored however it arrived ("+33 6 12 ...", "0612..."), so the
  // comparison is on its digits; the 1000-row cap keeps a busy number cheap.
  const calls = await prisma.$queryRaw<{ callerNumber: string; assignedUserId: string; team: string | null }[]>(Prisma.sql`
    SELECT c."callerNumber", c."assignedUserId", t.nom AS team
    FROM calls c
    JOIN users u ON u.id = c."assignedUserId"
    LEFT JOIN teams t ON t.id = u."teamId"
    WHERE right(regexp_replace(c."callerNumber", '[^0-9]', '', 'g'), 9) = ${tail}
      AND u."isActive" = true
      AND u.role IN ('CONSEILLER', 'SUPERVISEUR')
    ORDER BY c."startedAt" ASC
    LIMIT 1000`);
  // Re-check with the full normalisation: a foreign number with the same tail is not a match.
  const hit = calls.find((c) => entityOfTeamName(c.team) === entity && normalizePhone(c.callerNumber) === nationalPhone);
  return hit?.assignedUserId ?? null;
}

/**
 * Finds or creates the conversation for a client number. A new one goes to the
 * adviser chosen by the WhatsApp dispatching when it is on
 * (src/lib/whatsapp/dispatch.ts, advisers of the number's pôle only), otherwise to the first adviser who had this
 * number on a call, otherwise to the admin queue.
 */
export async function conversationFor(waId: string, clientName = "", phoneNumberId = "") {
  const existing = await prisma.waConversation.findUnique({ where: { waId } });
  if (existing) return existing;
  const clientPhone = normalizePhone(waId);
  const { poles } = await loadWaAzzurSettings();
  const pole = poleOfNumber(phoneNumberId, poles);
  const historyOwner = await findOwnerForPhone(clientPhone, entityOfPole(pole));
  try {
    if (await loadDispatchEnabled()) {
      return await prisma.$transaction(async (tx) => {
        await lockDispatch(tx);
        // Another webhook for the same client may have created it while we waited.
        const again = await tx.waConversation.findUnique({ where: { waId } });
        if (again) return again;
        // Only advisers of the pôle of the number the client wrote to: their AZZUR fiche
        // can then be created at once (src/lib/whatsapp/azzur.ts).
        const pick = await pickDispatchOwner(tx, historyOwner, pole);
        console.info(`[whatsapp] dispatch: new conversation -> ${pick.reason}`);
        return tx.waConversation.create({
          data: { waId, clientPhone, clientName, ownerUserId: pick.userId, assignedAt: pick.userId ? new Date() : null },
        });
      });
    }
    return await prisma.waConversation.create({
      data: { waId, clientPhone, clientName, ownerUserId: historyOwner, assignedAt: historyOwner ? new Date() : null },
    });
  } catch (error) {
    // Two webhooks for the same new client at once: the other one created it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return prisma.waConversation.findUniqueOrThrow({ where: { waId } });
    }
    throw error;
  }
}

function cut(v: unknown, max: number): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t.slice(0, max) : null;
}

/** The ad a client came from (Meta's referral), as conversation columns. */
function adReferral(r: NonNullable<WaInbound["referral"]>, at: Date) {
  return {
    adSourceId: cut(r.source_id, 64),
    adSourceUrl: cut(r.source_url, 500),
    adHeadline: cut(r.headline, 200),
    ctwaClid: cut(r.ctwa_clid, 500),
    adReferralAt: at,
  };
}

async function ingestInbound(
  phoneNumberId: string,
  m: WaInbound,
  contacts: WaContact[]
): Promise<{ result: "new" | "duplicate" | "ignored"; mediaMessageId?: string; conversationId?: string }> {
  const waId = cleanWaId(m.from);
  if (!waId || !m.id) return { result: "ignored" };
  if (await prisma.waMessage.findUnique({ where: { waMessageId: m.id }, select: { id: true } })) return { result: "duplicate" };

  const name = contacts.find((c) => cleanWaId(c.wa_id) === waId)?.profile?.name ?? "";
  const conv = await conversationFor(waId, name, phoneNumberId);
  const at = tsToDate(m.timestamp);
  const body = inboundText(m);
  const media = inboundMedia(m);

  // The very first message of a conversation the client started, if it is a Meta ad's
  // prefilled message: the client came from an ad even when Meta sent no referral.
  const fromPrefill =
    !conv.adPrefillAt && isAdPrefill(body) && (await prisma.waMessage.count({ where: { conversationId: conv.id } })) === 0;

  let createdId: string;
  try {
    const created = await prisma.waMessage.create({
      data: {
        conversationId: conv.id,
        direction: "IN",
        type: m.type ?? "text",
        body,
        waMessageId: m.id,
        phoneNumberId,
        status: "received",
        createdAt: at,
        ...(media ? { mediaId: media.id, mediaMime: media.mime, mediaFilename: media.filename } : {}),
      },
      select: { id: true },
    });
    createdId = created.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { result: "duplicate" };
    throw error;
  }

  // A late webhook must not move the window or the list backwards.
  const newer = !conv.lastInboundAt || at > conv.lastInboundAt;
  await prisma.waConversation.update({
    where: { id: conv.id },
    data: {
      unreadCount: { increment: 1 },
      ...(name && name !== conv.clientName ? { clientName: name } : {}),
      ...(newer ? { lastInboundAt: at, lastInboundPhoneNumberId: phoneNumberId } : {}),
      // The latest ad click wins: it is the one a qualified lead is reported against.
      ...(m.referral && (newer || !conv.adReferralAt) ? adReferral(m.referral, at) : {}),
      ...(fromPrefill ? { adPrefillAt: at } : {}),
      // A brand-new conversation has no preview yet (its lastMessageAt is its creation time).
      ...(!conv.lastMessagePreview || at >= conv.lastMessageAt ? { lastMessageAt: at, lastMessagePreview: preview(body) } : {}),
    },
  });
  return { result: "new", mediaMessageId: media ? createdId : undefined, conversationId: conv.id };
}

async function ingestStatus(s: WaStatus): Promise<boolean> {
  if (!s.id || !s.status) return false;
  const msg = await prisma.waMessage.findUnique({ where: { waMessageId: s.id }, select: { id: true, status: true } });
  if (!msg) return false; // sent from outside the app (e.g. Meta's own tools)
  const status = nextStatus(msg.status, s.status);
  const err = s.errors?.[0];
  if (status === msg.status && !(s.status === "failed" && err)) return true;
  await prisma.waMessage.update({
    where: { id: msg.id },
    data: {
      status,
      statusAt: tsToDate(s.timestamp),
      ...(s.status === "failed" && err
        ? { errorCode: String(err.code ?? ""), errorTitle: (err.error_data?.details || err.message || err.title || "").slice(0, 300) }
        : {}),
    },
  });
  return true;
}

/** Processes one webhook body. Events for a business number that is not ours are ignored. */
export async function ingestWebhook(payload: WaWebhookPayload): Promise<IngestReport> {
  const report: IngestReport = { messages: 0, duplicates: 0, statuses: 0, ignored: 0, media: [], conversations: [] };
  if (payload.object !== "whatsapp_business_account") return report;

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages" || !change.value) continue;
      const value = change.value;
      const phoneNumberId = value.metadata?.phone_number_id ?? "";
      if (!slotForPhoneNumberId(phoneNumberId)) {
        report.ignored += (value.messages?.length ?? 0) + (value.statuses?.length ?? 0);
        continue;
      }
      for (const m of value.messages ?? []) {
        const { result: r, mediaMessageId, conversationId } = await ingestInbound(phoneNumberId, m, value.contacts ?? []);
        if (mediaMessageId) report.media.push(mediaMessageId);
        if (conversationId && !report.conversations.includes(conversationId)) report.conversations.push(conversationId);
        if (r === "new") report.messages++;
        else if (r === "duplicate") report.duplicates++;
        else report.ignored++;
      }
      for (const s of value.statuses ?? []) {
        if (await ingestStatus(s)) report.statuses++;
        else report.ignored++;
      }
    }
  }
  return report;
}
