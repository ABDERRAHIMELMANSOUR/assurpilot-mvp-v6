// src/lib/whatsapp/deleteMessage.ts
//
// Deleting a WhatsApp message from the CRM ("⋯" menu on each message).
//
// Who: administrators and responsables (role SUPERVISEUR, the same "responsables"
// as the 2FA), never a conseiller. Checked three times: the button is only shown to
// them (canDelete), this function refuses anyone else, and the database itself
// refuses to mark a message deleted by anyone but an active ADMINISTRATEUR or
// SUPERVISEUR (trigger wa_messages_check_delete, prisma/sql/017-whatsapp-message-delete.sql).
// A responsable deletes only in conversations they can see (src/lib/whatsapp/scope.ts).
//
// What: a soft delete. The row stays with who deleted it and when (deletedAt /
// deletedById) but is never shown or alerted again; its file (image, voice message,
// video, document) is removed from wa_media and its Meta media id cleared, so it
// cannot be downloaded again. The rest of the conversation is untouched; its preview
// in the list is rebuilt from the latest message still shown.
//
// Only AssurPilot's copy is deleted: Meta's Cloud API cannot remove a message already
// delivered to the client's phone.
import { prisma } from "@/lib/prisma";
import { forbidden, notFound, type SessionUser } from "@/lib/api";
import { loadVisibleConversation } from "@/lib/whatsapp/scope";
import { preview } from "@/lib/whatsapp/rules";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";

export function canDeleteMessages(user: Pick<SessionUser, "role">): boolean {
  return user.role === "ADMINISTRATEUR" || user.role === "SUPERVISEUR";
}

export async function deleteWhatsAppMessage(user: SessionUser, conversationId: string, messageId: string) {
  if (!canDeleteMessages(user)) throw forbidden("Seuls les administrateurs et les responsables peuvent supprimer un message");
  const conv = await withWhatsAppTables(() => loadVisibleConversation(user, conversationId)); // 404 outside scope

  const msg = await withWhatsAppTables(() =>
    prisma.waMessage.findFirst({
      where: { id: messageId, conversationId: conv.id, deletedAt: null },
      select: { id: true },
    })
  );
  if (!msg) throw notFound("Message introuvable ou déjà supprimé");

  const deletedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.waMessage.update({
      where: { id: msg.id },
      data: { deletedAt, deletedById: user.userId, mediaId: null },
      select: { id: true },
    });
    await tx.waMedia.deleteMany({ where: { messageId: msg.id } });

    const latest = await tx.waMessage.findFirst({
      where: { conversationId: conv.id, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { body: true },
    });
    await tx.waConversation.update({
      where: { id: conv.id },
      data: { lastMessagePreview: latest ? preview(latest.body) : "" },
      select: { id: true },
    });
  });

  return { id: msg.id, deletedAt };
}
