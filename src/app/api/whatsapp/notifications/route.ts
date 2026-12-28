// src/app/api/whatsapp/notifications/route.ts
//
// GET ?since=<ISO date>[&scope=queue] : the client messages received since then
// that the signed-in user must be alerted about (src/components/ui/WhatsAppNotifier.tsx):
//   - conseiller : the conversations they are assigned to;
//   - coach      : theirs, those of the conseillers reporting directly to them,
//                  and the unassigned queue;
//   - admin      : every conversation of the platform, or only theirs and the
//                  unassigned queue with scope=queue (the switch in the sidebar).
// Always within the user's WhatsApp scope (src/lib/whatsapp/scope.ts). Without
// `since`, no message is returned: only the server time to start from, so opening
// a page never replays old messages.
//
// Also returns `unread`: the number of conversations with unread client messages
// among those same conversations, for the badge of the WhatsApp menu entry.
//
// And `access`: whether the user's team has a WhatsApp (src/lib/whatsapp/access.ts), so
// a page left open shows or hides the WhatsApp menu by itself when that changes.
//
// The time compared is Meta's timestamp of the message, which can be a few
// seconds older than its arrival here; the notifier asks with an overlap and
// skips the messages it already showed.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { handleApiError, requireUser, type SessionUser } from "@/lib/api";
import { whatsappAccessFor } from "@/lib/whatsapp/access";
import { conversationScopeFor } from "@/lib/whatsapp/scope";
import { isMissingTable, withWhatsAppTables } from "@/lib/whatsapp/tables";
import { preview } from "@/lib/whatsapp/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Never look further back than this, whatever the browser sends. */
const MAX_LOOKBACK_MS = 15 * 60 * 1000;

const MEDIA_LABEL: Record<string, string> = {
  image: "Photo",
  audio: "Message vocal",
  video: "Vidéo",
  document: "Document",
  sticker: "Autocollant",
  location: "Position",
};

/** The conversations whose client messages raise an alert for this user. */
function alertedConversations(user: SessionUser, queueOnly: boolean): Prisma.WaConversationWhereInput {
  if (user.role === "ADMINISTRATEUR") {
    return queueOnly ? { OR: [{ ownerUserId: user.userId }, { ownerUserId: null }] } : {};
  }
  if (user.role === "SUPERVISEUR") {
    return {
      OR: [
        { ownerUserId: user.userId },
        { owner: { superviseurId: user.userId, role: "CONSEILLER" } },
        { ownerUserId: null },
      ],
    };
  }
  return { ownerUserId: user.userId };
}

function ownerName(o: { prenom: string | null; nom: string | null } | null): string | null {
  if (!o) return null;
  const name = [o.prenom, o.nom ? `${o.nom.charAt(0)}.` : ""].filter(Boolean).join(" ").trim();
  return name || null;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const now = new Date();
    // A team without WhatsApp: no alert, and no error for a page still open in the browser.
    if (!(await whatsappAccessFor(user))) return NextResponse.json({ now, access: false, unread: 0, items: [] });
    const queueOnly = req.nextUrl.searchParams.get("scope") === "queue";
    const where: Prisma.WaConversationWhereInput = { AND: [await conversationScopeFor(user), alertedConversations(user, queueOnly)] };

    const unread = await withWhatsAppTables(() => prisma.waConversation.count({ where: { AND: [where, { unreadCount: { gt: 0 } }] } }));

    const raw = req.nextUrl.searchParams.get("since");
    const since = raw ? new Date(raw) : null;
    if (!since || Number.isNaN(since.getTime())) return NextResponse.json({ now, access: true, unread, items: [] });
    const from = new Date(Math.max(since.getTime(), now.getTime() - MAX_LOOKBACK_MS));

    const rows = await withWhatsAppTables(() => prisma.waMessage.findMany({
      where: {
        direction: "IN",
        deletedAt: null,
        createdAt: { gt: from },
        conversation: where,
      },
      orderBy: { createdAt: "asc" },
      take: 20,
      select: {
        id: true, type: true, body: true, createdAt: true,
        conversation: { select: { id: true, waId: true, clientName: true, ownerUserId: true, owner: { select: { prenom: true, nom: true } } } },
      },
    }));

    return NextResponse.json({
      now,
      access: true,
      unread,
      items: rows.map((m) => ({
        messageId: m.id,
        conversationId: m.conversation.id,
        client: m.conversation.clientName || `+${m.conversation.waId}`,
        text: preview(m.body || MEDIA_LABEL[m.type] || "Nouveau message", 120),
        at: m.createdAt,
        unassigned: m.conversation.ownerUserId === null,
        // Shown to coaches and administrators when it is not their own conversation.
        owner: m.conversation.ownerUserId && m.conversation.ownerUserId !== user.userId ? ownerName(m.conversation.owner) : null,
      })),
    });
  } catch (error) {
    // WhatsApp tables not created yet: nothing to notify.
    if (isMissingTable(error)) return NextResponse.json({ now: new Date(), unread: 0, items: [] });
    return handleApiError(error, "GET /api/whatsapp/notifications");
  }
}
