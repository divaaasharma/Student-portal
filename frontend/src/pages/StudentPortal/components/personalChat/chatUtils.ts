import { useEffect, useState } from "react";
import type { StudentDirectMessage } from "../../types";

export const iconButton = "inline-flex shrink-0 items-center justify-center rounded-full p-2 text-[var(--sp-ink-soft)] hover:bg-[var(--sp-action-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--sp-action)] disabled:opacity-40";
export const primaryButton = "rounded-xl bg-[var(--sp-action)] px-3 py-2 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-50";
export const secondaryButton = "rounded-xl border border-[var(--sp-line)] px-3 py-2 text-sm font-semibold text-[var(--sp-ink)] hover:bg-[var(--sp-action-soft)] disabled:opacity-50";
export const MiB = 1024 * 1024;
export const maxVoiceMs = 15 * 60 * 1000;

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MiB) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / MiB).toFixed(1)} MiB`;
}

const image = [".jpg", ".jpeg", ".png", ".gif", ".webp"];
const video = [".mp4", ".webm", ".mov"];
const documentExt = [".pdf", ".txt", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx"];
const audio = [".mp3", ".m4a", ".wav", ".ogg", ".opus", ".webm", ".aac"];
export const acceptFiles = {
  Media: [...image, ...video].join(","),
  Documents: documentExt.join(","),
  Audio: [...audio, "audio/webm"].join(","),
};
const mimeByExt: Record<string, string[]> = {
  ".jpg": ["image/jpeg"], ".jpeg": ["image/jpeg"], ".png": ["image/png"],
  ".gif": ["image/gif"], ".webp": ["image/webp"],
  ".mp4": ["video/mp4"], ".webm": ["video/webm", "audio/webm"], ".mov": ["video/quicktime", "video/mp4"],
  ".pdf": ["application/pdf"], ".txt": ["text/plain"],
  ".doc": ["application/msword"], ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ".ppt": ["application/vnd.ms-powerpoint"], ".pptx": ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ".xls": ["application/vnd.ms-excel"], ".xlsx": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ".mp3": ["audio/mpeg", "audio/mp3"], ".m4a": ["audio/mp4", "audio/x-m4a", "video/mp4"],
  ".wav": ["audio/wav", "audio/wave", "audio/x-wav", "audio/vnd.wave"], ".ogg": ["audio/ogg", "application/ogg"],
  ".opus": ["audio/ogg", "audio/opus", "application/ogg"], ".aac": ["audio/aac", "audio/aacp", "audio/x-aac"],
};

function extension(file: File) { return file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? ""; }

export function fileKind(file: File): "image" | "video" | "document" | "audio" | null {
  const ext = extension(file);
  if (image.includes(ext)) return "image";
  if (audio.includes(ext) && (ext !== ".webm" || file.type.startsWith("audio/"))) return "audio";
  if (video.includes(ext)) return "video";
  if (documentExt.includes(ext)) return "document";
  return null;
}

export function validateFiles(files: File[]): string | null {
  if (files.length > 8) return "Choose no more than 8 attachments per message.";
  if (files.reduce((sum, file) => sum + file.size, 0) > 50 * MiB) return "Attachments must total 50 MiB or less.";
  for (const file of files) {
    const kind = fileKind(file);
    if (!kind) return `${file.name}: unsupported file type.`;
    const mime = file.type.split(";")[0].toLowerCase();
    if (mime && mime !== "application/octet-stream" && !mimeByExt[extension(file)]?.includes(mime)) {
      return `${file.name}: the file type does not match its extension.`;
    }
    if (!file.size) return `${file.name}: the file is empty.`;
    const limit = kind === "image" || kind === "document" ? 10 : 25;
    if (file.size > limit * MiB) return `${file.name}: maximum size is ${limit} MiB.`;
  }
  return null;
}

export function normalizeAudioSelection(file: File): File {
  if (extension(file) === ".webm" && (!file.type || ["application/octet-stream", "video/webm"].includes(file.type))) {
    return new File([file], file.name, { type: "audio/webm", lastModified: file.lastModified });
  }
  return file;
}

export function messageAttachments(message: StudentDirectMessage) {
  return message.attachments?.length ? message.attachments
    : message.attachment ? [{ ...message.attachment, id: message.id, duration_ms: null }] : [];
}

export function messagePreview(message: StudentDirectMessage) {
  const first = messageAttachments(message)[0];
  return message.body?.trim() || (first ? first.filename : "Message");
}

export function errorText(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

export function requestId() {
  const crypto = window.crypto;
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function clockTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function useBlobUrl(blob?: Blob | null) {
  const [resource, setResource] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setResource({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return resource && resource.blob === blob ? resource.url : undefined;
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
