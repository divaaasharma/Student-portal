import React, { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";

export type PersonalCallPhase = "idle" | "connecting" | "connected" | "reconnecting" | "ended";

type PersonalCallStageProps = {
  token: string;
  serverUrl: string;
  onPhase: (phase: PersonalCallPhase) => void;
  onError: (message: string | null) => void;
  onHangup: () => void;
};

function stopPublishedTracks(room: Room) {
  room.localParticipant.trackPublications.forEach((publication) => {
    publication.track?.stop();
  });
}

function mediaError(err: unknown, device: "microphone" | "camera"): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return `${device === "microphone" ? "Microphone" : "Camera"} permission was denied.`;
  }
  if (name === "NotFoundError") {
    return `No ${device} was found.`;
  }
  return err instanceof Error ? err.message : `The ${device} could not be started.`;
}

/**
 * Isolated LiveKit room. Chat list updates must not recreate this component:
 * the parent passes a stable token and server URL, and this file is memoized.
 */
const PersonalCallStage: React.FC<PersonalCallStageProps> = ({
  token,
  serverUrl,
  onPhase,
  onError,
  onHangup,
}) => {
  const roomRef = useRef<Room | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const onPhaseRef = useRef(onPhase);
  const onErrorRef = useRef(onError);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [status, setStatus] = useState<PersonalCallPhase>("connecting");

  onPhaseRef.current = onPhase;
  onErrorRef.current = onError;

  useEffect(() => {
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      disconnectOnPageLeave: true,
    });
    roomRef.current = room;
    let closed = false;

    const setPhase = (phase: PersonalCallPhase) => {
      setStatus(phase);
      onPhaseRef.current(phase);
    };

    const attachRemote = (track?: RemoteTrack) => {
      const bind = (candidate: RemoteTrack) => {
        if (candidate.source === Track.Source.Camera && remoteVideoRef.current) {
          candidate.attach(remoteVideoRef.current);
        }
        if (candidate.source === Track.Source.Microphone && remoteAudioRef.current) {
          candidate.attach(remoteAudioRef.current);
        }
      };
      if (track) {
        bind(track);
        return;
      }
      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          if (publication.track) bind(publication.track as RemoteTrack);
        }
      }
    };

    room.on(RoomEvent.Reconnecting, () => setPhase("reconnecting"));
    room.on(RoomEvent.Reconnected, () => setPhase("connected"));
    room.on(RoomEvent.TrackSubscribed, (track) => {
      attachRemote(track);
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!closed) setPhase("ended");
    });

    const connect = async () => {
      setPhase("connecting");
      try {
        await room.connect(serverUrl, token, { maxRetries: 0 });
      } catch (err) {
        if (closed) return;
        onErrorRef.current(
          err instanceof Error
            ? `Video server unreachable. ${err.message}`
            : "Video server unreachable. The call could not be connected.",
        );
        setPhase("ended");
        return;
      }
      if (closed) return;

      try {
        await room.localParticipant.setMicrophoneEnabled(true);
      } catch (err) {
        if (!closed) {
          setMicOn(false);
          onErrorRef.current(mediaError(err, "microphone"));
        }
      }
      try {
        await room.localParticipant.setCameraEnabled(true);
        const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
        if (publication?.track && localVideoRef.current) {
          publication.track.attach(localVideoRef.current);
        }
      } catch (err) {
        if (!closed) {
          setCamOn(false);
          onErrorRef.current(mediaError(err, "camera"));
        }
      }
      if (!closed) {
        setPhase("connected");
        attachRemote();
      }
    };

    void connect();

    return () => {
      closed = true;
      stopPublishedTracks(room);
      room.removeAllListeners();
      void room.disconnect();
      roomRef.current = null;
    };
  }, [serverUrl, token]);

  const toggleMic = async () => {
    const room = roomRef.current;
    if (!room) return;
    const next = !micOn;
    try {
      await room.localParticipant.setMicrophoneEnabled(next);
      setMicOn(next);
    } catch (err) {
      onErrorRef.current(mediaError(err, "microphone"));
    }
  };

  const toggleCam = async () => {
    const room = roomRef.current;
    if (!room) return;
    const next = !camOn;
    try {
      await room.localParticipant.setCameraEnabled(next);
      setCamOn(next);
      const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (next && publication?.track && localVideoRef.current) {
        publication.track.attach(localVideoRef.current);
      }
    } catch (err) {
      onErrorRef.current(mediaError(err, "camera"));
    }
  };

  const label =
    status === "connecting"
      ? "Connecting"
      : status === "reconnecting"
        ? "Reconnecting"
        : status === "connected"
          ? "Connected"
          : "Call ended";

  return (
    <div className="border-b border-[var(--sp-line)] bg-[#0B1E3F] px-3 py-3 text-white">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-white/80">{label}</p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void toggleMic()} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
            {micOn ? "Mute" : "Unmute"}
          </button>
          <button type="button" onClick={() => void toggleCam()} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
            {camOn ? "Camera off" : "Camera on"}
          </button>
          <button type="button" onClick={onHangup} className="rounded-full bg-red-600 px-3 py-1 text-xs font-semibold">
            End
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <video ref={remoteVideoRef} autoPlay playsInline className="aspect-video w-full rounded-xl bg-black object-cover" />
        <video ref={localVideoRef} autoPlay muted playsInline className="aspect-video w-full rounded-xl bg-black object-cover" />
        <audio ref={remoteAudioRef} autoPlay />
      </div>
    </div>
  );
};

export default React.memo(PersonalCallStage);
