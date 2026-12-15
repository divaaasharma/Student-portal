import { useEffect, useRef, useState } from "react";
import { Camera, Pause, Play, Square, X } from "lucide-react";
import { ChatDialog } from "./ChatControls";
import { MiB, clockTime, iconButton, maxVoiceMs, primaryButton, secondaryButton, useBlobUrl } from "./chatUtils";

function mediaError(error: unknown, device: "microphone" | "camera") {
  switch ((error as Error)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return `Allow ${device} access in your browser and try again.`;
    case "NotFoundError":
      return `No ${device} was found.`;
    case "NotReadableError":
      return `The ${device} is unavailable or already in use.`;
    default:
      return `Could not use the ${device}. Try again.`;
  }
}

function release(stream?: MediaStream | null) { stream?.getTracks().forEach((track) => track.stop()); }

export function CameraCapture({ onUse, close }: { onUse: (file: File) => void; close: () => void }) {
  const [photo, setPhoto] = useState<File | null>(null);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const captureEpoch = useRef(0);
  const url = useBlobUrl(photo);
  useEffect(() => {
    if (photo) return;
    let active = true;
    let stream: MediaStream | null = null;
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError("Camera capture is unavailable in this browser or on this connection.");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } });
        if (!active || !video.current) { release(stream); return; }
        stream.getVideoTracks().forEach((track) => track.addEventListener("ended", () => {
          if (active) { setReady(false); setError("The camera disconnected. Try again."); }
        }, { once: true }));
        video.current.srcObject = stream;
        await video.current.play();
      } catch (reason) {
        release(stream);
        if (active) setError(mediaError(reason, "camera"));
      }
    };
    void start();
    return () => { active = false; release(stream); captureEpoch.current += 1; };
  }, [photo, attempt]);
  const capture = () => {
    const frame = video.current;
    if (!frame?.videoWidth || !frame.videoHeight) return;
    const scale = Math.min(1, 1920 / Math.max(frame.videoWidth, frame.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(frame.videoWidth * scale);
    canvas.height = Math.round(frame.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) { setError("This browser could not capture a photo."); return; }
    context.drawImage(frame, 0, 0, canvas.width, canvas.height);
    setCapturing(true);
    const epoch = captureEpoch.current;
    canvas.toBlob((blob) => {
      if (epoch !== captureEpoch.current) return;
      setCapturing(false);
      setReady(false);
      if (blob?.type === "image/jpeg") setPhoto(new File([blob], `Photo-${Date.now()}.jpg`, { type: blob.type }));
      else setError("This browser could not save the photo. Try again.");
    }, "image/jpeg", 0.9);
  };
  return (
    <ChatDialog title="Camera" close={close}>
      {photo ? <img src={url} alt="Captured photo preview" className="max-h-[55dvh] w-full rounded-xl object-contain" />
        : <video ref={video} autoPlay muted playsInline aria-label="Camera preview" onPlaying={() => setReady(true)}
          className="max-h-[55dvh] min-h-24 w-full rounded-xl bg-black object-contain" />}
      {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
      {!error && !photo && !ready && <p role="status" className="mt-2 text-sm">Waiting for the camera…</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {photo ? <>
          <button type="button" className={secondaryButton} onClick={() => { setError(null); setPhoto(null); }}>Retake</button>
          <button type="button" className={primaryButton} onClick={() => onUse(photo)}>Use photo</button>
        </> : error ? <button type="button" className={secondaryButton} onClick={() => {
          setError(null); setReady(false); setAttempt((value) => value + 1);
        }}>Try again</button>
          : <button type="button" className={`${primaryButton} inline-flex items-center gap-2`}
            disabled={!ready || capturing} onClick={capture}><Camera size={16} /> Take photo</button>}
      </div>
    </ChatDialog>
  );
}

type Capture = {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  bytes: number;
  elapsed: number;
  startedAt: number | null;
  extension: string;
};
type Stage = "idle" | "permission" | "recording" | "paused" | "processing";
export type VoiceFile = { file: File; durationMs: number };
const formats = [
  { mime: "audio/webm;codecs=opus", extension: "webm" },
  { mime: "audio/ogg;codecs=opus", extension: "ogg" },
  { mime: "audio/mp4", extension: "m4a" },
  { mime: "audio/webm", extension: "webm" },
];
const elapsed = (current: Capture) => current.elapsed + (current.startedAt === null ? 0 : performance.now() - current.startedAt);

export function useVoiceCapture(onFinish: (voice: VoiceFile) => void, onError: (message: string) => void) {
  const [stage, setStage] = useState<Stage>("idle");
  const [timer, setTimer] = useState(0);
  const current = useRef<Capture | null>(null);
  const generation = useRef(0);
  const callbacks = useRef({ onFinish, onError });
  callbacks.current = { onFinish, onError };

  const dispose = () => {
    generation.current += 1;
    const session = current.current;
    current.current = null;
    if (!session) return;
    session.recorder.onstop = null;
    session.recorder.ondataavailable = null;
    session.recorder.onerror = null;
    if (session.recorder.state !== "inactive") session.recorder.stop();
    release(session.stream);
  };
  useEffect(() => dispose, []);

  const cancel = () => { dispose(); setStage("idle"); setTimer(0); };
  const finish = () => {
    const session = current.current;
    if (!session || session.recorder.state === "inactive") return;
    session.elapsed = elapsed(session);
    session.startedAt = null;
    setStage("processing");
    session.recorder.stop();
  };
  const togglePause = () => {
    const session = current.current;
    if (!session) return;
    if (session.recorder.state === "recording") {
      session.elapsed = elapsed(session);
      session.startedAt = null;
      session.recorder.pause();
      setStage("paused");
    } else if (session.recorder.state === "paused") {
      session.startedAt = performance.now();
      session.recorder.resume();
      setStage("recording");
    }
  };
  useEffect(() => {
    if (stage !== "recording") return;
    const tick = window.setInterval(() => {
      if (!current.current) return;
      const time = elapsed(current.current);
      setTimer(time);
      if (time >= maxVoiceMs) finish();
    }, 200);
    return () => window.clearInterval(tick);
  }, [stage]);

  const start = async () => {
    if (stage !== "idle") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      onError("Voice recording is unavailable in this browser or on this connection.");
      return;
    }
    const format = formats.find(({ mime }) => MediaRecorder.isTypeSupported(mime));
    if (!format) { onError("This browser has no supported voice recording format."); return; }
    const token = ++generation.current;
    setStage("permission");
    setTimer(0);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (token !== generation.current) { release(stream); return; }
      const recorder = new MediaRecorder(stream, { mimeType: format.mime, audioBitsPerSecond: 64_000 });
      const session: Capture = {
        recorder, stream, chunks: [], bytes: 0, elapsed: 0, startedAt: performance.now(), extension: format.extension,
      };
      current.current = session;
      recorder.ondataavailable = ({ data }) => {
        if (!data.size || current.current !== session) return;
        session.chunks.push(data);
        session.bytes += data.size;
        if (session.bytes >= 24 * MiB && recorder.state !== "inactive") finish();
      };
      recorder.onstop = () => {
        if (current.current !== session) return;
        const durationMs = Math.min(maxVoiceMs, Math.round(elapsed(session)));
        release(session.stream);
        current.current = null;
        setStage("idle");
        const mime = (recorder.mimeType || format.mime).split(";")[0];
        const file = new File(session.chunks, `Voice-note-${Date.now()}.${session.extension}`, { type: mime });
        if (!file.size || !durationMs || file.size > 25 * MiB) {
          callbacks.current.onError("This recording is empty or too large. Record a shorter voice note.");
          return;
        }
        callbacks.current.onFinish({ file, durationMs });
      };
      recorder.onerror = () => { cancel(); callbacks.current.onError("Recording stopped unexpectedly. Try again."); };
      recorder.start(500);
      setStage("recording");
    } catch (error) {
      release(stream);
      if (generation.current === token) {
        cancel();
        callbacks.current.onError(mediaError(error, "microphone"));
      }
    }
  };
  return { stage, timer, start, cancel, finish, togglePause };
}

export function RecordingControls({ voice }: { voice: ReturnType<typeof useVoiceCapture> }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--sp-line)] px-2 py-1 text-[var(--sp-ink)]">
      <span className="min-w-20 flex-1 text-sm tabular-nums">
        {voice.stage === "permission" ? "Waiting for microphone…" : voice.stage === "processing" ? "Preparing recording…"
          : `${voice.stage === "paused" ? "Paused" : "Recording"} · ${clockTime(voice.timer / 1000)}`}
      </span>
      {(voice.stage === "recording" || voice.stage === "paused") && <>
        <button type="button" className={iconButton} onClick={voice.togglePause} aria-label={voice.stage === "recording" ? "Pause recording" : "Resume recording"}>
          {voice.stage === "recording" ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <button type="button" className={iconButton} onClick={voice.finish} aria-label="Stop recording and preview"><Square size={17} /></button>
      </>}
      <button type="button" className={iconButton} onClick={voice.cancel} aria-label="Cancel recording"><X size={17} /></button>
    </div>
  );
}
