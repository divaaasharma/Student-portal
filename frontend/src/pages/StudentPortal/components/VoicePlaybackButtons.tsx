import { Pause, Play, VolumeX } from "lucide-react";
import type { PlaybackStatus } from "./useVoicePlayback";

const bubbleButton =
  "inline-flex size-7 items-center justify-center rounded-full text-[var(--sp-ink-soft)] transition-colors hover:bg-[var(--sp-action-soft)] hover:text-[var(--sp-action)]";

export function LiveSpeakerButton({
  visible,
  status,
  onClick,
  className,
}: {
  visible: boolean;
  status: PlaybackStatus;
  onClick: () => void;
  className: string;
}) {
  if (!visible || status === "idle") return null;
  const paused = status === "paused";
  return (
    <button
      type="button"
      aria-label={paused ? "Resume assistant voice" : "Pause assistant voice"}
      title={paused ? "Resume assistant voice" : "Pause assistant voice"}
      onClick={onClick}
      className={className}
    >
      {paused ? <VolumeX size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
    </button>
  );
}

export function MessagePlaybackButton({
  active,
  status,
  onClick,
}: {
  active: boolean;
  status: PlaybackStatus;
  onClick: () => void;
}) {
  const playing = active && status === "playing";
  const paused = active && status === "paused";
  const label = playing ? "Pause reply" : paused ? "Resume reply" : "Play reply";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={playing}
      onClick={onClick}
      className={`${bubbleButton} ${playing ? "bg-[var(--sp-action-soft)] text-[var(--sp-action)] ring-2 ring-[#2563EB]" : ""}`}
    >
      {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
    </button>
  );
}
