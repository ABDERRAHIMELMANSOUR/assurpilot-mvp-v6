// src/app/api/whatsapp/conversations/[id]/route.ts
//
// GET   : one conversation (if the viewer may see it) with its messages, the
//         state of the 24-hour window on the active number, and whether the
//         viewer may reply, what may be sent now (composerState), who wrote each
//         message, and the client's Meta ad / qualification. Opening it as its owner clears the unread count.
// PATCH : { ownerUserId: string | null } — (re)assign. Admin: anyone, or back to
//         the queue. Coach: within their team (src/lib/whatsapp/scope.ts).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, readJson, requireUser } from "@/lib/api";
import { assertCanAssign, canReply, loadVisibleConversation } from "@/lib/whatsapp/scope";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { scheduleWhatsAppAzzur } from "@/lib/whatsapp/azzur";
import { scheduleWhatsAppWelcome } from "@/lib/whatsapp/welcome";
import { routeKeyFor } from "@/lib/azzurRouting";
import { sendingNumberForPole } from "@/lib/whatsapp/config";
import { composerState, isFromAd, mayWriteFree } from "@/lib/whatsapp/rules";
import { canDeleteMessages } from "@/lib/whatsapp/deleteMessage";
import { conversationPole, lastOutboundAt } from "@/lib/whatsapp/send";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_MESSAGES = 500;

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const conv = await withWhatsAppTables(() => loadVisibleConversation(user, params.id));
    const [messages, number, lastOutAt, conversions] = await Promise.all([
      // A message deleted from the CRM (src/lib/whatsapp/deleteMessage.ts) is never shown again.
      withWhatsAppTables(() => prisma.waMessage.findMany({
        where: { conversationId: conv.id, deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: MAX_MESSAGES,
        select: {
          id: true, direction: true, type: true, body: true, templateName: true,
          status: true, errorCode: true, errorTitle: true, createdAt: true, statusAt: true,
          phoneNumberId: true, sentById: true, mediaId: true, mediaMime: true, mediaFilename: true, autoStep: true,
        },
      })),
      conversationPole(conv).then((pole) => sendingNumberForPole(pole)),
      lastOutboundAt(conv.id),
      prisma.waConversionEvent.findMany({
        where: { conversationId: conv.id },
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { eventName: true, leadStatus: true, status: true, detail: true, createdAt: true },
      }),
    ]);
    // Who wrote each message on our side (the adviser, their coach, an administrator).
    const senderIds = [...new Set(messages.map((m) => m.sentById).filter((v): v is string => !!v))];
    const senders = new Map(
      (senderIds.length
        ? await prisma.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, prenom: true, nom: true, role: true } })
        : []
      ).map((u) => [u.id, u])
    );

    if (conv.unreadCount > 0 && conv.ownerUserId === user.userId) {
      await prisma.waConversation.update({ where: { id: conv.id }, data: { unreadCount: 0 } });
    }

    const composer = composerState(conv, lastOutAt, number.phoneNumberId);
    const window = composer.window;
    return NextResponse.json({
      conversation: {
        id: conv.id,
        waId: conv.waId,
        clientPhone: conv.clientPhone,
        clientName: conv.clientName,
        owner: conv.owner ? { id: conv.owner.id, nom: conv.owner.nom, prenom: conv.owner.prenom } : null,
        // Pôle of the adviser: the templates offered are those of this pôle.
        ownerPole: conv.owner ? routeKeyFor(conv.owner.team?.nom ?? null, null) : null,
        lastInboundAt: conv.lastInboundAt,
      },
      // Client from a Meta ad, and their qualification (src/lib/whatsapp/capi.ts).
      lead: {
        fromAd: isFromAd(conv),
        // Meta's referral (with the click id) or only the ad's prefilled message.
        adVia: conv.ctwaClid || conv.adSourceId ? "referral" : conv.adPrefillAt ? "prefill" : null,
        adHeadline: conv.adHeadline,
        adSourceUrl: conv.adSourceUrl,
        adAt: conv.adReferralAt ?? conv.adPrefillAt,
        status: conv.leadStatus,
        qualifiedAt: conv.leadQualifiedAt,
        conversions,
      },
      // AZZUR fiche (ALM Santé). The detail (AZZUR's answer) is for administrators.
      azzur: conv.azzurOutcome
        ? {
            outcome: conv.azzurOutcome,
            ficheId: conv.azzurFicheId,
            at: conv.azzurSentAt,
            detail: user.role === "ADMINISTRATEUR" ? conv.azzurDetail : null,
          }
        : null,
      // Automatic welcome (src/lib/whatsapp/welcome.ts) and the phone appointment the client asked.
      welcome: conv.welcomeState
        ? {
            state: conv.welcomeState,
            at: conv.welcomeAt,
            detail: conv.welcomeDetail,
            callbackSlot: conv.callbackSlot,
            callbackSlotAt: conv.callbackSlotAt,
          }
        : null,
      // The media id stays on the server: the browser gets /api/whatsapp/media/:id.
      messages: messages.reverse().map(({ mediaId, mediaMime, mediaFilename, ...m }) => {
        const by = m.sentById ? senders.get(m.sentById) : null;
        return {
          ...m,
          // A sent file has no Meta id until Meta accepted it, but is kept with its message.
          media: mediaId || (m.direction === "OUT" && mediaMime)
            ? { url: `/api/whatsapp/media/${m.id}`, mime: mediaMime ?? "", filename: mediaFilename }
            : null,
          sentBy: by ? { id: by.id, name: `${by.prenom} ${by.nom}`.trim(), role: by.role } : null,
        };
      }),
      activeNumber: { slot: number.slot, label: number.label, displayNumber: number.displayNumber, wabaId: number.wabaId },
      window: { open: window.open, closesAt: window.closesAt },
      composer: { state: composer.state, awaitingUntil: composer.awaitingUntil, freeMessage: mayWriteFree(user.role, conv) },
      canReply: canReply(user, conv),
      canQualify: user.role !== "CONSEILLER" || conv.ownerUserId === user.userId,
      canAssign: user.role !== "CONSEILLER",
      // "⋯ > Supprimer" on each message: administrators and responsables (checked again on DELETE).
      canDelete: canDeleteMessages(user),
    });
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/conversations/[id]");
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const body = await readJson<{ ownerUserId?: unknown }>(req);
    if (!("ownerUserId" in body)) throw badRequest("ownerUserId est requis");
    const target = body.ownerUserId === null ? null : typeof body.ownerUserId === "string" ? body.ownerUserId : undefined;
    if (target === undefined) throw badRequest("ownerUserId doit être un identifiant ou null");

    const conv = await withWhatsAppTables(() => loadVisibleConversation(user, params.id));
    await assertCanAssign(user, conv, target);

    const updated = await prisma.waConversation.update({
      where: { id: conv.id },
      data: { ownerUserId: target, assignedAt: new Date(), assignedById: user.userId },
      include: { owner: { select: { id: true, nom: true, prenom: true } } },
    });
    // A client who wrote, now given to a Santé ALM adviser: their AZZUR fiche (if switched on).
    if (target) scheduleWhatsAppAzzur([updated.id]);
    // A new client who was waiting for an adviser: their automatic welcome, if still fresh.
    if (target) scheduleWhatsAppWelcome([updated.id], "assigned");
    return NextResponse.json({ id: updated.id, owner: updated.owner });
  } catch (error) {
    return handleApiError(error, "PATCH /api/whatsapp/conversations/[id]");
  }
}
