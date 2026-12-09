// src/lib/whatsapp/outboundMedia.ts
//
// Files an adviser sends: images, documents, videos and voice messages.
//
// Meta accepts only some formats per kind (JPEG/PNG images, MP4 videos, PDF and
// Office documents, AAC/MP3/MP4/OGG-Opus audio). The browser records voice in
// WebM (Chrome, Edge) or Ogg (Firefox) or MP4 (Safari): WebM is rewritten here
// into Ogg Opus, the format WhatsApp itself uses for voice notes, without
// re-encoding (src/lib/whatsapp/webmToOgg.ts).
//
// Size: Vercel accepts at most 4.5 MB per request, so a file is limited to 4 MB
// (the page shrinks large photos before sending them).
import { badRequest } from "@/lib/api";
import { MAX_MEDIA_BYTES } from "@/lib/whatsapp/media";
import { webmOpusToOgg } from "@/lib/whatsapp/webmToOgg";

export type OutboundKind = "image" | "audio" | "video" | "document";
export type OutboundFile = { kind: OutboundKind; mime: string; filename: string; data: Buffer };

const IMAGE = ["image/jpeg", "image/png"];
const AUDIO = ["audio/aac", "audio/amr", "audio/mpeg", "audio/mp4", "audio/ogg"];
const VIDEO = ["video/mp4", "video/3gpp"];
const DOCUMENT: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/plain",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", amr: "audio/amr", ogg: "audio/ogg", opus: "audio/ogg", oga: "audio/ogg",
  weba: "audio/webm", webm: "audio/webm",
  mp4: "video/mp4", "3gp": "video/3gpp",
  ...DOCUMENT,
};

export const ACCEPTED_LABEL = "images JPEG/PNG, PDF, Word, Excel, PowerPoint, texte, audio (MP3, M4A, OGG) et vidéos MP4";

function cleanName(name: string, fallback: string): string {
  const flat = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 120);
  return flat || fallback;
}

/** Checks and prepares a file for WhatsApp; throws a 400 with a clear reason otherwise. */
export function prepareOutboundFile(input: { data: Buffer; mime: string; filename: string; voice?: boolean }): OutboundFile {
  if (!input.data.length) throw badRequest("Fichier vide");
  if (input.data.length > MAX_MEDIA_BYTES) throw badRequest("Fichier trop lourd : 4 Mo au plus");

  const ext = (input.filename.split(".").pop() ?? "").toLowerCase();
  let mime = input.mime.split(";")[0].trim().toLowerCase() || BY_EXTENSION[ext] || "";
  if (mime === "audio/x-m4a") mime = "audio/mp4";
  if (mime === "audio/mp3") mime = "audio/mpeg";
  if (mime === "image/jpg") mime = "image/jpeg";

  // A voice message recorded in WebM: rewritten as Ogg Opus.
  if (mime === "audio/webm" || mime === "video/webm") {
    let ogg: Buffer;
    try {
      ogg = webmOpusToOgg(input.data);
    } catch {
      throw badRequest("Enregistrement audio illisible : réessayez, ou joignez un fichier MP3 / M4A");
    }
    return { kind: "audio", mime: "audio/ogg", filename: cleanName(input.filename.replace(/\.\w+$/, ""), "message-vocal") + ".ogg", data: ogg };
  }
  if (IMAGE.includes(mime)) return { kind: "image", mime, filename: cleanName(input.filename, "image.jpg"), data: input.data };
  if (AUDIO.includes(mime)) return { kind: "audio", mime, filename: cleanName(input.filename, "audio"), data: input.data };
  if (VIDEO.includes(mime)) return { kind: "video", mime, filename: cleanName(input.filename, "video.mp4"), data: input.data };
  const docMime = Object.values(DOCUMENT).includes(mime) ? mime : DOCUMENT[ext];
  if (docMime) return { kind: "document", mime: docMime, filename: cleanName(input.filename, "document." + (ext || "pdf")), data: input.data };
  if (mime.startsWith("image/")) throw badRequest("Format d'image non accepté par WhatsApp : envoyez un JPEG ou un PNG");
  throw badRequest(`Format non accepté par WhatsApp. Formats possibles : ${ACCEPTED_LABEL}`);
}

/** Text kept in the conversation for a file (the caption, or a placeholder like inbound files). */
export function outboundBody(file: OutboundFile, caption: string): string {
  if (caption) return caption;
  switch (file.kind) {
    case "image": return "[Image]";
    case "video": return "[Vidéo]";
    case "audio": return "[Message vocal]";
    default: return `[Document : ${file.filename}]`;
  }
}
