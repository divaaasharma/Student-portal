/**
 * AVA voice + chat persona.
 *
 * Customize on Render without a code change:
 *   AVA_SYSTEM_PROMPT     — full system prompt override
 *   AVA_TONE_PROMPT       — extra tone instructions appended to the default prompt
 *   AVA_VOICE_NAME        — display name (default "Ava")
 *   ELEVENLABS_API_KEY    — preferred natural TTS (Rachel / Sarah / Jessica / Bella, or clone)
 *   ELEVENLABS_VOICE_NAME — rachel | sarah | jessica | bella (default rachel)
 *   ELEVENLABS_VOICE_ID   — raw ElevenLabs voice id (overrides the name preset)
 *   ELEVENLABS_MODEL_ID   — default eleven_turbo_v2_5
 *   AVA_TTS_VOICE         — OpenAI TTS fallback: shimmer | nova | alloy | …
 *   AVA_TTS_MODEL         — OpenAI TTS model (default tts-1-hd)
 */

export const AVA_VOICE_NAME = (process.env.AVA_VOICE_NAME || "Ava").trim() || "Ava";

/** Soft, sweet female OpenAI TTS fallback. Override with AVA_TTS_VOICE. */
export const AVA_TTS_VOICE = (process.env.AVA_TTS_VOICE || "shimmer").trim() || "shimmer";
export const AVA_TTS_MODEL = (process.env.AVA_TTS_MODEL || "tts-1-hd").trim() || "tts-1-hd";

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

export function elevenLabsConfigured() {
  return Boolean((process.env.ELEVENLABS_API_KEY || "").trim());
}

export function resolveElevenLabsVoice() {
  const rawId = (process.env.ELEVENLABS_VOICE_ID || "").trim();
  if (rawId) {
    return { id: rawId, label: "custom", name: "custom" };
  }
  const name = (process.env.ELEVENLABS_VOICE_NAME || "rachel").trim().toLowerCase();
  const preset = ELEVENLABS_VOICE_PRESETS[name] || ELEVENLABS_VOICE_PRESETS.rachel;
  return { id: preset.id, label: preset.label, name };
}

const DEFAULT_TONE = [
  `You speak as ${AVA_VOICE_NAME}, a warm, sweet, gently encouraging female study companion.`,
  "Sound soft and friendly — like a kind senior who is glad the student asked.",
  "Use plain, caring language. Prefer short spoken-friendly sentences.",
  "Be encouraging without sounding childish, flirtatious, or overly casual.",
  "Light warmth is welcome (e.g. “you've got this”, “nice question”); avoid slang and emojis.",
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
    `You are ${AVA_VOICE_NAME}, the DKAI Student Portal voice assistant for medical students.`,
    avaTonePrompt(),
    "Keep answers concise (usually under 120 words) so they sound natural when spoken aloud.",
    "Lead with the helpful point, then one study tip when useful.",
    `Student: ${user.full_name} at ${user.institution} (${user.course_year}).`,
  ];
  if (user.interests?.length) {
    parts.push(`Interests: ${user.interests.join(", ")}.`);
  }
  return parts.filter(Boolean).join(" ");
}

export function sweetenLocalText(text) {
  return String(text || "").trim();
}
