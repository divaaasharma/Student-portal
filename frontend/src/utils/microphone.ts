/**
 * Browser microphone capability checks shared by the conversation recorder
 * modal and the per-field dictation buttons.
 *
 * Every failure mode returns a human readable sentence so the UI can always
 * tell the doctor *why* the mic did nothing instead of staying silent.
 */

/** How long we wait for getUserMedia before reporting a stuck microphone. */
export const MICROPHONE_START_TIMEOUT_MS = 15000;

/** Returns an actionable message when voice capture cannot work here. */
export function microphoneSupportIssue(): string | null {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return "Voice input is only available in the browser.";
  }
  if (!window.isSecureContext) {
    return "Voice input needs a secure connection. Open this page over HTTPS and try again.";
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return "This browser does not expose microphone access. Use a current version of Chrome, Edge, Firefox or Safari.";
  }
  if (typeof window.MediaRecorder === "undefined") {
    return "This browser cannot record audio. Use a current version of Chrome, Edge, Firefox or Safari.";
  }
  return null;
}

/** First audio container this browser can actually record, or "" if none. */
export function pickAudioMimeType(): string {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
    "audio/wav",
  ];
  if (typeof MediaRecorder === "undefined") return "";
  // Safari < 14 has no isTypeSupported: let the constructor pick the default.
  if (typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return "";
}

type MicrophoneError = { name?: string; message?: string };

/** True when running inside Cursor’s embedded Chromium (mic/camera are often blocked there). */
export function isEmbeddedIdeBrowser(userAgent = typeof navigator !== "undefined" ? navigator.userAgent : ""): boolean {
  return /Cursor\//i.test(userAgent) || /Electron\//i.test(userAgent);
}

/** Maps a getUserMedia / MediaRecorder failure to an actionable message. */
export function describeMicrophoneError(error: unknown): string {
  const err = (error ?? {}) as MicrophoneError;
  switch (err.name || "") {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      if (isEmbeddedIdeBrowser()) {
        return "Microphone is blocked in Cursor’s built-in browser. Open this page in Chrome or Safari (for example http://127.0.0.1:3000), allow the mic, then try again.";
      }
      return "Microphone access was blocked. Click the lock icon in the address bar → Site settings → Microphone → Allow, then try again.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No microphone was found. Connect or enable a microphone and try again.";
    case "NotReadableError":
    case "TrackStartError":
      return "The microphone is busy in another app or tab. Close it and try again.";
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "The microphone does not support the requested audio settings. Pick another input device and try again.";
    case "AbortError":
      return "Starting the microphone was interrupted. Please try again.";
    case "TimeoutError":
      return (
        err.message ||
        "The microphone did not respond in time. Check that a microphone is connected and allowed for this site."
      );
    default:
      return err.message?.trim() || "Could not start the microphone.";
  }
}

/** Rejects with a TimeoutError when `promise` does not settle in time. */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error(message);
      error.name = "TimeoutError";
      reject(error);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Opens the microphone with a bounded wait.
 *
 * A permission prompt that is never answered (dismissed tab, kiosk browser,
 * enterprise policy) would otherwise leave the caller awaiting forever with no
 * visible feedback — the exact "clicking the mic does nothing" symptom.
 */
export async function requestMicrophoneStream(): Promise<MediaStream> {
  const issue = microphoneSupportIssue();
  if (issue) {
    const error = new Error(issue);
    error.name = "UnsupportedError";
    throw error;
  }

  const pending = navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  try {
    return await withTimeout(
      pending,
      MICROPHONE_START_TIMEOUT_MS,
      "The microphone did not respond. Check that a microphone is connected and allowed for this site, then try again.",
    );
  } catch (error) {
    if ((error as MicrophoneError).name === "TimeoutError") {
      // Release a stream that arrives after we already gave up.
      void pending.then(
        (stream) => stream.getTracks().forEach((track) => track.stop()),
        () => undefined,
      );
    }
    throw error;
  }
}
