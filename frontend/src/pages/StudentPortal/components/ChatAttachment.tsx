import React, { useEffect, useRef, useState } from "react";
import { FileText, Film } from "lucide-react";
import type { StudentChatAttachment } from "../types";
import { formatBytes } from "../ui/format";

const KIND_STYLE = {
  pdf: { label: "PDF", className: "bg-rose-100 text-rose-700" },
  note: { label: "Note", className: "bg-teal-100 text-teal-800" },
  video: { label: "Clip", className: "bg-slate-200 text-slate-700" },
} as const;

interface ChatAttachmentProps {
  cacheKey: string;
  attachment: StudentChatAttachment;
  load: () => Promise<Blob>;
}

const ChatAttachment: React.FC<ChatAttachmentProps> = ({ cacheKey, attachment, load }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const style = KIND_STYLE[attachment.kind];

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    loadRef.current()
      .then(async (blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        if (attachment.kind === "note") setNote(await blob.text());
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.kind, cacheKey]);

  return (
    <div className="mt-2 overflow-hidden rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)]">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${style.className}`}>
          {attachment.kind === "video" ? <Film size={12} /> : <FileText size={12} />}
          {style.label}
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--sp-ink)]">{attachment.filename}</p>
        <p className="shrink-0 text-xs text-[var(--sp-ink-soft)]">{formatBytes(attachment.byte_size)}</p>
      </div>
      {failed && <p className="px-3 pb-3 text-sm text-[var(--sp-ink-soft)]">This file could not be opened.</p>}
      {url && attachment.kind === "pdf" && (
        <iframe title={attachment.filename} src={url} className="h-56 w-full bg-white" />
      )}
      {url && attachment.kind === "video" && (
        <video className="max-h-56 w-full bg-black" controls src={url} />
      )}
      {note && (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap px-3 pb-3 text-sm text-[var(--sp-ink)]">{note}</pre>
      )}
      {url && (
        <a href={url} download={attachment.filename} className="inline-block px-3 pb-3 text-sm font-semibold text-[var(--sp-action)]">
          Download
        </a>
      )}
    </div>
  );
};

export default ChatAttachment;
