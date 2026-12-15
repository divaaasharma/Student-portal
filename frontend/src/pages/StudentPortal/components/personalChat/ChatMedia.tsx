import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Minus, Pause, Play, Plus } from "lucide-react";
import { fetchDirectAttachment, fetchDirectAvatar } from "../../../../api/student";
import type { StudentChatMediaAttachment } from "../../types";
import { initials } from "../../ui/format";
import { ChatDialog } from "./ChatControls";
import { clockTime, downloadBlob, fileSize, iconButton, secondaryButton, useBlobUrl } from "./chatUtils";

export type AttachmentItem = { messageId: string; attachment: StudentChatMediaAttachment; legacy?: boolean };
export type AttachmentLoader = (scopeId: string, item: AttachmentItem, signal: AbortSignal) => Promise<Blob>;

const loadDirectAttachment: AttachmentLoader = (threadId, item, signal) =>
  fetchDirectAttachment(threadId, item.messageId, item.attachment.id, signal);

function useAttachment(scopeId: string, item: AttachmentItem, load: AttachmentLoader, enabled: boolean) {
  const [result, setResult] = useState<{ key: string; blob: Blob | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${scopeId}:${item.messageId}:${item.attachment.id}:${Boolean(item.legacy)}:${attempt}`;
  const itemRef = useRef(item);
  itemRef.current = item;
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    load(scopeId, itemRef.current, request.signal).then((blob) => {
      if (!request.signal.aborted) setResult({ key, blob });
    }).catch(() => {
      if (!request.signal.aborted) setResult({ key, blob: null });
    });
    return () => request.abort();
  }, [scopeId, key, load, enabled]);
  const current = result?.key === key ? result : null;
  return { blob: current?.blob ?? null, failed: current?.blob === null, retry: () => setAttempt((value) => value + 1) };
}

export function ChatAvatar({ threadId, name, hasAvatar, online }: {
  threadId: string; name: string; hasAvatar: boolean; online: boolean;
}) {
  const [data, setData] = useState<{ id: string; blob: Blob } | null>(null);
  const url = useBlobUrl(hasAvatar && data?.id === threadId ? data.blob : null);
  useEffect(() => {
    if (!hasAvatar) return;
    const request = new AbortController();
    fetchDirectAvatar(threadId, request.signal).then((blob) => {
      if (!request.signal.aborted) setData({ id: threadId, blob });
    }).catch(() => {});
    return () => request.abort();
  }, [threadId, hasAvatar]);
  return (
    <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--sp-action-soft)] text-xs font-bold text-[var(--sp-action-soft-ink)]">
      {url ? <img alt="" src={url} className="h-full w-full rounded-full object-cover" /> : initials(name)}
      {online && <span aria-hidden="true" className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[var(--sp-surface)] bg-emerald-500" />}
    </span>
  );
}

export function audioPeaks(channels: Float32Array[], count: number) {
  const length = channels[0]?.length ?? 0;
  if (!length || count <= 0) return [];
  const buckets = Math.min(count, length);
  return Array.from({ length: buckets }, (_, bucket) => {
    const start = Math.floor(bucket * length / buckets);
    const end = Math.floor((bucket + 1) * length / buckets);
    let peak = 0;
    for (const samples of channels) {
      for (let i = start; i < end; i += Math.max(1, Math.floor((end - start) / 1024))) {
        peak = Math.max(peak, Math.abs(samples[i] ?? 0));
      }
    }
    return Math.min(1, peak);
  });
}

export function AudioWaveform({ blob, durationMs, name }: { blob: Blob; durationMs?: number | null; name: string }) {
  const url = useBlobUrl(blob);
  const audio = useRef<HTMLAudioElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [position, setPosition] = useState(0);
  const [mediaDuration, setDuration] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const duration = mediaDuration ?? (durationMs ?? 0) / 1000;
  const progress = duration > 0 ? position / duration : 0;
  useEffect(() => {
    const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    let ignore = false;
    let context: AudioContext | undefined;
    const decode = async () => {
      try {
        if (!Context) throw new Error("Audio decoding unavailable");
        const bytes = await blob.arrayBuffer();
        if (ignore) return;
        context = new Context();
        const buffer = await context.decodeAudioData(bytes);
        if (ignore) return;
        setPeaks(audioPeaks(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), 52));
        setDuration(buffer.duration);
      } catch {
        if (!ignore) setDecodeFailed(true);
      } finally {
        if (context?.state !== "closed") await context?.close().catch(() => {});
      }
    };
    void decode();
    return () => {
      ignore = true;
      if (context?.state !== "closed") void context?.close().catch(() => {});
    };
  }, [blob]);

  const updateDuration = (event: React.SyntheticEvent<HTMLAudioElement>) => {
    if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration);
  };
  return (
    <div className="max-w-full space-y-1">
      <p className="truncate text-xs font-medium" title={name}>{name}</p>
      <audio ref={audio} src={url} preload="metadata"
        onLoadedMetadata={updateDuration} onDurationChange={updateDuration}
        onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onError={() => setMediaFailed(true)} />
      <div className="flex items-center gap-1">
        <button type="button" className={iconButton} disabled={!url || mediaFailed} aria-label={playing ? "Pause audio" : "Play audio"}
          onClick={() => {
            if (audio.current?.paused) void audio.current.play().catch(() => setMediaFailed(true));
            else audio.current?.pause();
          }}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
        <div className="relative h-8 min-w-12 flex-1">
          {peaks?.length ? (
            <svg viewBox={`0 0 ${peaks.length * 3} 28`} preserveAspectRatio="none" aria-hidden="true" className="h-full w-full">
              {peaks.map((peak, i) => {
                const h = Math.max(2, Math.round(peak * 26));
                return <rect key={i} x={i * 3} y={(28 - h) / 2} width={2} height={h} rx={1} fill="currentColor"
                  className={i / peaks.length < progress ? "text-[var(--sp-action)]" : "opacity-40"} />;
              })}
            </svg>
          ) : <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-0.5 bg-current opacity-30" />}
          <input type="range" min={0} max={duration || 1} step={0.05} value={Math.min(duration, position)}
            aria-label="Seek audio" aria-valuetext={`${clockTime(position)} of ${clockTime(duration)}`}
            disabled={!duration || mediaFailed}
            className="absolute inset-0 w-full cursor-pointer opacity-0 focus-visible:opacity-100"
            onChange={(event) => {
              const next = Number(event.target.value);
              if (!audio.current) return;
              audio.current.currentTime = next;
              setPosition(next);
            }} />
        </div>
        <label className="shrink-0">
          <span className="sr-only">Playback speed</span>
          <select value={speed} onChange={(event) => {
            const next = Number(event.target.value);
            if (audio.current) audio.current.playbackRate = next;
            setSpeed(next);
          }} className="rounded border border-[var(--sp-line)] bg-[var(--sp-surface)] text-xs text-[var(--sp-ink)]">
            {[0.75, 1, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs tabular-nums">{clockTime(position)} / {clockTime(duration)}</p>
      {mediaFailed ? <p role="status" className="text-xs">This browser cannot play this audio.</p>
        : decodeFailed && <p className="text-xs">Waveform unavailable for this format.</p>}
    </div>
  );
}

export function DirectAttachmentView({ threadId, item, openImage }: {
  threadId: string; item: AttachmentItem; openImage: () => void;
}) {
  return <ChatAttachmentView scopeId={threadId} item={item} load={loadDirectAttachment} openImage={openImage} />;
}

export function ChatAttachmentView({ scopeId, item, load, openImage }: {
  scopeId: string; item: AttachmentItem; load: AttachmentLoader; openImage: () => void;
}) {
  const { attachment } = item;
  const media = ["image", "video", "audio", "voice"].includes(attachment.kind);
  const node = useRef<HTMLDivElement>(null);
  const [canLoad, setCanLoad] = useState(false);
  const [downloadPending, setDownloadPending] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const { blob, failed, retry } = useAttachment(scopeId, item, load, media && canLoad);
  const url = useBlobUrl(attachment.kind === "image" || attachment.kind === "video" ? blob : null);
  useEffect(() => {
    if (!media || !node.current) return;
    if (typeof IntersectionObserver === "undefined") { setCanLoad(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) { setCanLoad(true); observer.disconnect(); }
    }, { rootMargin: "200px" });
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [media]);
  useEffect(() => () => request.current?.abort(), []);

  const download = async () => {
    if (blob) { downloadBlob(blob, attachment.filename); return; }
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setDownloadPending(true);
    setDownloadError(false);
    try {
      const file = await load(scopeId, item, controller.signal);
      if (!controller.signal.aborted) downloadBlob(file, attachment.filename);
    } catch {
      if (!controller.signal.aborted) setDownloadError(true);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setDownloadPending(false);
    }
  };
  return (
    <div ref={node} className="my-1 min-w-0 max-w-[24rem] rounded-lg border border-[var(--sp-line)] bg-[var(--sp-surface)] p-2 text-[var(--sp-ink)]">
      {attachment.kind === "image" ? (
        <button type="button" onClick={openImage} aria-label={`View ${attachment.filename}`} className="block w-full text-left">
          {url && !previewError ? <img alt={attachment.filename} src={url} onError={() => setPreviewError(true)}
            className="max-h-64 w-full rounded-md object-contain" />
            : <span className="block min-h-12 content-center break-all text-sm">{attachment.filename}</span>}
        </button>
      ) : attachment.kind === "video" && url && !previewError ? (
        <video aria-label={attachment.filename} controls preload="metadata" playsInline src={url}
          className="max-h-64 w-full rounded-md" onError={() => setPreviewError(true)} />
      ) : (attachment.kind === "audio" || attachment.kind === "voice") && blob ? (
        <AudioWaveform blob={blob} durationMs={attachment.duration_ms} name={attachment.filename} />
      ) : (
        <p className="flex items-center gap-2 break-all text-sm"><FileText size={16} className="shrink-0" /> {attachment.filename}</p>
      )}
      {media && canLoad && !failed && !blob && <p className="text-xs" role="status">Loading preview…</p>}
      {previewError && <p className="text-xs">This browser cannot display this preview.</p>}
      {failed && <button type="button" className="text-xs underline" onClick={retry}>Retry preview</button>}
      {!media && <p className="mt-1 text-xs text-[var(--sp-ink-soft)]">
        {attachment.filename.match(/\.([^.]+)$/)?.[1]?.toUpperCase() ?? "File"} · {fileSize(attachment.byte_size)}
      </p>}
      <button type="button" disabled={downloadPending} onClick={() => void download()}
        aria-label={`Download ${attachment.filename}`} className="mt-1 inline-flex items-center gap-1 text-xs font-medium hover:underline disabled:opacity-50">
        <Download size={13} /> {downloadPending ? "Downloading…" : downloadError ? "Retry download" : "Download"}
      </button>
      {downloadError && <p role="status" className="text-xs">Download failed.</p>}
    </div>
  );
}

function FullImage({ scopeId, item, load, zoom }: { scopeId: string; item: AttachmentItem; load: AttachmentLoader; zoom: number }) {
  const { blob, failed, retry } = useAttachment(scopeId, item, load, true);
  const url = useBlobUrl(blob);
  const [broken, setBroken] = useState(false);
  return <>
    <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-black text-white">
      {url && !broken ? <img src={url} alt={item.attachment.filename} onError={() => setBroken(true)}
        style={zoom > 1 ? { width: `${zoom * 100}%`, maxWidth: "none" } : { width: "100%", height: "100%", objectFit: "contain" }}
        className="mx-auto" />
        : <p role="status" className="p-3 text-sm">{failed || broken ? "Image preview unavailable." : "Loading image…"}</p>}
    </div>
    <div className="mt-2 flex items-center justify-between gap-2">
      <p className="min-w-0 truncate text-sm" title={item.attachment.filename}>{item.attachment.filename}</p>
      {failed ? <button type="button" className={secondaryButton} onClick={retry}>Retry</button>
        : <button type="button" className={iconButton} aria-label="Download image" disabled={!blob}
          onClick={() => blob && downloadBlob(blob, item.attachment.filename)}><Download size={18} /></button>}
    </div>
  </>;
}

type LightboxProps = {
  items: AttachmentItem[]; index: number; select: (index: number) => void; close: () => void;
} & ({ threadId: string } | { scopeId: string; load: AttachmentLoader });

export function ImageLightbox(props: LightboxProps) {
  const { items, index, select, close } = props;
  const scopeId = "threadId" in props ? props.threadId : props.scopeId;
  const load = "load" in props ? props.load : loadDirectAttachment;
  const [zoom, setZoom] = useState(1);
  const item = items[index];
  if (!item) return null;
  const move = (offset: number) => {
    const next = index + offset;
    if (next < 0 || next >= items.length) return;
    setZoom(1);
    select(next);
  };
  return (
    <ChatDialog title="Image viewer" close={close} fullscreen onKeyDown={(event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault(); move(event.key === "ArrowLeft" ? -1 : 1);
      }
    }}>
      <FullImage key={`${item.messageId}:${item.attachment.id}`} scopeId={scopeId} item={item} load={load} zoom={zoom} />
      <div className="flex flex-wrap items-center justify-between gap-1">
        <div className="flex items-center">
          <button type="button" className={iconButton} aria-label="Previous image" disabled={!index} onClick={() => move(-1)}><ChevronLeft size={20} /></button>
          <span aria-live="polite" className="text-sm">{index + 1} / {items.length}</span>
          <button type="button" className={iconButton} aria-label="Next image" disabled={index >= items.length - 1} onClick={() => move(1)}><ChevronRight size={20} /></button>
        </div>
        <div className="flex items-center">
          <button type="button" className={iconButton} aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}><Minus size={18} /></button>
          <span className="text-sm">{Math.round(zoom * 100)}%</span>
          <button type="button" className={iconButton} aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.5)}><Plus size={18} /></button>
        </div>
      </div>
    </ChatDialog>
  );
}
