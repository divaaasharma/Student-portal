import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, FileText, Image, Mic, Music2, Plus, Send, Smile, X } from "lucide-react";
import { postDirectMessage } from "../../../../api/student";
import type { StudentDirectMessage } from "../../types";
import { CameraCapture, RecordingControls, useVoiceCapture, type VoiceFile } from "./ChatCapture";
import { ChatMenu } from "./ChatControls";
import { AudioWaveform } from "./ChatMedia";
import {
  acceptFiles, errorText, fileKind, iconButton, messagePreview, MiB, normalizeAudioSelection,
  primaryButton, requestId, secondaryButton, useBlobUrl, validateFiles,
} from "./chatUtils";

const emojiChoices = [
  ["😊", "Smile"], ["😂", "Laugh"], ["👍", "Thumbs up"], ["❤️", "Heart"],
  ["🙏", "Thanks"], ["🙌", "Celebrate"], ["💡", "Idea"], ["📚", "Books"],
  ["✅", "Check"], ["🤔", "Thinking"], ["👋", "Wave"], ["🎉", "Party"],
];

function DraftFile({ file, voice, remove, disabled }: { file: File; voice: VoiceFile | null; remove: () => void; disabled: boolean }) {
  const kind = fileKind(file);
  const url = useBlobUrl(kind === "image" || kind === "video" ? file : null);
  return (
    <div className="min-w-0 rounded-lg border border-[var(--sp-line)] bg-[var(--sp-surface)] p-2 text-[var(--sp-ink)]">
      <div className="flex items-start gap-1">
        <p title={file.name} className="min-w-0 flex-1 truncate text-xs font-medium">{file.name}</p>
        <button type="button" className={`${iconButton} -mr-1 -mt-1 !p-1`} disabled={disabled}
          aria-label={`Remove ${file.name}`} onClick={remove}><X size={14} /></button>
      </div>
      {kind === "image" && <img src={url} alt={`${file.name} preview`} className="mt-1 h-20 w-full rounded-md object-contain" />}
      {kind === "video" && <video src={url} aria-label={`${file.name} preview`} controls playsInline preload="metadata"
        className="mt-1 max-h-36 w-full rounded-md" />}
      {kind === "audio" && <AudioWaveform blob={file} durationMs={voice?.durationMs} name={voice ? "Voice note preview" : "Audio preview"} />}
      <p className="mt-1 text-[11px] text-[var(--sp-ink-soft)]">{file.size < MiB ? `${Math.max(1, Math.round(file.size / 1024))} KiB` : `${(file.size / MiB).toFixed(1)} MiB`}</p>
    </div>
  );
}

export default function DirectComposer({ threadId, reply, cancelReply, onTyping, stopTyping, onSent, isCurrent, bodyRef }: {
  threadId: string;
  reply: StudentDirectMessage | null;
  cancelReply: () => void;
  onTyping: (text: string) => void;
  stopTyping: () => void;
  onSent: () => void;
  isCurrent: () => boolean;
  bodyRef: React.RefObject<HTMLTextAreaElement>;
}) {
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [recording, setRecording] = useState<VoiceFile | null>(null);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const docsInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const retryKey = useRef<{ body: string; files: File[]; reply?: string; id: string } | null>(null);

  useEffect(() => () => {
    generation.current += 1;
    request.current?.abort();
  }, []);

  const add = (input: File[], asAudio = false) => {
    const incoming = asAudio ? input.map(normalizeAudioSelection) : input;
    const next = [...files, ...incoming];
    const issue = validateFiles(next);
    if (issue) { setError(issue); return; }
    setFiles(next);
    setError(null);
    setRetry(false);
  };
  const picked = (event: ChangeEvent<HTMLInputElement>, asAudio?: boolean) => {
    const incoming = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (incoming.length) add(incoming, asAudio);
  };
  const voice = useVoiceCapture((entry) => {
    setFiles([entry.file]); setRecording(entry); setError(null); setRetry(false);
  }, setError);
  const canSend = Boolean(body.trim() || files.length) && voice.stage === "idle" && !pending;
  const insertEmoji = (emoji: string) => {
    const input = bodyRef.current;
    const start = input?.selectionStart ?? body.length;
    const end = input?.selectionEnd ?? start;
    const next = body.slice(0, start) + emoji + body.slice(end);
    if (next.length > 4000) return;
    setBody(next);
    setRetry(false);
    input?.focus({ preventScroll: true });
    onTyping(next);
    window.requestAnimationFrame(() => input?.setSelectionRange(start + emoji.length, start + emoji.length));
  };

  const send = async () => {
    if (!canSend || request.current || !isCurrent()) return;
    stopTyping();
    const issue = validateFiles(files);
    if (issue) { setError(issue); return; }
    setPending(true);
    setRetry(false);
    setError(null);
    setProgress(null);
    const controller = new AbortController();
    request.current = controller;
    const epoch = generation.current;
    const replyId = reply?.id;
    try {
      const previous = retryKey.current;
      const id = previous && previous.body === body && previous.files === files && previous.reply === replyId
        ? previous.id : requestId();
      retryKey.current = { body, files, reply: replyId, id };
      await postDirectMessage(threadId, {
        body, files, replyToId: replyId, voiceDurationMs: recording?.durationMs, clientMessageId: id,
        signal: controller.signal,
        onProgress: (value) => { if (!controller.signal.aborted && isCurrent()) setProgress(value); },
      });
      if (epoch !== generation.current || !isCurrent()) return;
      retryKey.current = null;
      setBody("");
      setFiles([]);
      setRecording(null);
      cancelReply();
      onSent();
    } catch (reason) {
      if (epoch !== generation.current || !isCurrent()) return;
      setRetry(true);
      setError(controller.signal.aborted ? "Send canceled. You can retry this draft."
        : errorText(reason, "The message could not be sent. Your draft is still here."));
    } finally {
      if (request.current === controller) request.current = null;
      if (epoch === generation.current && isCurrent()) setPending(false);
    }
  };
  return (
    <form className="shrink-0 border-t border-[var(--sp-line)] bg-[var(--sp-bg)] px-2 py-2 sm:px-4"
      onSubmit={(event) => { event.preventDefault(); void send(); }}>
      {reply && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-[var(--sp-action)] bg-[var(--sp-surface)] px-2 py-1 text-sm text-[var(--sp-ink)]">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold">Replying to {reply.author.full_name}</p>
            <p className="truncate text-xs">{messagePreview(reply)}</p>
          </div>
          <button type="button" className={iconButton} disabled={pending} aria-label="Cancel reply" onClick={() => { cancelReply(); setRetry(false); }}><X size={16} /></button>
        </div>
      )}
      {files.length > 0 && (
        <div className="mb-2 grid max-h-40 grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 overflow-auto">
          {files.map((file, index) => <DraftFile key={`${file.name}:${file.size}:${file.lastModified}:${index}`}
            file={file} voice={recording} disabled={pending} remove={() => {
              setFiles((items) => items.filter((_, n) => n !== index));
              if (recording) setRecording(null);
              setError(null); setRetry(false);
            }} />)}
        </div>
      )}
      {pending && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[var(--sp-ink)]">
          <span role="status">{files.length && progress !== 100 ? (progress === null ? "Uploading…" : `Uploading ${progress}%`) : "Sending…"}</span>
          {files.length > 0 && <progress aria-label="Attachment upload progress" max={100} value={progress ?? undefined} className="min-w-16 flex-1" />}
          <button type="button" className={secondaryButton} onClick={() => request.current?.abort()}>Cancel send</button>
        </div>
      )}
      {error && <p role="alert" className="mb-2 text-xs text-[var(--sp-ink)]">{error}</p>}
      {voice.stage !== "idle" && <div className="mb-2"><RecordingControls voice={voice} /></div>}
      <div className="flex min-w-0 items-end gap-1 sm:gap-2">
        {!pending && voice.stage === "idle" && !recording && <>
          <ChatMenu label="Add attachments" icon={<Plus size={21} />} up left items={[
            { label: "Photos and videos", icon: <Image size={16} />, action: () => mediaInput.current?.click() },
            { label: "Documents", icon: <FileText size={16} />, action: () => docsInput.current?.click() },
            { label: "Audio", icon: <Music2 size={16} />, action: () => audioInput.current?.click() },
            { label: "Camera", icon: <Camera size={16} />, action: () => { stopTyping(); setCamera(true); } },
          ]} />
          <input ref={mediaInput} type="file" accept={acceptFiles.Media} multiple hidden onChange={picked} />
          <input ref={docsInput} type="file" accept={acceptFiles.Documents} multiple hidden onChange={picked} />
          <input ref={audioInput} type="file" accept={acceptFiles.Audio} multiple hidden onChange={(event) => picked(event, true)} />
        </>}
        <textarea ref={bodyRef} rows={1} maxLength={4000} value={body} readOnly={pending}
          aria-label="Message" placeholder="Discuss a concept or share a note"
          className="max-h-28 min-h-9 min-w-0 flex-1 resize-y rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2 py-2 text-sm text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
          onBlur={stopTyping} onChange={(event) => {
            const text = event.target.value;
            setBody(text); setRetry(false); onTyping(text);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault(); void send();
            }
          }} />
        {!pending && voice.stage === "idle" && <ChatMenu label="Emoji picker" icon={<Smile size={19} />} up
          items={emojiChoices.map(([emoji, name]) => ({
            label: name, icon: <span aria-hidden="true">{emoji}</span>, action: () => insertEmoji(emoji),
          }))} />}
        {!files.length && !pending && voice.stage === "idle" && <button type="button" className={iconButton}
          aria-label="Record voice note" title="Record voice note" onClick={() => { stopTyping(); setError(null); void voice.start(); }}><Mic size={19} /></button>}
        <button type="submit" className={`${primaryButton} flex items-center gap-1 !px-2.5`}
          disabled={!canSend} aria-label={retry ? "Retry send" : "Send message"} title={retry ? "Retry send" : "Send message"}>
          <Send size={16} /> {retry && <span>Retry</span>}
        </button>
      </div>
      {camera && <CameraCapture close={() => setCamera(false)} onUse={(photo) => { add([photo]); setCamera(false); }} />}
    </form>
  );
}
