/**
 * Ava voice transcription via OpenAI Whisper (same stack as the Python student assistant).
 * No native deps — uses fetch + FormData against the OpenAI Audio API.
 */

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set([".webm", ".mp3", ".wav", ".m4a", ".ogg", ".mp4"]);

const HALLUCINATIONS = new Set([
  "thank you",
  "thanks for watching",
  "thank you for watching",
  "please subscribe",
  "bye",
  ".",
  "",
]);

function openaiConfigured() {
  return Boolean((process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim());
}

function suffixOf(filename, contentType) {
  const fromName = String(filename || "").toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
  if (fromName && ALLOWED.has(fromName)) return fromName;
  const type = String(contentType || "").toLowerCase();
  if (type.includes("webm")) return ".webm";
  if (type.includes("ogg")) return ".ogg";
  if (type.includes("wav")) return ".wav";
  if (type.includes("mpeg") || type.includes("mp3")) return ".mp3";
  if (type.includes("mp4") || type.includes("m4a")) return ".m4a";
  return ".webm";
}

/**
 * Transcribe a short audio clip. Returns plain text.
 * @param {Buffer} data
 * @param {{ filename?: string, contentType?: string, language?: string }} opts
 */
export async function transcribeClip(data, opts = {}) {
  if (!data?.length || data.length > MAX_BYTES) {
    const err = new Error("Record a short clip under 8 MB.");
    err.statusCode = 400;
    throw err;
  }
  if (!openaiConfigured()) {
    const err = new Error("Voice transcription is not configured. Set OPENAI_API_KEY on Render.");
    err.statusCode = 503;
    throw err;
  }

  const key = (process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim();
  const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  const model = (process.env.WHISPER_MODEL || process.env.COMMUNITY_MODERATION_AI_TRANSCRIBE_MODEL || "whisper-1").trim();
  const requested = String(opts.language || "en").toLowerCase();
  const language = requested === "hi" || requested === "hinglish" ? "hi" : requested === "el" ? "el" : requested === "es" ? "es" : "en";
  const ext = suffixOf(opts.filename, opts.contentType);
  const filename = `clip${ext}`;
  const mime =
    opts.contentType ||
    (ext === ".webm"
      ? "audio/webm"
      : ext === ".ogg"
        ? "audio/ogg"
        : ext === ".wav"
          ? "audio/wav"
          : ext === ".mp3"
            ? "audio/mpeg"
            : "audio/mp4");

  const form = new FormData();
  form.append("file", new Blob([data], { type: mime }), filename);
  form.append("model", model);
  // Mixed or unknown speech is auto-detected; explicit choices improve accent accuracy.
  if (requested !== "hinglish" && requested !== "auto") {
    form.append("language", language);
  }
  form.append("response_format", "json");
  form.append(
    "prompt",
    requested === "hi"
      ? "चिकित्सा छात्र Ava से हिंदी में पढ़ाई के बारे में बात कर रहा है।"
      : requested === "hinglish"
        ? "Medical student speaking Hinglish to Ava about anatomy, physiology, pathology, and exam prep."
        : requested === "el"
          ? "Φοιτητής ιατρικής μιλά φυσικά στα ελληνικά, με οποιαδήποτε τοπική προφορά, για ανατομία, φυσιολογία, παθολογία και ιατρική ορολογία. Κατάγραψε ακριβώς τις λέξεις."
          : requested === "es"
            ? "Estudiante de medicina hablando español natural, con cualquier acento regional, sobre anatomía, fisiología, patología y vocabulario médico. Transcribe las palabras exactas."
            : requested === "auto"
              ? "Medical student speaking naturally in any language or accent. Preserve the exact language, medical terminology, tone, and vocabulary spoken."
        : "Medical student speaking clearly to Ava about anatomy, physiology, pathology, pharmacology, and exam prep. Prefer exact words spoken.",
  );
  form.append("temperature", "0");

  const response = await fetch(`${base}/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text();
    const err = new Error(detail.slice(0, 300) || `Whisper HTTP ${response.status}`);
    err.statusCode = response.status >= 500 ? 502 : 400;
    throw err;
  }
  const payload = await response.json();
  const text = String(payload?.text || "")
    .replace(/\s+/g, " ")
    .trim();
  const normalized = text.toLowerCase().replace(/[.!?,]+$/g, "").trim();
  if (!text || HALLUCINATIONS.has(normalized)) {
    const err = new Error("No clear speech was heard. Try again a little louder.");
    err.statusCode = 422;
    throw err;
  }
  return text;
}

export function transcriptionConfigured() {
  return openaiConfigured();
}
