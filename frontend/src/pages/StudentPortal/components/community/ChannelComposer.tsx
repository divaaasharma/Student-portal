import { useRef, useState, type CSSProperties, type RefObject } from "react";
import { Camera, FileText, Images, Plus, Send, Video, X } from "lucide-react";
import type { StudentCommunityMessage } from "../../types";
import { CameraCapture } from "../personalChat/ChatCapture";
import { ChatMenu } from "../personalChat/ChatControls";
import { acceptFiles, fileKind, fileSize, iconButton, useBlobUrl } from "../personalChat/chatUtils";
import { clipboardImages } from "./channelMedia";

type ChannelComposerProps = {
  body: string;
  files: File[];
  reply: StudentCommunityMessage["reply_to"];
  disabled: boolean;
  sending: boolean;
  uploadProgress: number | null;
  placeholder: string;
  portalStyle: CSSProperties;
  textareaRef: RefObject<HTMLTextAreaElement>;
  onBody: (body: string) => void;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onSend: () => void;
  onCancelSend: () => void;
  onCancelReply: () => void;
};

function DraftAttachment({ file, sending, remove }: { file: File; sending: boolean; remove: () => void }) {
  const kind = fileKind(file);
  const url = useBlobUrl(kind === "image" || kind === "video" ? file : null);
  const [unavailable, setUnavailable] = useState(false);
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] p-2 text-[var(--sp-ink)]">
      {kind === "image" && url && !unavailable ? (
        <img src={url} alt="" onError={() => setUnavailable(true)} className="size-12 shrink-0 rounded-lg object-cover" />
      ) : kind === "video" && url && !unavailable ? (
        <video src={url} preload="metadata" playsInline muted controls aria-label={`Preview ${file.name}`}
          onError={() => setUnavailable(true)} className="h-12 w-20 shrink-0 rounded-lg bg-black object-contain" />
      ) : (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]">
          {kind === "video" ? <Video size={18} aria-hidden="true" /> : kind === "image" ? <Images size={18} aria-hidden="true" /> : <FileText size={18} aria-hidden="true" />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p title={file.name} className="truncate text-sm font-medium">{file.name}</p>
        <p className="text-xs text-[var(--sp-ink-soft)]">{fileSize(file.size)}</p>
      </div>
      <button type="button" className={iconButton} onClick={remove} disabled={sending} aria-label={`Remove ${file.name}`}>
        <X size={15} aria-hidden="true" />
      </button>
    </li>
  );
}

export default function ChannelComposer({
  body, files, reply, disabled, sending, uploadProgress, placeholder, portalStyle, textareaRef,
  onBody, onAddFiles, onRemoveFile, onSend, onCancelSend, onCancelReply,
}: ChannelComposerProps) {
  const mediaInput = useRef<HTMLInputElement>(null);
  const documentInput = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const composerDisabled = disabled || sending;
  const canSend = !composerDisabled && Boolean(body.trim() || files.length);
  const onFilePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (selected.length) onAddFiles(selected);
  };

  return (
    <form className="shrink-0 border-t border-[var(--sp-line)] bg-[var(--sp-surface)] p-3 sm:px-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}>
      {reply && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-[var(--sp-action)] bg-[var(--sp-surface)] px-2 py-1 text-sm text-[var(--sp-ink)]">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold">Replying to {reply.author_name}</p>
            <p className="truncate text-xs">{reply.preview}</p>
          </div>
          <button type="button" className={iconButton} disabled={sending} aria-label="Cancel reply"
            onClick={() => { onCancelReply(); textareaRef.current?.focus(); }}><X size={16} aria-hidden="true" /></button>
        </div>
      )}
      {files.length > 0 && (
        <ul aria-label="Attachments to send" className="mb-2 grid max-h-36 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
          {files.map((file, i) => <DraftAttachment key={`${i}:${file.name}:${file.lastModified}:${file.size}`} file={file}
            sending={sending} remove={() => { onRemoveFile(i); textareaRef.current?.focus(); }} />)}
        </ul>
      )}
      {sending && files.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--sp-bg)] px-3 py-2 text-xs text-[var(--sp-ink)]">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span role="status">{uploadProgress === 100 ? "Processing attachments…" : `Uploading attachments${uploadProgress === null ? "…" : ` (${uploadProgress}%)`}`}</span>
            <progress aria-label="Attachment upload progress" max={100} value={uploadProgress ?? undefined} className="min-w-16 max-w-36 flex-1 accent-[var(--sp-action)]" />
          </div>
          <button type="button" className="shrink-0 rounded-md px-2 py-1 font-semibold text-[var(--sp-ink)] hover:bg-[var(--sp-action-soft)]" onClick={onCancelSend}>
            Cancel upload
          </button>
        </div>
      )}
      {sending && !files.length && <span role="status" className="sr-only">Sending message…</span>}
      <div className="flex items-end gap-1.5 sm:gap-2">
        <ChatMenu label="Add attachments" icon={<Plus size={21} aria-hidden="true" />} portalStyle={portalStyle}
          up left disabled={composerDisabled} triggerClassName={`${iconButton} my-0.5 border border-[var(--sp-line)] bg-[var(--sp-bg)] p-2.5 text-[var(--sp-action)]`}
          items={[
            { label: "Photos & Videos", icon: <Images size={18} aria-hidden="true" />, action: () => mediaInput.current?.click() },
            { label: "Camera", icon: <Camera size={18} aria-hidden="true" />, action: () => setCameraOpen(true) },
            { label: "Documents", icon: <FileText size={18} aria-hidden="true" />, action: () => documentInput.current?.click() },
          ]} />
        <textarea
          ref={textareaRef}
          aria-label="Message"
          value={body}
          disabled={disabled}
          readOnly={sending}
          rows={2}
          placeholder={files.length ? "Add a caption (optional)" : placeholder}
          className="min-w-0 flex-1 resize-none rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2 text-base text-[var(--sp-ink)] placeholder:text-[var(--sp-ink-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--sp-action)]"
          onChange={(event) => onBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            if (canSend) onSend();
          }}
          onPaste={(event) => {
            const images = clipboardImages(event.clipboardData);
            if (!images.length || composerDisabled) return;
            if (!event.clipboardData.getData("text/plain")) event.preventDefault();
            onAddFiles(images);
          }}
        />
        <button type="submit" aria-label="Send" disabled={!canSend}
          className="my-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--sp-action)] px-3 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sp-action)] disabled:opacity-50">
          <Send size={17} aria-hidden="true" />
          <span className="hidden sm:inline">{sending ? "Sending…" : "Send"}</span>
        </button>
      </div>
      <input ref={mediaInput} type="file" hidden multiple accept={acceptFiles.Media} aria-label="Choose photos and videos" onChange={onFilePick} />
      <input ref={documentInput} type="file" hidden multiple accept={acceptFiles.Documents} aria-label="Choose documents" onChange={onFilePick} />
      <p className="mt-1.5 text-xs text-[var(--sp-ink-soft)]">Drop files or paste images. Up to 8 files, 50 MiB total.</p>
      {cameraOpen && <CameraCapture close={() => setCameraOpen(false)} onUse={(photo) => {
        onAddFiles([photo]);
        setCameraOpen(false);
      }} />}
    </form>
  );
}
