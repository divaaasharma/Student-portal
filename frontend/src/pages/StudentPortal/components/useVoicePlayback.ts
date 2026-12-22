import { useCallback, useEffect, useRef, useState } from "react";

export type PlaybackSource = "live" | "message" | null;
export type PlaybackStatus = "idle" | "playing" | "paused";

export type VoicePlaybackState = {
  activeSource: PlaybackSource;
  activeMessageId: string | null;
  playbackStatus: PlaybackStatus;
};

const IDLE: VoicePlaybackState = { activeSource: null, activeMessageId: null, playbackStatus: "idle" };

/** Soften on-screen markdown so browser speech sounds calmer and less robotic. */
function prepareSpokenText(text: string): string {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\be\.g\./gi, "for example")
    .replace(/\bi\.e\./gi, "that is")
    .replace(/\bvs\.?\b/gi, "versus")
    .replace(/[!！]{2,}/g, ".")
    .replace(/\s*—\s*/g, ". ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function objectUrl(blob: Blob): string | null {
  try {
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export function useVoicePlayback(
  fetchSpeech: (text: string) => Promise<Blob>,
  language: "en" | "hi" | "hinglish" | "el" | "es" | "auto" = "en",
) {
  const [state, setState] = useState<VoicePlaybackState>(IDLE);
  const stateRef = useRef(state);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlsRef = useRef<Map<string, string>>(new Map());
  const generationRef = useRef(0);
  const ignoreMediaRef = useRef(false);
  const fetchRef = useRef(fetchSpeech);
  const languageRef = useRef(language);
  const synthTextRef = useRef<string | null>(null);
  fetchRef.current = fetchSpeech;
  languageRef.current = language;
  stateRef.current = state;

  const commit = useCallback((next: VoicePlaybackState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const ensureAudio = useCallback(() => {
    if (audioRef.current) return audioRef.current;
    const audio = new Audio();
    audioRef.current = audio;
    audio.onended = () => {
      if (ignoreMediaRef.current) return;
      synthTextRef.current = null;
      commit(IDLE);
    };
    return audio;
  }, [commit]);

  const haltAudio = useCallback(() => {
    ignoreMediaRef.current = true;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      try {
        audio.load();
      } catch {
        /* load() is missing in some test doubles */
      }
    }
    window.speechSynthesis?.cancel();
    synthTextRef.current = null;
    ignoreMediaRef.current = false;
  }, []);

  const remember = useCallback((messageId: string, blob: Blob) => {
    const existing = urlsRef.current.get(messageId);
    if (existing) return existing;
    const url = objectUrl(blob);
    if (url) urlsRef.current.set(messageId, url);
    return url;
  }, []);

  const releaseUrls = useCallback(() => {
    urlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* already revoked */
      }
    });
    urlsRef.current.clear();
  }, []);

  const reset = useCallback(() => {
    generationRef.current += 1;
    haltAudio();
    releaseUrls();
    commit(IDLE);
  }, [commit, haltAudio, releaseUrls]);

  useEffect(() => () => {
    generationRef.current += 1;
    haltAudio();
    releaseUrls();
  }, [haltAudio, releaseUrls]);

  const unlock = useCallback(() => {
    const audio = ensureAudio();
    audio.muted = true;
    const pending = audio.play?.();
    if (pending && typeof pending.then === "function") {
      void pending.then(() => {
        audio.pause();
        audio.muted = false;
      }).catch(() => {
        audio.muted = false;
      });
      return;
    }
    audio.muted = false;
  }, [ensureAudio]);

  const playUrl = useCallback(async (url: string, source: Exclude<PlaybackSource, null>, messageId: string) => {
    const audio = ensureAudio();
    ignoreMediaRef.current = true;
    audio.pause();
    ignoreMediaRef.current = false;
    audio.muted = false;
    if (audio.src !== url) {
      audio.src = url;
      audio.currentTime = 0;
    } else if (audio.ended) {
      audio.currentTime = 0;
    }
    commit({ activeSource: source, activeMessageId: messageId, playbackStatus: "playing" });
    await audio.play();
  }, [commit, ensureAudio]);

  const speakWithSynthesis = useCallback((text: string, token: number, source: Exclude<PlaybackSource, null>, messageId: string) => {
    if (!window.speechSynthesis) return false;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(prepareSpokenText(text));
    const lang = languageRef.current;
    utterance.lang = lang === "hi" ? "hi-IN" : lang === "hinglish" ? "en-IN" : lang === "el" ? "el-GR" : lang === "es" ? "es-ES" : "en-US";
    // Calm tutor delivery for browser fallback (less cartoonish than high pitch).
    utterance.pitch = 1.28;
    utterance.rate = 0.9;
    utterance.volume = 1;
    const voices = window.speechSynthesis.getVoices?.() ?? [];
    const prefer =
      lang === "hi"
        ? /swara|hindi|hi-in/i
        : lang === "hinglish"
          ? /neerja|en-in|india/i
          : lang === "el"
            ? /greek|el-gr|athina/i
            : lang === "es"
              ? /spanish|es-es|es-mx|es-us|helena|paulina|monica/i
          : /google uk english female|google us english|microsoft aria|microsoft zira|samantha|karen|moira|fiona|victoria|susan|aria|jenny|zira|female|woman/i;
    const female =
      voices.find((voice) => prefer.test(`${voice.name} ${voice.lang} ${voice.voiceURI}`)) ??
      voices.find((voice) => /google uk english female|google us english|microsoft aria|microsoft zira|female|samantha|karen|moira|neerja|swara|aria|jenny/i.test(`${voice.name} ${voice.voiceURI}`)) ??
      voices.find((voice) => new RegExp(`^${utterance.lang.split("-")[0]}(-|$)`, "i").test(voice.lang)) ??
      voices.find((voice) => /^en(-|$)/i.test(voice.lang) && !/male|david|mark|alex|fred|daniel|ravi|thomas/i.test(`${voice.name} ${voice.voiceURI}`));
    if (female) utterance.voice = female;
    utterance.onend = () => {
      if (token !== generationRef.current || ignoreMediaRef.current) return;
      synthTextRef.current = null;
      commit(IDLE);
    };
    synthTextRef.current = text;
    commit({ activeSource: source, activeMessageId: messageId, playbackStatus: "playing" });
    window.speechSynthesis.speak(utterance);
    return true;
  }, [commit]);

  const armLive = useCallback(() => {
    generationRef.current += 1;
    haltAudio();
    commit({ activeSource: "live", activeMessageId: null, playbackStatus: "playing" });
  }, [commit, haltAudio]);

  const dismissLive = useCallback(() => {
    if (stateRef.current.activeSource !== "live") return;
    generationRef.current += 1;
    haltAudio();
    commit(IDLE);
  }, [commit, haltAudio]);

  const playLive = useCallback(async (messageId: string, text: string) => {
    const spoken = text.trim();
    if (!spoken) {
      dismissLive();
      return;
    }
    const keepPaused = stateRef.current.activeSource === "live" && stateRef.current.playbackStatus === "paused";
    const token = ++generationRef.current;
    haltAudio();
    commit({ activeSource: "live", activeMessageId: messageId, playbackStatus: keepPaused ? "paused" : "playing" });
    try {
      const blob = await fetchRef.current(spoken);
      const url = remember(messageId, blob);
      if (token !== generationRef.current) return;
      if (!url) throw new Error("Audio URL was not created");
      const audio = ensureAudio();
      audio.src = url;
      audio.currentTime = 0;
      if (stateRef.current.playbackStatus === "paused") return;
      await audio.play();
      if (token !== generationRef.current) {
        audio.pause();
        return;
      }
      commit({ activeSource: "live", activeMessageId: messageId, playbackStatus: "playing" });
    } catch {
      if (token !== generationRef.current) return;
      if (stateRef.current.playbackStatus === "paused") return;
      if (!speakWithSynthesis(spoken, token, "live", messageId)) commit(IDLE);
    }
  }, [commit, dismissLive, ensureAudio, haltAudio, remember, speakWithSynthesis]);

  const toggleLiveSpeaker = useCallback(() => {
    const current = stateRef.current;
    if (current.activeSource !== "live" || current.playbackStatus === "idle") return;
    if (current.playbackStatus === "playing") {
      audioRef.current?.pause();
      window.speechSynthesis?.cancel();
      commit({ ...current, playbackStatus: "paused" });
      return;
    }
    const audio = audioRef.current;
    if (audio?.getAttribute("src")) {
      commit({ ...current, playbackStatus: "playing" });
      void audio.play()?.catch(() => commit({ ...current, playbackStatus: "paused" }));
      return;
    }
    const spoken = synthTextRef.current;
    if (spoken && current.activeMessageId) {
      speakWithSynthesis(spoken, generationRef.current, "live", current.activeMessageId);
      return;
    }
    commit({ ...current, playbackStatus: "playing" });
  }, [commit, speakWithSynthesis]);

  const toggleMessagePlayback = useCallback(async (messageId: string, audioUrl?: string | null, fallbackText?: string) => {
    const current = stateRef.current;
    if (current.activeSource === "live") {
      generationRef.current += 1;
      haltAudio();
      commit(IDLE);
    } else if (current.activeSource === "message" && current.activeMessageId === messageId) {
      if (current.playbackStatus === "playing") {
        audioRef.current?.pause();
        window.speechSynthesis?.cancel();
        commit({ ...current, playbackStatus: "paused" });
        return;
      }
      if (current.playbackStatus === "paused") {
        const audio = audioRef.current;
        if (audio?.getAttribute("src")) {
          commit({ ...current, playbackStatus: "playing" });
          await audio.play();
          return;
        }
      }
    } else if (current.activeSource === "message") {
      generationRef.current += 1;
      haltAudio();
    }

    const token = ++generationRef.current;
    let url = audioUrl || urlsRef.current.get(messageId) || null;
    if (!url) {
      const text = fallbackText?.trim();
      if (!text) {
        commit(IDLE);
        return;
      }
      commit({ activeSource: "message", activeMessageId: messageId, playbackStatus: "playing" });
      try {
        const blob = await fetchRef.current(text);
        if (token !== generationRef.current) return;
        url = remember(messageId, blob);
      } catch {
        if (token !== generationRef.current) return;
        if (!speakWithSynthesis(text, token, "message", messageId)) commit(IDLE);
        return;
      }
    }
    if (!url || token !== generationRef.current) return;
    try {
      await playUrl(url, "message", messageId);
    } catch {
      if (token === generationRef.current) commit(IDLE);
    }
  }, [commit, haltAudio, playUrl, remember, speakWithSynthesis]);

  const urlFor = useCallback((messageId: string) => urlsRef.current.get(messageId) ?? null, []);

  return {
    ...state,
    unlock,
    armLive,
    playLive,
    dismissLive,
    toggleLiveSpeaker,
    toggleMessagePlayback,
    urlFor,
    reset,
  };
}
