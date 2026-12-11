// src/app/api/whatsapp/notifications/route.ts
//
// GET ?since=<ISO date> : the client messages received since then that the
// signed-in user must be alerted about (src/components/ui/WhatsAppNotifier.tsx):
//   - everyone: messages in the conversations they are assigned to;
//   - administrators and coaches: also the unassigned queue.
// Always within the user's WhatsApp scope (src/lib/whatsapp/scope.ts). Without
// `since`, nothing is returned: only the server time to start from, so opening a
// page never replays old messages.
//
// The time compared is Meta's timestamp of the message, which can be a few
// seconds older than its arrival here; the notifier asks with an overlap and
// skips the messages it already showed.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { handleApiError, requireUser } from "@/lib/api";
import { conversationScopeFor } from "@/lib/whatsapp/scope";
import { isMissingTable, withWhatsAppTables } from "@/lib/whatsapp/tables";
import { preview } from "@/lib/whatsapp/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Never look further back than this, whatever the browser sends. */
const MAX_LOOKBACK_MS = 15 * 60 * 1000;

const MEDIA_LABEL: Record<string, string> = {
  image: "📷 Photo",
  audio: "🎤 Message vocal",
  video: "🎬 Vidéo",
  document: "📄 Document",
  sticker: "Autocollant",
  location: "📍 Position",
};

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const now = new Date();
    const raw = req.nextUrl.searchParams.get("since");
    const since = raw ? new Date(raw) : null;
    if (!since || Number.isNaN(since.getTime())) return NextResponse.json({ now, items: [] });
    const from = new Date(Math.max(since.getTime(), now.getTime() - MAX_LOOKBACK_MS));

    const mine: Prisma.WaConversationWhereInput =
      user.role === "ADMINISTRATEUR" || user.role === "SUPERVISEUR" ? { OR: [{ ownerUserId: user.userId }, { ownerUserId: null }] } : { ownerUserId: user.userId };

    const rows = await withWhatsAppTables(() => prisma.waMessage.findMany({
      where: {
        direction: "IN",
        deletedAt: null,
        createdAt: { gt: from },
        conversation: { AND: [conversationScopeFor(user), mine] },
      },
      orderBy: { createdAt: "asc" },
      take: 20,
      select: {
        id: true, type: true, body: true, createdAt: true,
        conversation: { select: { id: true, waId: true, clientName: true, ownerUserId: true } },
      },
    }));

    return NextResponse.json({
      now,
      items: rows.map((m) => ({
        messageId: m.id,
        conversationId: m.conversation.id,
        client: m.conversation.clientName || `+${m.conversation.waId}`,
        text: preview(m.body || MEDIA_LABEL[m.type] || "Nouveau message", 120),
        at: m.createdAt,
        unassigned: m.conversation.ownerUserId === null,
      })),
    });
  } catch (error) {
    // WhatsApp tables not created yet: nothing to notify.
    if (isMissingTable(error)) return NextResponse.json({ now: new Date(), items: [] });
    return handleApiError(error, "GET /api/whatsapp/notifications");
  }
}
