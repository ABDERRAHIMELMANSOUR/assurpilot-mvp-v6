// src/app/api/whatsapp/conversations/[id]/messages/[messageId]/route.ts
//
// DELETE: removes a message (and its file) from the conversation in AssurPilot.
// Administrators and responsables only, within the conversations they can see
// (src/lib/whatsapp/deleteMessage.ts). The client keeps it on their phone: the
// WhatsApp Cloud API cannot delete a delivered message.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { handleApiError, requireUser } from "@/lib/api";
import { deleteWhatsAppMessage } from "@/lib/whatsapp/deleteMessage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, { params }: { params: { id: string; messageId: string } }) {
  try {
    const user = await requireUser();
    const deleted = await deleteWhatsAppMessage(user, params.id, params.messageId);
    return NextResponse.json({ deleted });
  } catch (error) {
    return handleApiError(error, "DELETE /api/whatsapp/conversations/[id]/messages/[messageId]");
  }
}
