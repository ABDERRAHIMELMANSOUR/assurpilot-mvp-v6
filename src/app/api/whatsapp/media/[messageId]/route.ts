// src/app/api/whatsapp/media/[messageId]/route.ts
//
// GET: the file (image, voice message, video, document) of a WhatsApp message,
// received or sent from the app (?download=1: as a download, whatever its type) — only for someone who may see its conversation (404 otherwise, as
// for the conversation itself). Downloaded from Meta on first use if the
// webhook could not do it (src/lib/whatsapp/media.ts).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleApiError, notFound, requireUser } from "@/lib/api";
import { loadVisibleConversation } from "@/lib/whatsapp/scope";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { ensureMedia, isInlineMime } from "@/lib/whatsapp/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: { messageId: string } }) {
  try {
    const user = await requireUser();
    const msg = await withWhatsAppTables(() =>
      prisma.waMessage.findUnique({
        where: { id: params.messageId },
        select: { id: true, conversationId: true, mediaId: true, mediaMime: true, mediaFilename: true, deletedAt: true },
      })
    );
    // A received file has Meta's media id; a sent one is stored with its message (and has a MIME type).
    // A message deleted from the CRM has no file any more (src/lib/whatsapp/deleteMessage.ts).
    if (!msg || msg.deletedAt || (!msg.mediaId && !msg.mediaMime)) throw notFound("Fichier introuvable");
    await loadVisibleConversation(user, msg.conversationId); // 404 outside the viewer's scope

    const media = await withWhatsAppTables(() => ensureMedia(msg.id));
    if (!media) throw notFound("Fichier introuvable");
    if (!media.data) {
      if (media?.error === "too_large") {
        return NextResponse.json({ error: "Fichier trop volumineux pour être affiché ici (plus de 4 Mo)" }, { status: 413 });
      }
      // Stored error = final (deleted by Meta after ~30 days); otherwise the next try may work.
      const final = !!media && !("transient" in media);
      return NextResponse.json(
        { error: final ? "Fichier expiré ou supprimé chez Meta" : "Fichier indisponible pour le moment, réessayez" },
        { status: final ? 410 : 502 }
      );
    }

    const mime = media.mime || "application/octet-stream";
    const inline = isInlineMime(mime) && req.nextUrl.searchParams.get("download") !== "1";
    const name = (msg.mediaFilename || `whatsapp-${msg.id}${extensionFor(mime)}`).replace(/[^\w.\- ]+/g, "_");
    return new NextResponse(new Uint8Array(media.data), {
      headers: {
        "Content-Type": inline ? mime : "application/octet-stream",
        "Content-Length": String(media.data.length),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        // A received file is never allowed to run anything in our origin.
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/media/[messageId]");
  }
}

const EXT: Record<string, string> = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
  "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/aac": ".aac", "audio/amr": ".amr",
  "video/mp4": ".mp4", "video/3gpp": ".3gp", "application/pdf": ".pdf",
};

/** ".jpg" for an image/jpeg: a received photo has no file name, its download gets one. */
function extensionFor(mime: string): string {
  return EXT[mime.split(";")[0].trim().toLowerCase()] ?? "";
}
