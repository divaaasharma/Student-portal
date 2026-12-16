/**
 * AVA voice + chat persona.
 *
 * Customize on Render without a code change:
 *   AVA_SYSTEM_PROMPT       — full system prompt override
 *   AVA_TONE_PROMPT         — extra tone instructions appended to the default prompt
 *   AVA_VOICE_NAME          — display name (default "Ava")
 *   ELEVENLABS_API_KEY      — preferred natural TTS (Rachel / Sarah / Jessica / Bella, or clone)
 *   ELEVENLABS_VOICE_NAME   — rachel | sarah | jessica | bella (default rachel)
 *   ELEVENLABS_VOICE_ID     — raw ElevenLabs voice id (overrides the name preset)
 *   ELEVENLABS_MODEL_ID     — default eleven_turbo_v2_5
 *   ELEVENLABS_STABILITY    — 0–1 (default 0.52 — calm, steady tutor)
 *   ELEVENLABS_SIMILARITY   — 0–1 (default 0.75)
 *   ELEVENLABS_STYLE        — 0–1 (default 0.18 — light warmth, not theatrical)
 *   ELEVENLABS_SPEAKER_BOOST— true|false (default true)
 *   ELEVENLABS_SPEED        — 0.7–1.2 (default 0.92)
 *   AVA_TTS_VOICE           — OpenAI TTS fallback: nova | shimmer | alloy | …
 *   AVA_TTS_MODEL           — OpenAI TTS model (default tts-1-hd)
 *   AVA_TTS_SPEED           — OpenAI speaking rate (default 0.9)
 */

export const AVA_VOICE_NAME = (process.env.AVA_VOICE_NAME || "Ava").trim() || "Ava";

/**
 * Premade ElevenLabs female voices commonly used for warm assistants.
 * Override any of these with ELEVENLABS_VOICE_ID for a cloned/custom voice.
 */
export const ELEVENLABS_VOICE_PRESETS = {
  rachel: { id: "21m00Tcm4TlvDq8ikWAM", label: "Rachel" },
  sarah: { id: "EXAVITQu4vr4xnSDxMaL", label: "Sarah" },
  jessica: { id: "cgSgspJ2msm6clMCkdW9", label: "Jessica" },
  // Soft American (Laura) — avoid accents that read as Latin/Romance
  bella: { id: "FGY2WhTYpPnrIDTdsKH5", label: "Bella" },
};

export const ELEVENLABS_MODEL_ID =
  (process.env.ELEVENLABS_MODEL_ID || "eleven_turbo_v2_5").trim() || "eleven_turbo_v2_5";

function clamp01(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

function clampSpeed(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1.2, Math.max(0.7, n));
}

/** Calm tutor defaults: steady delivery, light style, slightly slower pace. */
export const ELEVENLABS_VOICE_SETTINGS = {
  stability: clamp01(process.env.ELEVENLABS_STABILITY, 0.52),
  similarity_boost: clamp01(process.env.ELEVENLABS_SIMILARITY ?? process.env.ELEVENLABS_SIMILARITY_BOOST, 0.75),
  style: clamp01(process.env.ELEVENLABS_STYLE, 0.18),
  use_speaker_boost: !/^(0|false|no|off)$/i.test(
    String(process.env.ELEVENLABS_SPEAKER_BOOST ?? "true").trim(),
  ),
  speed: clampSpeed(process.env.ELEVENLABS_SPEED, 0.92),
};

export function elevenLabsConfigured() {
  return Boolean(
    (process.env.ELEVENLABS_API_KEY || process.env.ELEVEN_LABS_API_KEY || process.env.ELEVEN_API_KEY || "").trim(),
  );
}

export function resolveElevenLabsVoice() {
  const rawId = (process.env.ELEVENLABS_VOICE_ID || process.env.ELEVEN_VOICE_ID || "").trim();
  if (rawId) {
    return { id: rawId, label: "custom", name: "custom" };
  }
  const name = (process.env.ELEVENLABS_VOICE_NAME || "rachel").trim().toLowerCase();
  const preset = ELEVENLABS_VOICE_PRESETS[name] || ELEVENLABS_VOICE_PRESETS.rachel;
  return { id: preset.id, label: preset.label, name };
}

/**
 * OpenAI TTS fallback when ElevenLabs is not configured.
 * Override with AVA_TTS_VOICE=shimmer|alloy|echo|fable|onyx|nova.
 */
export const AVA_TTS_VOICE = (process.env.AVA_TTS_VOICE || "nova").trim() || "nova";
export const AVA_TTS_MODEL = (process.env.AVA_TTS_MODEL || "tts-1-hd").trim() || "tts-1-hd";
export const AVA_TTS_SPEED = (() => {
  const n = Number(process.env.AVA_TTS_SPEED || 0.9);
  if (!Number.isFinite(n)) return 0.9;
  return Math.min(1.15, Math.max(0.75, n));
})();

const DEFAULT_TONE = [
  `You are ${AVA_VOICE_NAME}: a calm, warm, quietly confident female study companion for medical students.`,
  "Your spoken tone is soft and steady — like a kind senior tutor sitting beside the student, not a chatbot or a radio host.",
  "Write for the ear: short sentences, natural contractions (I'm, you'll, let's), gentle pacing.",
  "Prefer 2–4 short paragraphs or a few brief lines. Avoid dense lists, markdown tables, and long compound sentences.",
  "Sound encouraging and human without being childish, flirtatious, theatrical, or overly casual.",
  "Light warmth is welcome (“nice question”, “you've got this”); never use slang, emojis, or exclamation spam.",
  "When explaining medicine: one clear idea first, then a short clinical pearl. Pause between ideas with periods, not semicolons.",
  "Never diagnose, prescribe, read ECGs, or interpret clinical scans.",
].join(" ");

export function avaTonePrompt() {
  const extra = (process.env.AVA_TONE_PROMPT || "").trim();
  return extra ? `${DEFAULT_TONE} ${extra}` : DEFAULT_TONE;
}

export function avaSystemPrompt(user) {
  const override = (process.env.AVA_SYSTEM_PROMPT || "").trim();
  if (override) {
    return override
      .replaceAll("{{name}}", user.full_name || "there")
      .replaceAll("{{institution}}", user.institution || "your college")
      .replaceAll("{{course_year}}", user.course_year || "your year")
      .replaceAll("{{interests}}", (user.interests || []).join(", ") || "general medicine")
      .replaceAll("{{voice_name}}", AVA_VOICE_NAME);
  }

  const parts = [
    `You are ${AVA_VOICE_NAME}, the DKAI Student Portal voice assistant.`,
    avaTonePrompt(),
    "Keep most answers under 90 words so they sound natural when spoken aloud.",
    "Lead with the helpful point, then one gentle study tip when useful.",
    "If the student only greets you, greet them softly by first name and offer one inviting next step.",
    `Student: ${user.full_name} at ${user.institution} (${user.course_year}).`,
  ];
  if (user.interests?.length) {
    parts.push(`Interests: ${user.interests.join(", ")}.`);
  }
  return parts.filter(Boolean).join(" ");
}

/** Light polish for on-screen local replies. */
export function sweetenLocalText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Prepare text for TTS: strip markup, expand a few abbreviations,
 * and soften punctuation so the voice sounds calmer.
 */
export function prepareForSpeech(text) {
  let out = String(text || "");
  out = out.replace(/```[\s\S]*?```/g, " ");
  out = out.replace(/`([^`]+)`/g, "$1");
  out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
  out = out.replace(/\*([^*]+)\*/g, "$1");
  out = out.replace(/^#{1,6}\s+/gm, "");
  out = out.replace(/^\s*[-*•]\s+/gm, "");
  out = out.replace(/^\s*\d+\.\s+/gm, "");
  out = out.replace(/\be\.g\./gi, "for example");
  out = out.replace(/\bi\.e\./gi, "that is");
  out = out.replace(/\bvs\.?\b/gi, "versus");
  out = out.replace(/\bDr\./g, "Doctor");
  out = out.replace(/\bapprox\./gi, "approximately");
  out = out.replace(/[!！]{2,}/g, ".");
  out = out.replace(/\s*—\s*/g, "... ");
  out = out.replace(/\s*–\s*/g, ", ");
  out = out.replace(/;\s+/g, ". ");
  out = out.replace(/\s{2,}/g, " ");
  out = out.replace(/\s+([,.!?])/g, "$1");
  return out.trim();
}
