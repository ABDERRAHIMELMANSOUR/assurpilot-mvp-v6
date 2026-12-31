// src/app/api/whatsapp/conversations/[id]/messages/route.ts
//
// POST: send a message in a conversation, from its number (src/lib/whatsapp/send.ts).
//   { type: "text", body }                         — only inside the 24-hour window
//   { type: "template", templateName, params[] }   — any time; the adviser variable
//                                                   ({{2}}) is set by the server
// The conversation's owner, their coach or an administrator may send; each message
// records its sender.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { forbidden, handleApiError, readJson, requireUser } from "@/lib/api";
import { canReply, loadVisibleConversation } from "@/lib/whatsapp/scope";
import { adviserName, adviserPole, parseSendRequest, sendInConversation } from "@/lib/whatsapp/send";
import { mayWriteFree } from "@/lib/whatsapp/rules";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const raw = await readJson(req);
    const conv = await withWhatsAppTables(() => loadVisibleConversation(user, params.id));
    if (!canReply(user, conv)) throw forbidden("Seul le conseiller de ce client, son responsable ou un administrateur peut écrire");
    // The adviser named in a template is the client's conseiller (the sender for an unassigned conversation).
    const request = await parseSendRequest(
      raw,
      await adviserName(conv.ownerUserId ?? user.userId),
      await adviserPole(conv.ownerUserId ?? user.userId),
      mayWriteFree(user.role, conv)
    );

    const message = await sendInConversation(conv, request, user.userId);
    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/conversations/[id]/messages");
  }
}
