// src/app/api/whatsapp/conversations/[id]/files/route.ts
//
// POST multipart/form-data { file, caption? }: sends an image, a document, a video
// or a voice message (recorded in the page) to the client, from the conversation's number.
// Same rules as a text: inside the client's 24-hour window only, by the
// conversation's adviser, their coach or an administrator; the sender is recorded.
// 4 MB at most (src/lib/whatsapp/outboundMedia.ts).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { badRequest, forbidden, handleApiError, requireUser } from "@/lib/api";
import { canReply, loadVisibleConversation } from "@/lib/whatsapp/scope";
import { sendInConversation } from "@/lib/whatsapp/send";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { prepareOutboundFile } from "@/lib/whatsapp/outboundMedia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CAPTION = 1024;

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const conv = await withWhatsAppTables(() => loadVisibleConversation(user, params.id));
    if (!canReply(user, conv)) throw forbidden("Seul le conseiller de ce client, son responsable ou un administrateur peut écrire");

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw badRequest("Fichier manquant ou trop lourd (4 Mo au plus)");
    }
    const file = form.get("file");
    if (!file || typeof file === "string") throw badRequest("Fichier manquant");
    const caption = String(form.get("caption") ?? "").trim();
    if (caption.length > MAX_CAPTION) throw badRequest(`Légende trop longue (${MAX_CAPTION} caractères au plus)`);

    const prepared = prepareOutboundFile({
      data: Buffer.from(await file.arrayBuffer()),
      mime: file.type,
      filename: (file as File).name || "",
    });
    const message = await sendInConversation(conv, { type: "media", file: prepared, caption: prepared.kind === "audio" ? "" : caption }, user.userId);
    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/conversations/[id]/files");
  }
}
