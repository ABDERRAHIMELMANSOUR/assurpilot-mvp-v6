"use client";
// src/components/ui/WhatsAppAttach.tsx
//
// Files and voice messages in the WhatsApp composer (src/components/ui/WhatsAppInbox.tsx):
//   - preparePickedFile : a photo that WhatsApp would refuse (HEIC/WebP...) or that is
//                         over 4 MB is turned into a JPEG of reasonable size;
//   - VoiceRecorder     : records from the microphone (WebM/Opus in Chrome and Edge,
//                         Ogg in Firefox, MP4 in Safari; the server makes WebM a voice note);
//   - PendingFile       : the file about to be sent, with its preview.
import { useEffect, useRef, useState } from "react";
import UiIcon from "@/components/ui/UiIcon";

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_SIDE = 2560;
const MAX_VOICE_MS = 5 * 60 * 1000;

export const ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/gif,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,audio/*,video/mp4,video/3gpp";

export function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
}

/** Re-encodes an image as JPEG (max 2560 px), smaller each try until it fits in 4 MB. */
async function toJpeg(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#fff"; // transparent PNG/WebP: white background, as WhatsApp shows them
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (blob && blob.size <= MAX_UPLOAD_BYTES) {
      return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
    }
  }
  throw new Error("too large");
}

/** The file as it will be sent, or an error message to show. */
export async function preparePickedFile(file: File): Promise<{ file: File } | { error: string }> {
  const isImage = file.type.startsWith("image/") || /\.(heic|heif|webp|gif)$/i.test(file.name);
  if (isImage && (!/^image\/(jpeg|png)$/.test(file.type) || file.size > MAX_UPLOAD_BYTES)) {
    try {
      return { file: await toJpeg(file) };
    } catch {
      return { error: "Image illisible ou trop lourde : envoyez un JPEG ou un PNG de moins de 4 Mo." };
    }
  }
  if (file.size > MAX_UPLOAD_BYTES) return { error: `Fichier trop lourd (${formatSize(file.size)}) : 4 Mo au plus.` };
  if (!file.size) return { error: "Fichier vide." };
  return { file };
}

function pickRecorderType(): string {
  const types = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm"];
  return types.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) ?? "";
}

function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Microphone button: click to record, click again to stop; the recording becomes the pending file. */
export function VoiceRecorder({ disabled, onRecorded, onError }: { disabled: boolean; onRecorded: (f: File) => void; onError: (m: string) => void }) {
  const [recording, setRecording] = useState(false);
  const [ms, setMs] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") { rec.onstop = null; rec.stop(); rec.stream.getTracks().forEach((t) => t.stop()); }
  }, []);

  async function start() {
    const type = pickRecorderType();
    if (!navigator.mediaDevices?.getUserMedia || !type) {
      onError("Ce navigateur ne permet pas d'enregistrer un message vocal : joignez un fichier audio.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      onError("Micro refusé ou indisponible : autorisez le micro pour ce site dans le navigateur.");
      return;
    }
    const rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (timerRef.current) clearInterval(timerRef.current);
      setRecording(false);
      const base = type.split(";")[0];
      const ext = base === "audio/ogg" ? "ogg" : base === "audio/mp4" ? "m4a" : "webm";
      const blob = new Blob(chunks, { type: base });
      if (blob.size) onRecorded(new File([blob], `message-vocal.${ext}`, { type: base }));
    };
    recRef.current = rec;
    rec.start(500);
    const t0 = Date.now();
    setMs(0);
    setRecording(true);
    timerRef.current = setInterval(() => {
      const d = Date.now() - t0;
      setMs(d);
      if (d >= MAX_VOICE_MS && rec.state === "recording") rec.stop();
    }, 250);
  }

  if (recording) {
    return (
      <button type="button" className="btn btn-secondary text-rose-700" onClick={() => recRef.current?.stop()} title="Arrêter l'enregistrement">
        <span className="inline-block w-2 h-2 rounded-full bg-rose-600 animate-pulse mr-1.5" />
        {elapsed(ms)} · Arrêter
      </button>
    );
  }
  return (
    <button type="button" className="btn btn-secondary" disabled={disabled} onClick={() => void start()} title="Enregistrer un message vocal" aria-label="Enregistrer un message vocal">
      <UiIcon name="mic" />
    </button>
  );
}

/** The file waiting to be sent: preview, name, size, remove. */
export function PendingFile({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const isImage = file.type.startsWith("image/");
  const isAudio = file.type.startsWith("audio/");
  return (
    <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
      {isImage && url && <img src={url} alt="Aperçu" className="h-16 w-16 rounded object-cover bg-white" />}
      {isAudio && url && <audio controls src={url} className="h-9 w-56" />}
      {!isImage && !isAudio && <span className="text-slate-500"><UiIcon name="paperclip" className="w-7 h-7" /></span>}
      <div className="min-w-0 flex-1">
        <p className="text-sm text-slate-800 truncate">{isAudio ? "Message vocal" : file.name}</p>
        <p className="text-[11px] text-slate-500">{formatSize(file.size)}</p>
      </div>
      <button type="button" className="text-xs text-slate-500 underline" onClick={onRemove}>Retirer</button>
    </div>
  );
}
