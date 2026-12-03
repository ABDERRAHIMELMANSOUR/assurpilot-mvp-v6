// src/lib/whatsapp/media.ts
//
// Received images, voice messages, videos, documents and stickers.
//
// The webhook only carries a media id. The file is fetched from Meta in two
// steps (GET /{media-id} gives a short-lived URL, then that URL with the same
// token gives the bytes) and kept in wa_media, because Meta deletes it after
// about 30 days. It is fetched right after the webhook (waitUntil) and, if that
// failed, again the first time someone opens it.
//
// The file is served by /api/whatsapp/media/:messageId only to those who may
// see the conversation (src/lib/whatsapp/scope.ts).
import { prisma } from "@/lib/prisma";
import { accessToken, graphVersion } from "@/lib/whatsapp/config";

/** Vercel answers at most 4.5 MB per response: larger files are not kept. */
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;

export const MEDIA_TYPES = ["image", "audio", "video", "document", "sticker"] as const;
export type MediaKind = (typeof MEDIA_TYPES)[number];

type MediaPart = { id?: string; mime_type?: string; filename?: string };

/** The media part of an inbound message, if it has one. */
export function inboundMedia(m: { type?: string } & Partial<Record<MediaKind, MediaPart>>): { id: string; mime: string; filename: string | null } | null {
  if (!m.type || !(MEDIA_TYPES as readonly string[]).includes(m.type)) return null;
  const part = m[m.type as MediaKind];
  if (!part?.id) return null;
  return { id: String(part.id), mime: String(part.mime_type ?? ""), filename: part.filename ? String(part.filename).slice(0, 200) : null };
}

/** MIME types the browser may display in the page; anything else is downloaded. */
export function isInlineMime(mime: string): boolean {
  const base = mime.split(";")[0].trim().toLowerCase();
  return /^image\/(jpeg|png|webp|gif)$/.test(base) || /^audio\//.test(base) || /^video\//.test(base);
}

const TIMEOUT_MS = 15_000;

type FetchResult = { ok: true; mime: string; data: Buffer } | { ok: false; error: string; final: boolean; mime?: string; size?: number };

async function fetchFromMeta(mediaId: string): Promise<FetchResult> {
  const token = accessToken();
  if (!token) return { ok: false, error: "WHATSAPP_ACCESS_TOKEN manquant", final: false };
  try {
    const infoRes = await fetch(`https://graph.facebook.com/${graphVersion()}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const info = (await infoRes.json().catch(() => null)) as
      | { url?: string; mime_type?: string; file_size?: number; error?: { code?: number; message?: string } }
      | null;
    if (!infoRes.ok || !info?.url) {
      // 404/400 from Meta: the media no longer exists (older than ~30 days); no point retrying.
      const final = infoRes.status === 404 || infoRes.status === 400;
      return { ok: false, error: `Meta : ${info?.error?.message ?? infoRes.status}`.slice(0, 300), final };
    }
    const mime = String(info.mime_type ?? "");
    const size = Number(info.file_size ?? 0);
    if (size > MAX_MEDIA_BYTES) return { ok: false, error: "too_large", final: true, mime, size };

    // The download URL must be called with the token too; it is never shown to anyone.
    const fileRes = await fetch(info.url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!fileRes.ok) return { ok: false, error: `Téléchargement refusé (${fileRes.status})`, final: false };
    const data = Buffer.from(await fileRes.arrayBuffer());
    if (data.length > MAX_MEDIA_BYTES) return { ok: false, error: "too_large", final: true, mime, size: data.length };
    return { ok: true, mime: mime || fileRes.headers.get("content-type") || "application/octet-stream", data };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { ok: false, error: timedOut ? "Meta n'a pas répondu à temps" : "Meta injoignable", final: false };
  }
}

/**
 * Makes sure the file of a received message is stored. Returns the stored row,
 * or null when the message has no media. A transient failure is not stored, so
 * the next call tries again; a final one (too large, deleted by Meta) is.
 */
export async function ensureMedia(messageId: string) {
  const existing = await prisma.waMedia.findUnique({ where: { messageId } });
  if (existing && (existing.data || existing.error)) return existing;

  const msg = await prisma.waMessage.findUnique({ where: { id: messageId }, select: { mediaId: true, mediaMime: true } });
  if (!msg?.mediaId) return null;

  const r = await fetchFromMeta(msg.mediaId);
  if (r.ok) {
    return prisma.waMedia.upsert({
      where: { messageId },
      create: { messageId, mime: r.mime, size: r.data.length, data: r.data },
      update: { mime: r.mime, size: r.data.length, data: r.data, error: null },
    });
  }
  console.error(`[whatsapp] media ${messageId}: ${r.error}`);
  if (!r.final) return { messageId, mime: msg.mediaMime ?? "", size: 0, data: null, error: r.error, createdAt: new Date(), transient: true as const };
  return prisma.waMedia.upsert({
    where: { messageId },
    create: { messageId, mime: r.mime ?? msg.mediaMime ?? "", size: r.size ?? 0, error: r.error },
    update: { error: r.error },
  });
}

/** Downloads the files of freshly received messages; never throws (runs after the webhook answered). */
export async function fetchMediaBatch(messageIds: string[]): Promise<void> {
  for (const id of messageIds) {
    try {
      await ensureMedia(id);
    } catch (error) {
      console.error(`[whatsapp] media ${id}: download failed`, error instanceof Error ? error.message : "");
    }
  }
}
