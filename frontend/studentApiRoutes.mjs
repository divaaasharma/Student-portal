/**
 * Local student API for Render. Platform upstream (health.dkaitech.com)
 * does not expose /api/student/* yet — every student route is handled here
 * so the portal stays live without the monorepo Python API.
 */
import crypto from "crypto";
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  flushStore,
  publicProfile,
  readStore,
  recordStudentLogin,
  reloadStoreIfRemote,
  writeStore,
  userFromSession,
} from "./studentStore.mjs";
import {
  communityDbEnabled,
  ensureCommunityDb,
  insertCommunityMessage,
  getCommunityMessagesByIds,
  listCommunityActivityTimestamps,
  listCommunityMessages,
} from "./communityDb.mjs";
import {
  findMessageById,
  MAX_PINS_PER_USER,
  migrateLegacyChatPins,
  pinnedIdSet,
  pruneUnavailablePins,
  sanitizeMessageId,
  setMessagePinned,
  unavailablePinStub,
  withSavedFlags,
} from "./messagePins.mjs";
import {
  AVA_TTS_MODEL,
  AVA_TTS_SPEED,
  AVA_TTS_VOICE,
  AVA_VOICE_NAME,
  ELEVENLABS_MODEL_ID,
  ELEVENLABS_VOICE_SETTINGS,
  prepareForSpeech,
  avaSystemPrompt,
  elevenLabsConfigured,
  resolveElevenLabsVoice,
  sweetenLocalText,
} from "./avaPersona.mjs";
import {
  attachRoomEventStream,
  issueRealtimeTicket,
  notifyDirectChanged,
  notifyRoomChanged,
} from "./studentRealtime.mjs";
import { buildResearchBrief, runMedicalSearch } from "./medicalSearch.mjs";
import {
  deleteAnalyserStored,
  excerptFromUpload,
  groundedAnswer,
  readAnalyserStored,
  readMultipartUpload,
  serializeDocument,
  serializeMessage,
  storeAnalyserFile,
  validateAnalyserUpload,
} from "./analyserService.mjs";
import { transcribeClip, transcriptionConfigured } from "./voiceTranscribe.mjs";
import { voiceGatewayTextTurn, voiceOrchestratorEnabled } from "./voiceStack/gateway.mjs";
import { attachVoiceAssistantWs } from "./voiceStack/gatewayWs.mjs";
import {
  OpenAlexError,
  appraiseFromAbstracts,
  getWork,
  openalexKey,
  searchEvidenceWorks,
} from "./evidenceOpenAlex.mjs";
import {
  browserLivekitUrl,
  createLivekitJoinToken,
  livekitConfigured,
} from "./livekitToken.mjs";

const SESSION_COOKIE = "sp_session";
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const STUDY_TOPICS = [
  "Anatomy",
  "Physiology",
  "Pathology",
  "Pharmacology",
  "Clinical Cases",
  "Research",
];

let anatomyCatalog = { systems: [], regions: [], systems_detail: {}, regions_detail: {}, structures: {} };
try {
  const catalogPath = path.join(__dirname, "anatomyCatalog.json");
  anatomyCatalog = JSON.parse(readFileSync(catalogPath, "utf8"));
  const systemCount = (anatomyCatalog.systems || []).length;
  const detailCount = Object.keys(anatomyCatalog.systems_detail || {}).length;
  console.log(
    `anatomy catalog loaded (${systemCount} systems, ${detailCount} details, ${catalogPath})`,
  );
} catch (err) {
  console.error("anatomy catalog failed to load", err.message);
}

function readMultipartFields(req) {
  return new Promise((resolve, reject) => {
    const header = String(req.headers["content-type"] || "");
    const match = header.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!match) {
      resolve({});
      return;
    }
    const boundary = `--${(match[1] || match[2] || "").trim()}`;
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("error", reject);
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const fields = {};
      const parts = raw.toString("latin1").split(boundary);
      for (const part of parts) {
        const splitAt = part.indexOf("\r\n\r\n");
        if (splitAt < 0) continue;
        const head = part.slice(0, splitAt);
        const name = head.match(/name="([^"]+)"/);
        if (!name || /filename="/.test(head)) continue;
        let value = part.slice(splitAt + 4);
        if (value.endsWith("\r\n")) value = value.slice(0, -2);
        if (value.endsWith("--")) value = value.slice(0, -2);
        fields[name[1]] = Buffer.from(value, "latin1").toString("utf8");
      }
      resolve(fields);
    });
  });
}

const DIRECT_MAX_FILES = 8;
const DIRECT_MAX_TOTAL = 50 * 1024 * 1024;
const DIRECT_TYPES = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  pdf: "application/pdf",
  txt: "text/plain",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  aac: "audio/aac",
};

function directError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function directExtension(filename) {
  const base = String(filename || "").trim().split(/[/\\]/).pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

function publicDirectAttachment(item) {
  return {
    id: item.id,
    filename: item.filename,
    kind: item.kind,
    content_type: item.content_type,
    byte_size: item.byte_size,
  };
}

function publicDirectMessage(message) {
  const attachments = Array.isArray(message?.attachments)
    ? message.attachments.filter((item) => item?.id && item?.filename).map(publicDirectAttachment)
    : [];
  return { ...message, attachments, attachment: attachments[0] || null };
}

function readDirectMultipart(req) {
  return new Promise((resolve, reject) => {
    const header = String(req.headers["content-type"] || "");
    const match = header.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!match) {
      reject(directError(400, "Invalid form data."));
      return;
    }
    const boundary = Buffer.from(`--${(match[1] || match[2] || "").trim()}`);
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > DIRECT_MAX_TOTAL + 64 * 1024) {
        reject(directError(413, "Attachments must total 50 MiB or less."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks);
        const fields = {};
        const files = [];
        let start = 0;
        while (start < raw.length) {
          const boundaryAt = raw.indexOf(boundary, start);
          if (boundaryAt < 0) break;
          let partStart = boundaryAt + boundary.length;
          if (raw[partStart] === 0x2d && raw[partStart + 1] === 0x2d) break;
          if (raw[partStart] === 0x0d && raw[partStart + 1] === 0x0a) partStart += 2;
          const nextBoundary = raw.indexOf(boundary, partStart);
          if (nextBoundary < 0) break;
          let partEnd = nextBoundary;
          if (partEnd >= 2 && raw[partEnd - 2] === 0x0d && raw[partEnd - 1] === 0x0a) partEnd -= 2;
          const part = raw.subarray(partStart, partEnd);
          const splitAt = part.indexOf(Buffer.from("\r\n\r\n"));
          if (splitAt >= 0) {
            const head = part.subarray(0, splitAt).toString("utf8");
            const name = head.match(/name="([^"]+)"/)?.[1] || "";
            const filename = head.match(/filename="([^"]*)"/)?.[1];
            const body = part.subarray(splitAt + 4);
            if (filename != null && (name === "files" || name === "file" || name === "audio")) {
              files.push(checkedDirectFile(filename, body));
            } else if (name) {
              fields[name] = body.toString("utf8");
            }
          }
          start = nextBoundary;
        }
        resolve({ fields, files });
      } catch (error) {
        reject(error);
      }
    });
  });
}

function checkedDirectFile(filename, bytes) {
  const cleaned = String(filename || "").trim().split(/[/\\]/).pop() || "attachment";
  const extension = directExtension(cleaned);
  const contentType = DIRECT_TYPES[extension];
  if (!contentType) throw directError(400, `${cleaned}: unsupported file type.`);
  if (!bytes.length) throw directError(400, `${cleaned}: the file is empty.`);
  const media = ["mp4", "webm", "mov", "mp3", "m4a", "wav", "ogg", "opus", "aac"].includes(extension);
  const limit = media ? 25 * 1024 * 1024 : 10 * 1024 * 1024;
  if (bytes.length > limit) throw directError(413, `${cleaned}: maximum size is ${limit / (1024 * 1024)} MiB.`);
  return { filename: cleaned, data: bytes, contentType };
}

async function readMessageDraft(req) {
  const type = String(req.headers["content-type"] || "");
  if (type.includes("multipart/form-data")) {
    const parsed = await readDirectMultipart(req);
    if (parsed.files.length > DIRECT_MAX_FILES) {
      throw directError(400, "Choose no more than 8 attachments per message.");
    }
    const total = parsed.files.reduce((sum, file) => sum + file.data.length, 0);
    if (total > DIRECT_MAX_TOTAL) throw directError(413, "Attachments must total 50 MiB or less.");
    return {
      body: String(parsed.fields.body || parsed.fields.text || "").trim(),
      clientMessageId: String(parsed.fields.client_message_id || "").trim(),
      files: parsed.files,
    };
  }
  return {
    body: String(req.body?.body || req.body?.text || "").trim(),
    clientMessageId: String(req.body?.client_message_id || "").trim(),
    files: [],
  };
}

function libraryKind(filename, contentType) {
  const lower = String(filename || "").toLowerCase();
  const type = String(contentType || "").toLowerCase();
  if (type.includes("pdf") || lower.endsWith(".pdf")) return "pdf";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("text/") || lower.endsWith(".txt") || lower.endsWith(".md")) return "note";
  return "document";
}

function saveLibraryUpload(store, user, file, source, context = "") {
  if (!file?.data?.length) return null;
  if (!store.file_library) store.file_library = {};
  const filename = String(file.filename || "upload").slice(0, 200);
  const stored = storeAnalyserFile(file.data, user.user_id, filename);
  const item = {
    id: crypto.randomUUID(), user_id: user.user_id, filename,
    kind: libraryKind(filename, file.contentType),
    content_type: file.contentType || "application/octet-stream",
    byte_size: file.data.length, created_at: new Date().toISOString(),
    source, context, storage_backend: stored.storageBackend,
    storage_key: stored.storageKey, content_base64: stored.contentBase64,
  };
  store.file_library[item.id] = item;
  return item;
}

function attachmentPayload(item) {
  return item ? { id: item.id, kind: item.kind, filename: item.filename, content_type: item.content_type, byte_size: item.byte_size } : null;
}

function requireLocalStudent(req, res) {
  const user = userFromSession(req.cookies?.[SESSION_COOKIE]);
  if (!user) {
    res.status(401).json({ detail: "Not authenticated" });
    return null;
  }
  return user;
}

function channelPayload(channel, joined = true, role = "member") {
  return {
    id: channel.id,
    slug: channel.slug,
    name: channel.name,
    kind: channel.kind,
    specialty_tag: channel.specialty_tag ?? null,
    joined,
    subtitle: channel.subtitle ?? null,
    my_role: joined ? role : null,
    join_policy: channel.join_policy || "open",
    invite_code: channel.invite_code || undefined,
  };
}

function ensurePlatformChannels(store) {
  if (!store.channels) store.channels = {};
  if (!store.channel_members) store.channel_members = {};
  if (!store.channel_messages) store.channel_messages = {};
  if (!store.direct_threads) store.direct_threads = {};
  if (!store.direct_messages) store.direct_messages = {};
  if (!store.cases) store.cases = {};
  if (!store.documents) store.documents = {};
  if (!store.analyser_messages) store.analyser_messages = {};
  if (!store.chat_messages) store.chat_messages = {};
  if (!store.message_pins) store.message_pins = {};
  if (!store.message_pin_snapshots) store.message_pin_snapshots = {};
  if (!store.direct_thread_pins) store.direct_thread_pins = {};
  if (!store.research_briefs) store.research_briefs = {};
  if (!store.study_decks) store.study_decks = {};
  if (!store.lecture_notes) store.lecture_notes = {};
  if (!store.file_library) store.file_library = {};
  if (!store.friends) store.friends = {};
  if (!store.friend_requests) store.friend_requests = {};
  if (!store.blocks) store.blocks = {};

  const seed = [
    {
      id: "ch-general",
      slug: "general",
      name: "Student Lounge",
      kind: "general",
      specialty_tag: null,
      subtitle: "All students",
      join_policy: "open",
    },
    ...STUDY_TOPICS.map((topic) => {
      const slug = topic.toLowerCase().replace(/\s+/g, "-");
      return {
        id: `ch-${slug}`,
        slug,
        name: topic,
        kind: "specialty",
        specialty_tag: topic,
        subtitle: `${topic} study room`,
        join_policy: "open",
      };
    }),
  ];

  for (const channel of seed) {
    if (!store.channels[channel.slug]) {
      store.channels[channel.slug] = channel;
      store.channel_messages[channel.slug] = store.channel_messages[channel.slug] || [];
    }
  }
  return store;
}

function ensureMember(store, slug, userId, role = "member") {
  const key = `${slug}:${userId}`;
  if (!store.channel_members[key]) {
    store.channel_members[key] = { slug, user_id: userId, role, status: "active" };
  }
  return store.channel_members[key];
}

function communityDirectory(store, user) {
  ensurePlatformChannels(store);
  const general = [];
  const study_specialties = [];
  const private_groups = [];

  for (const channel of Object.values(store.channels)) {
    if (channel.is_archived) continue;
    const membership = store.channel_members[`${channel.slug}:${user.user_id}`];
    const joined = Boolean(membership && membership.status === "active");
    // Auto-join platform rooms so the sidebar is usable immediately.
    const autoJoin = channel.kind === "general" || channel.kind === "specialty";
    const effectiveJoined = joined || autoJoin;
    if (autoJoin && !joined) {
      ensureMember(store, channel.slug, user.user_id, channel.kind === "general" ? "member" : "member");
    }
    const role = store.channel_members[`${channel.slug}:${user.user_id}`]?.role || "member";
    const payload = channelPayload(channel, effectiveJoined, role);
    if (channel.kind === "general") general.push(payload);
    else if (channel.kind === "specialty") study_specialties.push(payload);
    else private_groups.push(payload);
  }

  writeStore(store);
  return {
    general,
    study_specialties,
    private_groups,
    default_slug: "general",
  };
}

function settingsPayload(user) {
  return {
    ...publicProfile(user, { includePrivate: true }),
    email: user.email,
    phone_e164: user.phone_e164 || null,
    has_avatar: Boolean(user.has_avatar),
    avatar_url: user.avatar_url || null,
    privacy: user.privacy || {
      show_institution: true,
      show_course_year: true,
      show_interests: true,
      allow_direct_messages: true,
    },
  };
}

function hasBlocked(store, blockerId, targetId) {
  return (store.blocks?.[blockerId] || []).some((entry) => entry.user_id === targetId);
}

function directMessagesBlocked(store, firstId, secondId) {
  return hasBlocked(store, firstId, secondId) || hasBlocked(store, secondId, firstId);
}

function profileForViewer(store, viewer, other) {
  const profile = publicProfile(other);
  const blockedByViewer = hasBlocked(store, viewer.user_id, other.user_id);
  const targetAllowsMessages = other.privacy?.allow_direct_messages !== false;
  return {
    ...profile,
    is_blocked: blockedByViewer,
    can_message: !directMessagesBlocked(store, viewer.user_id, other.user_id) && targetAllowsMessages,
  };
}

function avaReply(text, tools = ["help"], metadata = {}) {
  return {
    text,
    tools_used: tools,
    pending_confirmation: null,
    ...metadata,
  };
}

const FLASHCARD_COUNT = 8;
const QUIZ_COUNT = 5;
const STUDY_EXCERPT_CHARS = 12_000;
const STUDY_SUPPORT_DISCLAIMER =
  "Educational study aid only. Verify against your course materials before exams.";

function openaiConfigured() {
  return Boolean((process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim());
}

function openaiChatConfig() {
  const key = (process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim();
  const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  const model = process.env.OPENAI_MODEL || process.env.LLM_MODEL || "gpt-4o-mini";
  return { key, base, model };
}

async function openaiChatCompletion({ system, userContent, temperature = 0.35 }) {
  const { key, base, model } = openaiChatConfig();
  if (!key) return null;
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ],
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail.slice(0, 300) || `LLM HTTP ${response.status}`);
  }
  const data = await response.json();
  return data?.choices?.[0]?.message?.content?.trim() || null;
}

function parseActiveFiles(raw) {
  if (Array.isArray(raw)) return raw.map((item) => String(item || "").trim()).filter(Boolean);
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item || "").trim()).filter(Boolean);
    } catch {
      return raw.split(",").map((item) => item.trim()).filter(Boolean);
    }
  }
  return [];
}

function lectureContextFor(user, activeFiles = []) {
  const names = new Set(parseActiveFiles(activeFiles).map((name) => name.toLowerCase()));
  if (!names.size) return "";
  const store = ensurePlatformChannels(readStore());
  const notes = Object.values(store.lecture_notes || {}).filter((note) => note.user_id === user.user_id);
  const matched = notes.filter((note) => names.has(String(note.filename || "").toLowerCase()));
  const selected = (matched.length ? matched : notes.slice(-3)).slice(-5);
  const blocks = selected
    .map((note) => {
      const excerpt = String(note.excerpt || note.assistant_text || "").trim().slice(0, 6000);
      if (!excerpt) return null;
      return `File: ${note.filename}\n${excerpt}`;
    })
    .filter(Boolean);
  if (!blocks.length) return "";
  return `The student attached lecture material. Answer from these notes when relevant. If the answer is not in the notes, say so briefly and give general study guidance.\n\n${blocks.join("\n\n---\n\n")}`;
}

async function llmReply(message, user, language = "en", activeFiles = []) {
  const { key, base, model } = openaiChatConfig();
  if (!key) return null;
  const lang = String(language || "en").toLowerCase();
  const languageLine =
    lang === "hi"
      ? "Reply in clear Hindi (Devanagari). Keep medical terms accurate."
      : lang === "hinglish"
        ? "Reply in natural Hinglish (Hindi + English mix), warm and clear for medical students."
        : lang === "el"
          ? "Reply in natural modern Greek. Preserve accurate Greek and international medical terminology."
          : lang === "es"
            ? "Reply in natural Spanish. Match the student's regional vocabulary while keeping medical terminology accurate."
          : lang === "auto"
            ? "Detect the student's language and reply in that same language, matching their vocabulary naturally while keeping medical terminology accurate."
        : "Reply in clear English.";
  const docContext = lectureContextFor(user, activeFiles);
  const system = docContext
    ? `${avaSystemPrompt(user)}\n\n${languageLine}\n\n${docContext}`
    : `${avaSystemPrompt(user)}\n\n${languageLine}`;

  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.45,
      messages: [
        { role: "system", content: system },
        { role: "user", content: message },
      ],
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail.slice(0, 300) || `LLM HTTP ${response.status}`);
  }
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  return text || null;
}

function parseJsonObject(text) {
  let raw = String(text || "").trim();
  if (raw.startsWith("```")) {
    const lines = raw.split(/\r?\n/);
    if (lines[0]?.startsWith("```")) lines.shift();
    if (lines[lines.length - 1]?.trim().startsWith("```")) lines.pop();
    raw = lines.join("\n").trim();
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Study assistant returned unusable JSON.");
  const snippet = raw.slice(start, end + 1).replace(/,(\s*[}\]])/g, "$1");
  const data = JSON.parse(snippet);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Study assistant returned unusable JSON.");
  }
  return data;
}

function cleanFlashcards(data) {
  const cards = Array.isArray(data.cards) ? data.cards : [];
  if (cards.length !== FLASHCARD_COUNT) {
    throw new Error(`Expected ${FLASHCARD_COUNT} flashcards.`);
  }
  return cards.map((card) => {
    const front = String(card?.front || "").replace(/\s+/g, " ").trim();
    const back = String(card?.back || "").replace(/\s+/g, " ").trim();
    const explanation = String(card?.explanation || "").replace(/\s+/g, " ").trim();
    if (!front || !back || !explanation) throw new Error("Flashcard fields missing.");
    return { front, back, explanation };
  });
}

function cleanQuestions(data) {
  const questions = Array.isArray(data.questions) ? data.questions : [];
  if (questions.length !== QUIZ_COUNT) {
    throw new Error(`Expected ${QUIZ_COUNT} quiz questions.`);
  }
  return questions.map((question) => {
    const stem = String(question?.stem || "").replace(/\s+/g, " ").trim();
    const rationale = String(question?.rationale || "").replace(/\s+/g, " ").trim();
    const options = Array.isArray(question?.options) ? question.options : [];
    const index = question?.correct_index;
    if (
      !stem ||
      !rationale ||
      options.length !== 4 ||
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index > 3
    ) {
      throw new Error("Quiz question fields missing.");
    }
    const labels = options.map((option) => String(option || "").replace(/\s+/g, " ").trim());
    if (labels.some((label) => !label)) throw new Error("Quiz options missing.");
    return { stem, options: labels, correct_index: index, rationale };
  });
}

function publicStudyCards(deck) {
  const cards = Array.isArray(deck.cards) ? deck.cards : [];
  if (deck.kind === "flashcards") {
    return cards.map((card) => ({
      front: String(card.front || ""),
      back: String(card.back || ""),
      explanation: String(card.explanation || ""),
    }));
  }
  return cards.map((card) => ({
    stem: String(card.stem || ""),
    options: Array.isArray(card.options) ? card.options.map((item) => String(item || "")) : [],
  }));
}

function serializeStudyDeck(deck) {
  return {
    id: deck.id,
    kind: deck.kind,
    source: deck.source,
    topic: deck.topic,
    document_id: deck.document_id,
    exam: deck.exam,
    title: deck.title,
    cards: publicStudyCards(deck),
    latest_score: deck.latest_score,
    missed: Array.isArray(deck.missed) ? deck.missed : [],
    disclaimer: deck.disclaimer || STUDY_SUPPORT_DISCLAIMER,
    created_at: deck.created_at,
    updated_at: deck.updated_at,
  };
}

async function generateStudyContent({ kind, material, exam }) {
  const flashSystem =
    "You write active-recall flashcards for a medical student from the supplied material only. " +
    "Return one JSON object and nothing else. Keys: title, cards. " +
    `cards must contain exactly ${FLASHCARD_COUNT} objects with keys front, back, and explanation. ` +
    "Do not invent facts that are not supported by the material.";
  const quizSystem =
    "You write clinical vignette multiple-choice questions for a medical student from the supplied material only. " +
    "Return one JSON object and nothing else. Keys: title, questions. " +
    `questions must contain exactly ${QUIZ_COUNT} objects with keys stem, options, correct_index, and rationale. ` +
    "options is an array of exactly 4 strings. correct_index is 0, 1, 2, or 3. " +
    "Do not invent facts that are not supported by the material.";
  const system = kind === "flashcards" ? flashSystem : quizSystem;
  const examLine = exam ? `Exam style: ${exam}\n` : "";
  const raw = await openaiChatCompletion({
    system,
    userContent: `${examLine}Material:\n${material}`,
    temperature: 0.2,
  });
  if (!raw) return null;
  let data = parseJsonObject(raw);
  try {
    const cards = kind === "flashcards" ? cleanFlashcards(data) : cleanQuestions(data);
    const title = String(data.title || "").replace(/\s+/g, " ").trim();
    return { title, cards };
  } catch (firstError) {
    const retry = await openaiChatCompletion({
      system: "Return one valid JSON object and nothing else. Keep the same content.",
      userContent: raw.slice(0, 6000),
      temperature: 0,
    });
    if (!retry) throw firstError;
    data = parseJsonObject(retry);
    const cards = kind === "flashcards" ? cleanFlashcards(data) : cleanQuestions(data);
    const title = String(data.title || "").replace(/\s+/g, " ").trim();
    return { title, cards };
  }
}

function elevenLabsLanguageCode(language) {
  const lang = String(language || "en").toLowerCase();
  if (lang === "hi" || lang.startsWith("hi-") || lang === "hinglish") return "hi";
  if (lang === "el" || lang.startsWith("el-")) return "el";
  if (lang === "es" || lang.startsWith("es-")) return "es";
  return (process.env.ELEVENLABS_LANGUAGE_CODE || "en").trim() || "en";
}

/**
 * Preferred TTS: ElevenLabs with tuned voice_settings for a warm, calm tutor.
 * Returns { audio, voice } or null when no API key is set.
 */
async function elevenLabsTtsAudio(text, language = "en") {
  if (!elevenLabsConfigured()) return null;
  const voice = resolveElevenLabsVoice();
  const spoken = prepareForSpeech(text).slice(0, 5000);
  if (!spoken) return null;

  const base = (
    process.env.ELEVENLABS_API_BASE_URL ||
    process.env.ELEVENLABS_BASE_URL ||
    "https://api.elevenlabs.io"
  ).replace(/\/$/, "");
  const response = await fetch(
    `${base}/v1/text-to-speech/${encodeURIComponent(voice.id)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: {
        "xi-api-key": (
          process.env.ELEVENLABS_API_KEY ||
          process.env.ELEVEN_LABS_API_KEY ||
          process.env.ELEVEN_API_KEY ||
          ""
        ).trim(),
        accept: "audio/mpeg",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        text: spoken,
        model_id: ELEVENLABS_MODEL_ID,
        language_code: elevenLabsLanguageCode(language),
        voice_settings: { ...ELEVENLABS_VOICE_SETTINGS },
      }),
    },
  );
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail.slice(0, 300) || `ElevenLabs TTS HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return buffer.length ? { audio: buffer, voice } : null;
}

async function openaiTtsAudio(text) {
  const key = process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "";
  const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  if (!key) return null;
  const response = await fetch(`${base}/audio/speech`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: AVA_TTS_MODEL,
      voice: AVA_TTS_VOICE,
      input: prepareForSpeech(text).slice(0, 4000),
      // Calm tutor pacing — slightly under 1.0 keeps warmth without sounding rushed.
      speed: AVA_TTS_SPEED,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail.slice(0, 300) || `TTS HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) return null;
  return { audio: buffer, provider: "openai", voice: AVA_TTS_VOICE };
}

/** ElevenLabs first, then OpenAI — browser speech is the client-side last resort. */
async function synthesizeAvaSpeech(text, language = "en") {
  if (elevenLabsConfigured()) {
    try {
      const result = await elevenLabsTtsAudio(text, language);
      if (result?.audio) {
        return {
          audio: result.audio,
          provider: "elevenlabs",
          voice: result.voice.label || result.voice.name || result.voice.id,
        };
      }
    } catch (err) {
      console.error("elevenlabs tts failed; trying OpenAI fallback", err.message);
    }
  }
  return openaiTtsAudio(text);
}

function localAssistantReply(message, user) {
  const text = String(message || "").trim();
  const folded = text.toLowerCase();
  const first = (user.full_name || "there").split(" ")[0];
  if (!text) {
    return avaReply(
      sweetenLocalText(
        `Whenever you're ready, say hello, ask a study question, or upload a lecture PDF — I'm here with you.`,
      ),
    );
  }
  if (/^(hi|hello|hey|namaste|good (morning|afternoon|evening))\b/.test(folded)) {
    return avaReply(
      sweetenLocalText(
        `Hi ${first}. I'm ${AVA_VOICE_NAME}. I can help with study questions, lecture notes, and your clinic timeline. Ask me anything about ${user.interests?.[0] || "your coursework"}, and we'll take it one calm step at a time.`,
      ),
      ["help"],
    );
  }
  if (/\b(who am i|my profile|my year|my interests)\b/.test(folded)) {
    return avaReply(
      sweetenLocalText(
        `You're ${user.full_name}, ${user.course_year} at ${user.institution}. Interests on your profile: ${(user.interests || []).join(", ") || "not set yet"}.`,
      ),
      ["profile"],
    );
  }
  if (/\b(help|what can you do)\b/.test(folded)) {
    return avaReply(
      sweetenLocalText(
        `I can show your profile, answer study questions, and guide lecture-note quizzes. Upload a PDF or lecture video, then say “quiz me” or “my notes”. I don’t diagnose or interpret scans — just steady study support.`,
      ),
      ["help"],
    );
  }
  return avaReply(
    sweetenLocalText(
      `Here’s a gentle study take on “${text.slice(0, 160)}”: try definition → mechanism → clinical clue → one exam pearl. ` +
        `Want a deeper answer? Add an OPENAI_API_KEY on Render, or upload a lecture PDF and ask about that file — I'll walk through it with you.`,
    ),
    ["study"],
  );
}

function slugify(name) {
  const base = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "group"}-${crypto.randomBytes(3).toString("hex")}`;
}

function localDayKey(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function streakFromDayKeys(dayKeys, timezoneOffsetMinutes = 0) {
  const days = new Set(dayKeys.filter(Boolean));
  if (!days.size) return 0;
  const offset = Number.isFinite(Number(timezoneOffsetMinutes)) ? Number(timezoneOffsetMinutes) : 0;
  const now = new Date(Date.now() - offset * 60_000);
  const todayKey = localDayKey(now.toISOString());
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = localDayKey(yesterday.toISOString());
  let cursor = days.has(todayKey) ? new Date(now) : days.has(yesterdayKey) ? yesterday : null;
  if (!cursor) return 0;
  let count = 0;
  while (true) {
    const key = localDayKey(cursor.toISOString());
    if (!days.has(key)) break;
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return count;
}

function messageAuthorId(message) {
  return message?.author?.id || message?.author?.user_id || message?.author_id || null;
}

/** Mirror Python workspace_service: community posts, DMs, analyser uploads (+ legacy chat). */
function workspaceActivityDayKeys(store, userId) {
  const keys = [];
  for (const messages of Object.values(store.channel_messages || {})) {
    for (const m of messages || []) {
      if (messageAuthorId(m) === userId) keys.push(localDayKey(m.created_at));
    }
  }
  for (const messages of Object.values(store.direct_messages || {})) {
    for (const m of messages || []) {
      if (messageAuthorId(m) === userId) keys.push(localDayKey(m.created_at));
    }
  }
  for (const m of Object.values(store.chat_messages || {})) {
    if (m.author_id === userId) keys.push(localDayKey(m.created_at));
  }
  for (const doc of Object.values(store.documents || {})) {
    if (doc.user_id === userId) keys.push(localDayKey(doc.created_at));
  }
  for (const [docId, msgs] of Object.entries(store.analyser_messages || {})) {
    const doc = store.documents?.[docId];
    if (!doc || doc.user_id !== userId) continue;
    for (const m of msgs || []) {
      if (m.role === "user") keys.push(localDayKey(m.created_at));
    }
  }
  return keys;
}

function allStudentDocuments(store, userId) {
  const rows = [];
  for (const doc of Object.values(store.documents || {})) {
    if (doc.user_id !== userId) continue;
    rows.push({ ...serializeDocument(doc), library_id: `analyser:${doc.id}`, source: doc.source_url ? "Website import" : "Document analyser", context: doc.source_url || "", downloadable: true });
  }
  for (const doc of Object.values(store.file_library || {})) {
    if (doc.user_id !== userId) continue;
    rows.push({ id: doc.id, library_id: `library:${doc.id}`, filename: doc.filename, kind: doc.kind, content_type: doc.content_type, byte_size: doc.byte_size || 0, page_count: null, created_at: doc.created_at, source: doc.source || "Upload", context: doc.context || "", downloadable: true });
  }
  for (const note of Object.values(store.lecture_notes || {})) {
    if (note.user_id !== userId || note.library_document_id) continue;
    rows.push({ id: note.id, library_id: `lecture:${note.id}`, filename: note.filename || `${note.title || "Lecture notes"}.txt`, kind: String(note.filename || "").toLowerCase().endsWith(".pdf") ? "pdf" : "note", content_type: "text/plain", byte_size: Buffer.byteLength(note.excerpt || ""), page_count: note.page_count || null, created_at: note.created_at, source: "AI Voice Assistant", context: "Lecture upload", downloadable: false });
  }
  for (const item of Object.values(store.cases || {})) {
    if (item.user_id !== userId) continue;
    for (const doc of item.documents || []) rows.push({ id: doc.id, library_id: `case:${item.id}:${doc.id}`, filename: doc.filename, kind: doc.kind, content_type: doc.content_type, byte_size: doc.byte_size || 0, page_count: null, created_at: doc.updated_at || item.updated_at, source: "Clinical case", context: item.title || "", downloadable: false });
  }
  for (const doc of Object.values(store.generated_documents || {})) {
    if (doc.user_id === userId) rows.push({ ...doc, library_id: `generated:${doc.id}`, source: doc.source || "Generated PDF", downloadable: Boolean(doc.storage_key || doc.content_base64) });
  }
  return rows.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
}

async function persistStoreChanges(store, dirty, context) {
  if (!dirty) return;
  writeStore(store);
  try {
    await flushStore();
  } catch (err) {
    console.error(`${context}: store save failed`, err.message);
  }
}

async function resolvePinnedMessages(store, userId) {
  let dirty = migrateLegacyChatPins(store, userId);
  const pinned = [...pinnedIdSet(store, userId)];
  const merged = new Map();
  for (const id of pinned) {
    const live = findMessageById(store, id);
    if (live) merged.set(id, { ...live, saved: true });
    else if (store.message_pin_snapshots?.[userId]?.[id]) {
      merged.set(id, { ...store.message_pin_snapshots[userId][id], saved: true });
    }
  }
  const missing = pinned.filter((id) => !merged.has(id));
  if (missing.length && communityDbEnabled()) {
    try {
      await ensureCommunityDb();
      const fromDb = await getCommunityMessagesByIds(missing);
      for (const row of fromDb) {
        merged.set(row.id, { ...row, saved: true });
        const saved = setMessagePinned(store, userId, row.id, true, row);
        if (saved.ok) dirty = true;
      }
      const stillMissing = missing.filter((id) => !merged.has(id));
      for (const id of stillMissing) {
        merged.set(id, { ...unavailablePinStub(id), saved: true });
      }
    } catch (err) {
      console.error("saved notes: community lookup failed", err.message);
      for (const id of missing) {
        if (!merged.has(id)) merged.set(id, { ...unavailablePinStub(id), saved: true });
      }
    }
  } else {
    for (const id of missing) {
      merged.set(id, { ...unavailablePinStub(id), saved: true });
    }
  }
  const messages = [...merged.values()].sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || "")),
  );
  return { messages, dirty };
}

function userCanPinMessage(store, user, message) {
  const slug = message?.channel_slug;
  if (!slug) return true;
  const channel = store.channels?.[slug];
  if (!channel || channel.is_archived) return false;
  ensureMember(store, slug, user.user_id, "member");
  return true;
}

function pinAuthorProfile(store, userId) {
  const row = Object.values(store.users || {}).find((user) => user.user_id === userId);
  return { id: userId, full_name: row?.full_name || "Student" };
}

function listDirectThreadPins(store, threadId) {
  const rows = store.direct_thread_pins?.[threadId] || [];
  return rows.map((row) => ({
    message_id: row.message_id,
    pinned_by: pinAuthorProfile(store, row.pinned_by),
    pinned_at: row.pinned_at,
  }));
}

async function storeForRequest() {
  await reloadStoreIfRemote();
  return ensurePlatformChannels(readStore());
}

async function lookupMessageForPin(store, messageId) {
  const id = sanitizeMessageId(messageId);
  if (!id) return null;
  const found = findMessageById(store, id);
  if (found) return found;
  if (!communityDbEnabled()) return null;
  try {
    await ensureCommunityDb();
    return (await getCommunityMessagesByIds([id]))[0] || null;
  } catch (err) {
    console.error("study note lookup failed", err.message);
    return null;
  }
}

async function applyStudyNotePin(req, res, pinned) {
  const user = requireLocalStudent(req, res);
  if (!user) return;
  const messageId = sanitizeMessageId(req.params.messageId);
  if (!messageId) {
    return res.status(400).json({ detail: "Invalid message id." });
  }
  const store = await storeForRequest();
  if (!pinned) {
    setMessagePinned(store, user.user_id, messageId, false);
    const legacy = store.chat_messages?.[messageId];
    if (legacy) legacy.saved = false;
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("study note save failed", err.message);
      return res.status(503).json({ detail: "Could not update that note. Try again." });
    }
    const existing =
      findMessageById(store, messageId) ||
      store.message_pin_snapshots?.[user.user_id]?.[messageId] ||
      unavailablePinStub(messageId);
    return res.json({ ...existing, saved: false });
  }
  const message = await lookupMessageForPin(store, messageId);
  if (!message) {
    return res.status(404).json({
      detail: "Message not found. Reload the room and try again.",
    });
  }
  if (!userCanPinMessage(store, user, message)) {
    return res.status(403).json({ detail: "You cannot save notes from that room." });
  }
  const result = setMessagePinned(store, user.user_id, messageId, true, message);
  if (!result.ok && result.reason === "limit") {
    return res.status(400).json({
      detail: `You can save up to ${MAX_PINS_PER_USER} study notes. Remove one before adding another.`,
    });
  }
  if (!result.ok) {
    return res.status(400).json({ detail: "Could not save that note." });
  }
  migrateLegacyChatPins(store, user.user_id);
  writeStore(store);
  try {
    await flushStore();
  } catch (err) {
    console.error("study note save failed", err.message);
    return res.status(503).json({ detail: "Could not save that note. Try again." });
  }
  const snapshot = store.message_pin_snapshots?.[user.user_id]?.[messageId];
  return res.json({ ...(snapshot || message), saved: true });
}

async function orchestratedVoiceTurn(utterance, user, language, activeFiles, store) {
  const activityKeys = workspaceActivityDayKeys(store, user.user_id);
  const streakDays = streakFromDayKeys(activityKeys);
  return voiceGatewayTextTurn({
    utterance,
    user,
    store,
    language,
    activeFiles,
    chatJson: openaiChatCompletion,
    deps: {
      llmReply,
      buildResearchBrief,
      groundedAnswer,
      readStore,
      ensurePlatformChannels,
      writeStore,
      streakDays,
    },
  });
}

export function attachVoiceOrchestratorWs(httpServer) {
  if (!httpServer || !voiceOrchestratorEnabled()) return;
  attachVoiceAssistantWs(httpServer, {
    sessionCookie: SESSION_COOKIE,
    userFromSession,
    onTextTurn: async (user, { text, language, activeFiles }) => {
      const store = await storeForRequest();
      const result = await orchestratedVoiceTurn(text, user, language, activeFiles, store);
      if (!result?.text) throw new Error("Orchestrator returned no text");
      return result;
    },
  });
  console.log("voice assistant WS: /api/student/assistant/ws");
}

export function mountStudentApiRoutes(app) {
  // ---- identity / workspace ----
  app.get("/api/student/me", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json(publicProfile(user, { includePrivate: true }));
  });

  app.get("/api/student/workspace", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = await storeForRequest();
    const storedUser = store.users?.[user.email] || user;
    recordStudentLogin(storedUser, req.get("x-timezone-offset"));
    const docs = allStudentDocuments(store, storedUser.user_id);
    const activityKeys = workspaceActivityDayKeys(store, storedUser.user_id);
    for (const day of storedUser.login_days || []) activityKeys.push(day);
    if (communityDbEnabled()) {
      try {
        const stamps = await listCommunityActivityTimestamps(storedUser.user_id);
        for (const iso of stamps) activityKeys.push(localDayKey(iso));
      } catch (err) {
        console.error("workspace streak: community activity lookup failed", err.message);
      }
    }
    const { dirty } = await resolvePinnedMessages(store, storedUser.user_id);
    await persistStoreChanges(store, dirty, "workspace");
    return res.json({
      ...publicProfile(storedUser, { includePrivate: true }),
      streak_days: streakFromDayKeys(activityKeys, storedUser.timezone_offset_minutes),
      login_days: storedUser.login_days || [],
      documents: docs.length,
      saved_notes: pinnedIdSet(store, storedUser.user_id).size,
    });
  });

  app.get("/api/student/documents", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = await storeForRequest();
    return res.json({ documents: allStudentDocuments(store, user.user_id) });
  });

  app.get("/api/student/documents/:libraryId/file", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const [source, id] = String(req.params.libraryId).split(":", 2);
    const doc = source === "analyser" ? store.documents?.[id] : source === "library" ? store.file_library?.[id] : source === "generated" ? store.generated_documents?.[id] : null;
    if (!doc || doc.user_id !== user.user_id) return res.status(404).json({ detail: "Document not found" });
    try {
      const data = readAnalyserStored(doc);
      res.setHeader("Content-Type", doc.content_type || "application/octet-stream");
      res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(doc.filename || "document")}"`);
      return res.send(data);
    } catch {
      return res.status(404).json({ detail: "Document file is unavailable" });
    }
  });

  app.get("/api/student/settings", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json(settingsPayload(user));
  });

  app.patch("/api/student/settings", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = readStore();
    const key = user.email;
    const row = store.users[key];
    if (!row) return res.status(404).json({ detail: "User not found" });
    const body = req.body || {};
    if (body.full_name != null) row.full_name = String(body.full_name).trim() || row.full_name;
    if (body.institution != null) row.institution = String(body.institution).trim() || row.institution;
    if (body.course_year != null) row.course_year = String(body.course_year).trim() || row.course_year;
    if (Array.isArray(body.interests)) {
      row.interests = body.interests.map((x) => String(x).trim()).filter(Boolean);
    }
    if (body.privacy && typeof body.privacy === "object") {
      row.privacy = { ...(row.privacy || {}), ...body.privacy };
    }
    if (body.phone_e164 != null) row.phone_e164 = body.phone_e164;
    writeStore(store);
    return res.json(settingsPayload(row));
  });

  app.post("/api/student/settings/avatar", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = readStore();
    const row = store.users[user.email];
    row.has_avatar = true;
    row.avatar_url = null;
    writeStore(store);
    return res.json(settingsPayload(row));
  });

  app.get("/api/student/settings/avatar", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.status(404).json({ detail: "No avatar uploaded yet." });
  });

  app.delete("/api/student/settings/avatar", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = readStore();
    const row = store.users[user.email];
    row.has_avatar = false;
    row.avatar_url = null;
    writeStore(store);
    return res.json(settingsPayload(row));
  });

  // ---- social ----
  app.get("/api/student/directory", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = readStore();
    const q = String(req.query.q || "").trim().toLowerCase();
    const students = Object.values(store.users)
      .filter((u) => u.user_id !== user.user_id)
      .filter((u) => !q || u.full_name.toLowerCase().includes(q) || u.email.includes(q))
      .map((u) => profileForViewer(store, user, u));
    return res.json({ students });
  });

  app.get("/api/student/classmates/:studentId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = readStore();
    const other = Object.values(store.users).find((u) => u.user_id === req.params.studentId);
    if (!other) return res.status(404).json({ detail: "Student not found" });
    return res.json(profileForViewer(store, user, other));
  });

  app.get("/api/student/friends", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const ids = store.friends[user.user_id] || [];
    const friends = ids
      .map((id) => Object.values(store.users).find((u) => u.user_id === id))
      .filter(Boolean)
      .map((u) => profileForViewer(store, user, u));
    return res.json({ friends });
  });

  app.get("/api/student/friends/requests", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const all = Object.values(store.friend_requests || {});
    const incoming = all
      .filter((r) => r.to_user_id === user.user_id && r.status === "pending")
      .map((r) => {
        const from = Object.values(store.users).find((u) => u.user_id === r.from_user_id);
        return {
          id: r.id,
          user_id: r.from_user_id,
          full_name: from?.full_name || "Student",
          institution: from?.institution || "",
          course_year: from?.course_year || "",
          created_at: r.created_at,
        };
      });
    const outgoing = all
      .filter((r) => r.from_user_id === user.user_id && r.status === "pending")
      .map((r) => {
        const to = Object.values(store.users).find((u) => u.user_id === r.to_user_id);
        return {
          id: r.id,
          user_id: r.to_user_id,
          full_name: to?.full_name || "Student",
          institution: to?.institution || "",
          course_year: to?.course_year || "",
          created_at: r.created_at,
        };
      });
    return res.json({ incoming, outgoing });
  });

  app.post("/api/student/friends/requests", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const toId = String(req.body?.user_id || "");
    const store = ensurePlatformChannels(readStore());
    const target = Object.values(store.users).find((u) => u.user_id === toId);
    if (!target) return res.status(404).json({ detail: "Student not found" });
    const id = crypto.randomUUID();
    store.friend_requests[id] = {
      id,
      from_user_id: user.user_id,
      to_user_id: toId,
      status: "pending",
      created_at: new Date().toISOString(),
    };
    writeStore(store);
    return res.status(201).json({ id, status: "pending" });
  });

  app.post("/api/student/friends/requests/:requestId/accept", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const reqRow = store.friend_requests[req.params.requestId];
    if (!reqRow || reqRow.to_user_id !== user.user_id) {
      return res.status(404).json({ detail: "Request not found" });
    }
    reqRow.status = "accepted";
    store.friends[user.user_id] = [...new Set([...(store.friends[user.user_id] || []), reqRow.from_user_id])];
    store.friends[reqRow.from_user_id] = [
      ...new Set([...(store.friends[reqRow.from_user_id] || []), user.user_id]),
    ];
    writeStore(store);
    return res.json({ ok: true });
  });

  app.post("/api/student/friends/requests/:requestId/decline", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const reqRow = store.friend_requests[req.params.requestId];
    if (reqRow) reqRow.status = "declined";
    writeStore(store);
    return res.json({ ok: true });
  });

  app.post("/api/student/friends/requests/:requestId/cancel", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    delete store.friend_requests[req.params.requestId];
    writeStore(store);
    return res.json({ ok: true });
  });

  app.delete("/api/student/friends/:userId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    store.friends[user.user_id] = (store.friends[user.user_id] || []).filter((id) => id !== req.params.userId);
    store.friends[req.params.userId] = (store.friends[req.params.userId] || []).filter(
      (id) => id !== user.user_id,
    );
    writeStore(store);
    return res.json({ ok: true });
  });

  app.get("/api/student/blocks", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const blocked = (store.blocks[user.user_id] || []).map((entry) => ({
      user_id: entry.user_id,
      full_name: entry.full_name,
      institution: entry.institution,
      course_year: entry.course_year,
      has_avatar: false,
      scope: entry.scope || "global",
      blocked_at: entry.blocked_at,
    }));
    return res.json({ blocked });
  });

  app.post("/api/student/blocks", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const other = Object.values(store.users).find((u) => u.user_id === req.body?.user_id);
    if (!other) return res.status(404).json({ detail: "Student not found" });
    const list = store.blocks[user.user_id] || [];
    if (!list.some((b) => b.user_id === other.user_id)) {
      list.push({
        user_id: other.user_id,
        full_name: other.full_name,
        institution: other.institution,
        course_year: other.course_year,
        scope: "global",
        blocked_at: new Date().toISOString(),
      });
      store.blocks[user.user_id] = list;
      writeStore(store);
    }
    return res.json({ ok: true });
  });

  app.delete("/api/student/blocks/:userId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    store.blocks[user.user_id] = (store.blocks[user.user_id] || []).filter((b) => b.user_id !== req.params.userId);
    writeStore(store);
    return res.json({ ok: true });
  });

  // ---- community ----
  app.get("/api/student/community", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    return res.json(communityDirectory(store, user));
  });

  app.get("/api/student/community/join-requests", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ incoming: [], outgoing: [] });
  });

  app.get("/api/student/community/notifications", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ notifications: [] });
  });

  app.post("/api/student/community/groups", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const name = String(req.body?.name || "").trim() || "Study group";
    const slug = slugify(name);
    const channel = {
      id: crypto.randomUUID(),
      slug,
      name,
      kind: "private_group",
      specialty_tag: req.body?.specialty_tag || null,
      subtitle: req.body?.institution_label || user.institution,
      join_policy: req.body?.join_policy || "invite",
      invite_code: crypto.randomBytes(6).toString("hex"),
    };
    store.channels[slug] = channel;
    store.channel_messages[slug] = [];
    ensureMember(store, slug, user.user_id, "owner");
    writeStore(store);
    return res.status(201).json(channelPayload(channel, true, "owner"));
  });

  app.post("/api/student/community/specialties", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ detail: "Name required" });
    const slug = slugify(name);
    const channel = {
      id: crypto.randomUUID(),
      slug,
      name,
      kind: "specialty",
      specialty_tag: name,
      subtitle: `${name} specialty room`,
      join_policy: "open",
    };
    store.channels[slug] = channel;
    store.channel_messages[slug] = [];
    ensureMember(store, slug, user.user_id, "owner");
    writeStore(store);
    return res.status(201).json(channelPayload(channel, true, "owner"));
  });

  app.delete("/api/student/community/specialties/:slug", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const channel = store.channels[req.params.slug];
    if (channel) {
      channel.is_archived = true;
      writeStore(store);
    }
    return res.json({ deleted: true, archived: true, slug: req.params.slug });
  });

  app.post("/api/student/community/channels/:slug/join", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const channel = store.channels[req.params.slug];
    if (!channel || channel.is_archived) return res.status(404).json({ detail: "Channel not found" });
    ensureMember(store, channel.slug, user.user_id, "member");
    writeStore(store);
    return res.json(channelPayload(channel, true, "member"));
  });

  app.get("/api/student/community/channels/:slug/messages", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = await storeForRequest();
    const channel = store.channels[req.params.slug];
    if (!channel || channel.is_archived) return res.status(404).json({ detail: "Channel not found" });
    ensureMember(store, channel.slug, user.user_id, "member");
    writeStore(store);
    let messages = (store.channel_messages[channel.slug] || []).slice(-100);
    if (communityDbEnabled()) {
      try {
        await ensureCommunityDb();
        messages = await listCommunityMessages(channel.slug);
      } catch (err) {
        console.error("community message load failed", err.message);
        return res.status(503).json({ detail: "Community chat database is unavailable." });
      }
    }
    return res.json({
      channel: channelPayload(channel, true, store.channel_members[`${channel.slug}:${user.user_id}`]?.role || "member"),
      messages: withSavedFlags(store, user.user_id, messages),
    });
  });

  app.post("/api/student/community/messages/:messageId/pin", async (req, res) => applyStudyNotePin(req, res, true));
  app.delete("/api/student/community/messages/:messageId/pin", async (req, res) => applyStudyNotePin(req, res, false));

  app.post("/api/student/community/channels/:slug/messages", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const channel = store.channels[req.params.slug];
    if (!channel || channel.is_archived) return res.status(404).json({ detail: "Channel not found" });
    ensureMember(store, channel.slug, user.user_id, "member");
    let draft;
    try {
      draft = await readMessageDraft(req);
    } catch (error) {
      return res.status(error.status || 400).json({ detail: error.message || "Could not read that attachment." });
    }
    const hasFiles = Array.isArray(draft.files) && draft.files.length > 0;
    if (!draft.body && !hasFiles) {
      return res.status(400).json({ detail: "Write a message or attach a file." });
    }
    const message = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      body: draft.body || (hasFiles ? "(attachment)" : ""),
      attachment: null,
      attachments: [],
      author: publicProfile(user),
      topic: channel.specialty_tag || null,
      saved: false,
      channel_id: channel.id,
      channel_slug: channel.slug,
      reply_to: null,
      forwarded: false,
    };
    const uploaded = draft.files.map((file) => saveLibraryUpload(store, user, file, "Community chat", channel.name)).filter(Boolean);
    message.attachments = uploaded.map(attachmentPayload);
    if (communityDbEnabled()) {
      try {
        await ensureCommunityDb();
        const saved = await insertCommunityMessage(message, draft.clientMessageId);
        notifyRoomChanged(channel.slug);
        return res.status(201).json(saved);
      } catch (err) {
        console.error("community message save failed", err.message);
        return res.status(503).json({ detail: "Community chat could not be saved." });
      }
    }
    store.channel_messages[channel.slug] = [...(store.channel_messages[channel.slug] || []), message];
    writeStore(store);
    notifyRoomChanged(channel.slug);
    return res.status(201).json(message);
  });

  // Room invalidation stream (EventSource). Must be text/event-stream — not JSON 404.
  app.get("/api/student/community/channels/:slug/events", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const channel = store.channels[req.params.slug];
    if (!channel || channel.is_archived) {
      return res.status(404).json({ detail: "Channel not found" });
    }
    ensureMember(store, channel.slug, user.user_id, "member");
    return attachRoomEventStream(req, res, { slug: channel.slug, userId: user.user_id });
  });

  app.get("/api/student/community/channels/:slug/forward-targets", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ students: [], rooms: [] });
  });

  app.post("/api/student/community/channels/:slug/messages/:messageId/forward", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ forwarded: 0 });
  });

  app.delete("/api/student/community/channels/:slug/messages/:messageId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const list = store.channel_messages[req.params.slug] || [];
    store.channel_messages[req.params.slug] = list.filter((m) => m.id !== req.params.messageId);
    writeStore(store);
    return res.json({ ok: true });
  });

  app.get("/api/student/community/moderation/me", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ reports: [], violations: [], restrictions: [], active_points: 0 });
  });

  app.get("/api/student/community/moderation/preferences", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ tier_floor: "mild" });
  });

  // ---- direct messages ----
  function threadPayload(store, viewer, thread, other) {
    return {
      id: thread.id,
      updated_at: thread.updated_at,
      classmate: other
        ? profileForViewer(store, viewer, other)
        : {
            id: "unknown",
            full_name: "Student",
            institution: "",
            course_year: "",
            interests: [],
            is_faculty: false,
          },
      preview: thread.preview || "",
      last_message_at: thread.updated_at,
      unread_count: 0,
      last_seen_at: null,
      presence_expires_at: null,
      delivery_cursor: null,
      has_avatar: false,
    };
  }

  async function saveDirectMessage(req, res, threadId) {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const thread = store.direct_threads[threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    const otherId = thread.member_ids.find((id) => id !== user.user_id);
    if (otherId && directMessagesBlocked(store, user.user_id, otherId)) {
      return res.status(403).json({ detail: "Messages are unavailable because one of you has blocked the other." });
    }
    const other = Object.values(store.users).find((entry) => entry.user_id === otherId);
    if (other?.privacy?.allow_direct_messages === false) {
      return res.status(403).json({ detail: "This student has disabled direct messages." });
    }
    let draft;
    try {
      draft = await readMessageDraft(req);
    } catch (error) {
      return res.status(error.status || 400).json({ detail: error.message || "Could not read that attachment." });
    }
    const hasFiles = Array.isArray(draft.files) && draft.files.length > 0;
    if (!draft.body && !hasFiles) {
      return res.status(400).json({ detail: "Write a message or attach a file." });
    }
    if (draft.clientMessageId) {
      const existing = (store.direct_messages[thread.id] || []).find(
        (row) => row.client_message_id === draft.clientMessageId && row.author?.id === user.user_id,
      );
      if (existing) return res.status(201).json(publicDirectMessage(existing));
    }
    const uploaded = draft.files.map((file) => saveLibraryUpload(store, user, file, "Personal chat", thread.preview || "Conversation")).filter(Boolean);
    const attachments = uploaded.map(attachmentPayload);
    const message = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      body: draft.body || (hasFiles ? attachments[0]?.filename || "(attachment)" : ""),
      attachment: attachments[0] || null,
      attachments,
      author: publicProfile(user),
      topic: null,
      saved: false,
      channel_id: null,
      channel_slug: null,
      delivered_at: new Date().toISOString(),
      read_at: null,
      reply_to: null,
      forwarded: false,
      client_message_id: draft.clientMessageId || null,
    };
    store.direct_messages[thread.id] = [...(store.direct_messages[thread.id] || []), message];
    thread.updated_at = message.created_at;
    thread.preview = (draft.body || attachments[0]?.filename || "").slice(0, 120);
    // A new message restores the chat for anyone who previously deleted it.
    if (Array.isArray(thread.hidden_for) && thread.hidden_for.length) {
      thread.hidden_for = [];
    }
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("direct message save failed", err.message);
      return res.status(503).json({ detail: "Personal chat could not be saved." });
    }
    notifyDirectChanged(thread.member_ids, thread.id);
    return res.status(201).json(publicDirectMessage(message));
  }

  app.get("/api/student/messages", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const threads = Object.values(store.direct_threads)
      .filter((t) => t.member_ids.includes(user.user_id))
      .filter((t) => !(Array.isArray(t.hidden_for) && t.hidden_for.includes(user.user_id)))
      .map((t) => {
        const otherId = t.member_ids.find((id) => id !== user.user_id);
        const other = Object.values(store.users).find((u) => u.user_id === otherId);
        return threadPayload(store, user, t, other);
      })
      .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    return res.json({ threads });
  });

  app.post("/api/student/messages/realtime/ticket", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ ticket: issueRealtimeTicket(user.user_id) });
  });

  app.post("/api/student/messages", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const classmateId = String(req.body?.with || req.body?.user_id || "").trim();
    if (!classmateId || classmateId === user.user_id) {
      return res.status(400).json({ detail: "Choose a classmate to message." });
    }
    const other = Object.values(store.users).find((u) => u.user_id === classmateId);
    if (!other) return res.status(404).json({ detail: "Student not found" });
    if (directMessagesBlocked(store, user.user_id, classmateId)) {
      return res.status(403).json({ detail: "Messages are unavailable because one of you has blocked the other." });
    }
    if (other.privacy?.allow_direct_messages === false) {
      return res.status(403).json({ detail: "This student has disabled direct messages." });
    }
    let thread = Object.values(store.direct_threads).find(
      (t) => t.member_ids.includes(user.user_id) && t.member_ids.includes(classmateId),
    );
    if (!thread) {
      thread = {
        id: crypto.randomUUID(),
        member_ids: [user.user_id, classmateId],
        updated_at: new Date().toISOString(),
        preview: "",
        hidden_for: [],
      };
      store.direct_threads[thread.id] = thread;
      store.direct_messages[thread.id] = [];
      writeStore(store);
      try {
        await flushStore();
      } catch (err) {
        console.error("direct thread save failed", err.message);
        return res.status(503).json({ detail: "Personal chat could not be opened." });
      }
    } else if (Array.isArray(thread.hidden_for) && thread.hidden_for.includes(user.user_id)) {
      // Re-opening a deleted chat restores it for this student only.
      thread.hidden_for = thread.hidden_for.filter((id) => id !== user.user_id);
      writeStore(store);
      try {
        await flushStore();
      } catch (err) {
        console.error("direct thread restore failed", err.message);
        return res.status(503).json({ detail: "Personal chat could not be opened." });
      }
    }
    return res.status(201).json(threadPayload(store, user, thread, other));
  });

  app.delete("/api/student/messages/:threadId", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    if (req.params.threadId === "realtime" || req.params.threadId === "ws") {
      return res.status(404).json({ detail: "Not found" });
    }
    const store = ensurePlatformChannels(readStore());
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    const hidden = new Set(Array.isArray(thread.hidden_for) ? thread.hidden_for : []);
    hidden.add(user.user_id);
    thread.hidden_for = [...hidden];
    // If both participants deleted the chat, drop the conversation entirely.
    const allHidden = thread.member_ids.every((id) => hidden.has(id));
    if (allHidden) {
      delete store.direct_threads[thread.id];
      delete store.direct_messages[thread.id];
      delete store.direct_thread_pins[thread.id];
    }
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("direct thread delete failed", err.message);
      return res.status(503).json({ detail: "Personal chat could not be deleted." });
    }
    notifyDirectChanged(thread.member_ids, thread.id);
    return res.json({ ok: true, deleted: true, thread_id: thread.id });
  });

  app.get("/api/student/messages/:threadId", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    if (req.params.threadId === "realtime" || req.params.threadId === "ws") {
      return res.status(404).json({ detail: "Not found" });
    }
    const store = await storeForRequest();
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    if (Array.isArray(thread.hidden_for) && thread.hidden_for.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    return res.json({
      messages: withSavedFlags(
        store,
        user.user_id,
        (store.direct_messages[thread.id] || []).map(publicDirectMessage),
      ),
      pins: listDirectThreadPins(store, thread.id),
    });
  });

  app.get("/api/student/messages/:threadId/attachments/:messageId/:attachmentId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    const message = (store.direct_messages[thread.id] || []).find((item) => item.id === req.params.messageId);
    const attachment = message?.attachments?.find((item) => item.id === req.params.attachmentId)
      || (message?.attachment?.id === req.params.attachmentId ? message.attachment : null);
    if (!attachment) return res.status(404).json({ detail: "Attachment not found" });
    let bytes = null;
    if (attachment.content_base64) {
      bytes = Buffer.from(String(attachment.content_base64), "base64");
    } else {
      const library = store.file_library?.[attachment.id];
      if (library) {
        try {
          bytes = readAnalyserStored(library);
        } catch {
          bytes = null;
        }
      }
    }
    if (!bytes?.length) return res.status(404).json({ detail: "Attachment not found" });
    const inline = String(attachment.content_type || "").startsWith("image/")
      || String(attachment.content_type || "").startsWith("video/")
      || String(attachment.content_type || "").startsWith("audio/");
    const filename = String(attachment.filename || "attachment").replace(/["\r\n]/g, "");
    res.setHeader("Content-Type", attachment.content_type || "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${filename}"`);
    return res.send(bytes);
  });

  // UI posts FormData to /messages/:threadId (not /messages/:threadId/messages).
  app.post("/api/student/messages/:threadId", async (req, res) => {
    if (req.params.threadId === "realtime" || req.params.threadId === "ws") {
      return res.status(404).json({ detail: "Not found" });
    }
    return saveDirectMessage(req, res, req.params.threadId);
  });

  app.post("/api/student/messages/:threadId/messages", async (req, res) => {
    return saveDirectMessage(req, res, req.params.threadId);
  });

  app.post("/api/student/messages/:threadId/receipts", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ ok: true });
  });

  app.put("/api/student/messages/:threadId/pins/:messageId", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = await storeForRequest();
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    const messageId = sanitizeMessageId(req.params.messageId);
    const inThread = (store.direct_messages[thread.id] || []).some((row) => row.id === messageId);
    if (!inThread) return res.status(404).json({ detail: "Message not found in this chat." });
    if (!store.direct_thread_pins[thread.id]) store.direct_thread_pins[thread.id] = [];
    const pins = store.direct_thread_pins[thread.id];
    if (!pins.some((row) => row.message_id === messageId)) {
      pins.push({
        message_id: messageId,
        pinned_by: user.user_id,
        pinned_at: new Date().toISOString(),
      });
    }
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("direct thread pin failed", err.message);
      return res.status(503).json({ detail: "Could not pin that message." });
    }
    return res.json({ ok: true, pins: listDirectThreadPins(store, thread.id) });
  });

  app.delete("/api/student/messages/:threadId/pins/:messageId", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = await storeForRequest();
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    const messageId = sanitizeMessageId(req.params.messageId);
    if (store.direct_thread_pins[thread.id]) {
      store.direct_thread_pins[thread.id] = store.direct_thread_pins[thread.id].filter(
        (row) => row.message_id !== messageId,
      );
    }
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("direct thread unpin failed", err.message);
      return res.status(503).json({ detail: "Could not unpin that message." });
    }
    return res.json({ ok: true, pins: listDirectThreadPins(store, thread.id) });
  });

  app.delete("/api/student/messages/:threadId/messages/:messageId", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    store.direct_messages[thread.id] = (store.direct_messages[thread.id] || []).filter(
      (row) => row.id !== req.params.messageId,
    );
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("direct message delete failed", err.message);
      return res.status(503).json({ detail: "Personal chat could not be updated." });
    }
    return res.json({ ok: true });
  });

  app.post("/api/student/messages/:threadId/forward", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ forwarded: 0 });
  });

  app.post("/api/student/messages/:threadId/video", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    const otherId = thread.member_ids.find((id) => id !== user.user_id);
    if (otherId && directMessagesBlocked(store, user.user_id, otherId)) {
      return res.status(403).json({ detail: "Calls are unavailable because one of you has blocked the other." });
    }
    if (!livekitConfigured()) {
      return res.status(503).json({
        detail: "Video calls are not configured on this deploy. Set LIVEKIT_API_KEY, LIVEKIT_API_SECRET, and LIVEKIT_PUBLIC_URL.",
      });
    }
    const roomName = `student-dm-${String(thread.id).replace(/-/g, "")}`;
    try {
      const token = createLivekitJoinToken({
        roomName,
        identity: user.user_id,
        name: user.full_name || "Student",
      });
      const notice = "Started a video call. Tap Video to join.";
      const messages = store.direct_messages[thread.id] || [];
      const latest = messages[messages.length - 1];
      if (!latest || String(latest.body || "").trim() !== notice) {
        const row = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          body: notice,
          attachment: null,
          attachments: [],
          author: publicProfile(user),
          saved: false,
          reply_to: null,
          forwarded: false,
        };
        store.direct_messages[thread.id] = [...messages, row];
        writeStore(store);
        notifyDirectChanged(thread.member_ids, thread.id);
      }
      return res.json({
        token,
        livekit_url: browserLivekitUrl(),
        room_name: roomName,
      });
    } catch (err) {
      console.error("direct video token failed", err.message);
      return res.status(503).json({ detail: err.message || "Video call could not be started." });
    }
  });

  // ---- clinic chat / analyser ----
  app.get("/api/student/chat", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const messages = Object.values(store.chat_messages)
      .filter((m) => m.author_id === user.user_id)
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    return res.json({ messages });
  });

  app.get("/api/student/chat/saved", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = await storeForRequest();
    const { messages, dirty: resolvedDirty } = await resolvePinnedMessages(store, user.user_id);
    let dirty = resolvedDirty;
    if (req.query?.prune === "1" && pruneUnavailablePins(store, user.user_id)) dirty = true;
    await persistStoreChanges(store, dirty, "saved notes");
    return res.json({ messages });
  });

  app.post("/api/student/chat", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const body = String(req.body?.body || req.body?.text || "").trim();
    const message = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      body: body || null,
      attachment: null,
      attachments: [],
      author: publicProfile(user),
      author_id: user.user_id,
      topic: req.body?.topic || null,
      saved: false,
      channel_id: null,
      channel_slug: null,
    };
    store.chat_messages[message.id] = message;
    writeStore(store);
    return res.status(201).json(message);
  });

  app.post("/api/student/chat/:messageId/pin", async (req, res) => applyStudyNotePin(req, res, true));
  app.delete("/api/student/chat/:messageId/pin", async (req, res) => applyStudyNotePin(req, res, false));

  app.get("/api/student/analyser/documents", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const documents = Object.values(store.documents)
      .filter((d) => d.user_id === user.user_id)
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
      .map(serializeDocument);
    return res.json({ documents });
  });

  app.post("/api/student/analyser/documents", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    try {
      const type = String(req.headers["content-type"] || "");
      let data = null;
      let filename = "document";
      let contentType = "application/octet-stream";
      if (type.includes("multipart/form-data")) {
        const upload = await readMultipartUpload(req);
        if (!upload.file?.data?.length) {
          return res.status(400).json({ detail: "Choose a file to upload." });
        }
        data = upload.file.data;
        filename = upload.file.filename || filename;
        contentType = upload.file.contentType || contentType;
      } else if (req.body?.content_base64) {
        data = Buffer.from(String(req.body.content_base64), "base64");
        filename = String(req.body.filename || filename);
        contentType = String(req.body.content_type || contentType);
      } else {
        return res.status(400).json({ detail: "Choose a file to upload." });
      }
      const validated = validateAnalyserUpload(data, filename, contentType);
      const { text, pageCount } = await excerptFromUpload(validated.kind, data);
      const stored = storeAnalyserFile(data, user.user_id, validated.safeName);
      const store = ensurePlatformChannels(readStore());
      const doc = {
        id: crypto.randomUUID(),
        user_id: user.user_id,
        filename: validated.safeName,
        kind: validated.kind,
        content_type: validated.mediaType,
        byte_size: data.length,
        page_count: pageCount,
        created_at: new Date().toISOString(),
        storage_backend: stored.storageBackend,
        storage_key: stored.storageKey,
        content_base64: stored.contentBase64,
        extracted_text: text,
      };
      store.documents[doc.id] = doc;
      store.analyser_messages[doc.id] = [];
      writeStore(store);
      try {
        await flushStore();
      } catch (err) {
        console.error("analyser upload save failed", err.message);
        return res.status(503).json({ detail: "Document could not be saved." });
      }
      return res.status(201).json(serializeDocument(doc));
    } catch (err) {
      console.error("analyser upload failed", err.message);
      return res.status(err.statusCode || 500).json({ detail: err.message || "Upload failed." });
    }
  });

  app.post("/api/student/analyser/url", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const rawUrl = String(req.body?.url || "").trim();
    if (!rawUrl) return res.status(400).json({ detail: "Paste a website URL." });
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ detail: "That URL is invalid." });
    }
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return res.status(400).json({ detail: "Only http(s) URLs are supported." });
    }
    try {
      const response = await fetch(parsed.href, {
        redirect: "follow",
        headers: { "user-agent": "DKAI-Student-Analyser/1.0" },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) {
        return res.status(400).json({ detail: `Could not fetch that URL (${response.status}).` });
      }
      const html = await response.text();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 20000);
      const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || parsed.hostname)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      const noteName = `${title || "website"}.txt`.replace(/[^\w.\- ]+/g, "_");
      const data = Buffer.from(text || `Source: ${parsed.href}`, "utf8");
      const validated = validateAnalyserUpload(data, noteName, "text/plain");
      const stored = storeAnalyserFile(data, user.user_id, validated.safeName);
      const store = ensurePlatformChannels(readStore());
      const doc = {
        id: crypto.randomUUID(),
        user_id: user.user_id,
        filename: validated.safeName,
        kind: "note",
        content_type: "text/plain",
        byte_size: data.length,
        page_count: 1,
        created_at: new Date().toISOString(),
        storage_backend: stored.storageBackend,
        storage_key: stored.storageKey,
        content_base64: stored.contentBase64,
        extracted_text: text,
        source_url: parsed.href,
      };
      store.documents[doc.id] = doc;
      store.analyser_messages[doc.id] = [];
      writeStore(store);
      await flushStore();
      return res.status(201).json(serializeDocument(doc));
    } catch (err) {
      console.error("analyser url failed", err.message);
      return res.status(400).json({ detail: "Could not fetch that website." });
    }
  });

  app.get("/api/student/analyser/documents/:documentId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const doc = store.documents[req.params.documentId];
    if (!doc || doc.user_id !== user.user_id) return res.status(404).json({ detail: "Document not found" });
    const messages = (store.analyser_messages[doc.id] || []).map(serializeMessage);
    return res.json({ document: serializeDocument(doc), messages });
  });

  app.get("/api/student/analyser/documents/:documentId/file", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const doc = store.documents[req.params.documentId];
    if (!doc || doc.user_id !== user.user_id) return res.status(404).json({ detail: "Document not found" });
    try {
      const data = readAnalyserStored(doc);
      res.setHeader("Content-Type", doc.content_type || "application/octet-stream");
      res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(doc.filename || "document")}"`);
      res.setHeader("Cache-Control", "private, max-age=60");
      return res.send(data);
    } catch (err) {
      return res.status(err.statusCode || 404).json({ detail: "Document not found" });
    }
  });

  app.delete("/api/student/analyser/documents/:documentId", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const doc = store.documents[req.params.documentId];
    if (!doc || doc.user_id !== user.user_id) return res.status(404).json({ detail: "Document not found" });
    deleteAnalyserStored(doc);
    delete store.documents[doc.id];
    delete store.analyser_messages[doc.id];
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("analyser delete failed", err.message);
      return res.status(503).json({ detail: "Document could not be deleted." });
    }
    return res.json({ deleted: true });
  });

  app.post("/api/student/analyser/documents/:documentId/questions", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const doc = store.documents[req.params.documentId];
    if (!doc || doc.user_id !== user.user_id) return res.status(404).json({ detail: "Document not found" });
    const question = String(req.body?.question || "").trim();
    if (!question) return res.status(400).json({ detail: "Enter a question." });
    if (question.length > 2000) return res.status(400).json({ detail: "That question is too long." });
    // Legacy stub uploads were saved as 0-byte placeholders with no extractable text.
    if (!Number(doc.byte_size) || (!(doc.extracted_text || "").trim() && doc.kind !== "image")) {
      return res.status(409).json({
        detail:
          "This source was uploaded before document analysis was enabled (0 B). Delete it, re-upload the file, then ask again.",
      });
    }
    try {
      let imageBytes = null;
      if (doc.kind === "image") {
        imageBytes = readAnalyserStored(doc);
      }
      const answer = await groundedAnswer({
        kind: doc.kind,
        question,
        extractedText: doc.extracted_text,
        imageBytes,
        mediaType: doc.content_type,
      });
      const now = new Date().toISOString();
      const userMessage = {
        id: crypto.randomUUID(),
        role: "user",
        body: question,
        created_at: now,
      };
      const assistantMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        body: answer,
        created_at: new Date().toISOString(),
      };
      store.analyser_messages[doc.id] = [...(store.analyser_messages[doc.id] || []), userMessage, assistantMessage];
      writeStore(store);
      try {
        await flushStore();
      } catch (err) {
        console.error("analyser answer save failed", err.message);
      }
      return res.json({ messages: store.analyser_messages[doc.id].map(serializeMessage) });
    } catch (err) {
      console.error("analyser question failed", err.message);
      return res.status(err.statusCode || 502).json({
        detail: err.message || "The document assistant is unavailable.",
      });
    }
  });

  // ---- search / cases / research / study ----
  app.post("/api/student/search", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    try {
      const payload = await runMedicalSearch(req.body?.query);
      return res.json(payload);
    } catch (err) {
      console.error("medical search failed", err.message);
      return res.status(503).json({ detail: "Medical search is unavailable right now." });
    }
  });

  app.get("/api/student/cases", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const cases = Object.values(store.cases)
      .filter((c) => c.user_id === user.user_id)
      .map((c) => ({
        id: c.id,
        specialty: c.specialty,
        difficulty: c.difficulty,
        status: c.status,
        title: c.title,
        chief_complaint: c.chief_complaint,
        updated_at: c.updated_at,
      }));
    return res.json({ cases });
  });

  app.post("/api/student/cases", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const specialty = String(req.body?.specialty || "Cardiology");
    const difficulty = String(req.body?.difficulty || "Pre-Clinical");
    const now = new Date().toISOString();
    const item = {
      id: crypto.randomUUID(),
      user_id: user.user_id,
      specialty,
      difficulty,
      status: "active",
      title: `${specialty} case`,
      chief_complaint: "Chest discomfort for 2 hours",
      opening: "A medical student case for practice. Gather history, then plan a focused workup.",
      vitals: { HR: "88", BP: "128/78", Temp: "37.0", SpO2: "98%" },
      turns: [],
      submission: null,
      debrief: null,
      documents: [],
      created_at: now,
      updated_at: now,
    };
    store.cases[item.id] = item;
    writeStore(store);
    return res.status(201).json(item);
  });

  app.get("/api/student/cases/:caseId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const item = store.cases[req.params.caseId];
    if (!item || item.user_id !== user.user_id) return res.status(404).json({ detail: "Case not found" });
    return res.json(item);
  });

  app.post("/api/student/cases/:caseId/history", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const item = store.cases[req.params.caseId];
    if (!item || item.user_id !== user.user_id) return res.status(404).json({ detail: "Case not found" });
    const turn = {
      id: crypto.randomUUID(),
      kind: "history",
      prompt: String(req.body?.prompt || ""),
      response: "Patient reports gradual onset. No prior similar episodes. Practice case — full AI history needs platform LLM keys.",
      created_at: new Date().toISOString(),
    };
    item.turns.push(turn);
    item.updated_at = turn.created_at;
    writeStore(store);
    return res.json({ turn });
  });

  app.post("/api/student/cases/:caseId/workup", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const item = store.cases[req.params.caseId];
    if (!item || item.user_id !== user.user_id) return res.status(404).json({ detail: "Case not found" });
    const turn = {
      id: crypto.randomUUID(),
      kind: "workup",
      prompt: String(req.body?.prompt || ""),
      response: "Workup note recorded. Add ECG, troponin, and CXR to your differential checklist for practice.",
      created_at: new Date().toISOString(),
    };
    item.turns.push(turn);
    item.updated_at = turn.created_at;
    writeStore(store);
    return res.json({ turn });
  });

  app.post("/api/student/cases/:caseId/submit", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const item = store.cases[req.params.caseId];
    if (!item || item.user_id !== user.user_id) return res.status(404).json({ detail: "Case not found" });
    item.status = "submitted";
    item.submission = {
      primary_diagnosis: String(req.body?.primary_diagnosis || ""),
      differentials: req.body?.differentials || [],
      management_plan: String(req.body?.management_plan || ""),
    };
    item.debrief = {
      correct: "Practice debrief — compare your diagnosis with guidelines when platform AI is connected.",
      missed_red_flags: [],
      learning_points: ["Prioritize ABCs", "Document differentials", "Reassess after initial labs"],
      diagnosis: item.submission.primary_diagnosis || "Undifferentiated",
      disclaimer: "Educational simulation only — not clinical advice.",
    };
    item.updated_at = new Date().toISOString();
    writeStore(store);
    return res.json(item);
  });

  app.post("/api/student/research", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const mode = String(req.body?.mode || "synthesis");
    if (mode !== "synthesis" && mode !== "protocol") {
      return res.status(400).json({ detail: "Choose a valid research mode." });
    }
    try {
      const built = await buildResearchBrief(req.body?.query, mode);
      if (!built.brief) {
        return res.json({
          accepted: built.accepted,
          notice: built.notice,
          query: built.query,
          mode: built.mode,
          brief: null,
        });
      }
      const store = ensurePlatformChannels(readStore());
      const brief = {
        id: crypto.randomUUID(),
        mode: built.mode,
        query: built.query,
        title: built.brief.title,
        sources: built.brief.sources,
        body: built.brief.body,
        disclaimer: built.brief.disclaimer,
        created_at: new Date().toISOString(),
        user_id: user.user_id,
      };
      store.research_briefs[brief.id] = brief;
      writeStore(store);
      return res.json({
        accepted: true,
        notice: built.notice,
        query: built.query,
        mode: built.mode,
        brief,
      });
    } catch (err) {
      console.error("research brief failed", err.message);
      return res.status(503).json({ detail: "Medical literature search is unavailable right now." });
    }
  });

  app.get("/api/student/research/briefs", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const briefs = Object.values(store.research_briefs)
      .filter((b) => b.user_id === user.user_id)
      .map((b) => ({
        id: b.id,
        mode: b.mode,
        title: b.title,
        query: b.query,
        created_at: b.created_at,
      }));
    return res.json({ briefs });
  });

  app.get("/api/student/research/briefs/:briefId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const brief = store.research_briefs[req.params.briefId];
    if (!brief || brief.user_id !== user.user_id) return res.status(404).json({ detail: "Not found" });
    return res.json(brief);
  });

  app.delete("/api/student/research/briefs/:briefId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    delete store.research_briefs[req.params.briefId];
    writeStore(store);
    return res.json({ ok: true });
  });

  app.get("/api/student/study/decks", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const decks = Object.values(store.study_decks)
      .filter((d) => d.user_id === user.user_id)
      .map((d) => ({
        id: d.id,
        kind: d.kind,
        title: d.title,
        source: d.source,
        exam: d.exam,
        latest_score: d.latest_score,
        updated_at: d.updated_at,
      }));
    return res.json({ decks });
  });

  app.post("/api/student/study/decks", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    try {
      const store = ensurePlatformChannels(readStore());
      const kind = String(req.body?.kind || "").trim();
      if (kind !== "flashcards" && kind !== "quiz") {
        return res.status(400).json({ detail: "Choose flashcards or a quiz." });
      }
      const topic = String(req.body?.topic || "").replace(/\s+/g, " ").trim();
      const documentId = String(req.body?.document_id || "").trim();
      const exam = String(req.body?.exam || "").trim() || null;
      if (Boolean(topic) === Boolean(documentId)) {
        return res.status(400).json({ detail: "Choose a topic or one of your documents." });
      }
      if (kind === "quiz" && !exam) {
        return res.status(400).json({ detail: "Choose a valid exam style." });
      }
      if (kind === "flashcards" && exam) {
        return res.status(400).json({ detail: "Flashcards do not use an exam style." });
      }

      let material = topic;
      let source = "topic";
      let ownedDocumentId = null;
      if (documentId) {
        const doc = store.documents?.[documentId];
        if (!doc || doc.user_id !== user.user_id) {
          return res.status(404).json({ detail: "Document not found." });
        }
        material = String(doc.extracted_text || "").trim();
        if (!material) {
          return res.status(400).json({ detail: "This document has no text to study." });
        }
        source = "document";
        ownedDocumentId = doc.id;
        material = material.slice(0, STUDY_EXCERPT_CHARS);
      }

      let title = topic || "Study deck";
      let cards = null;
      let notice = null;

      if (openaiConfigured()) {
        const generated = await generateStudyContent({ kind, material, exam: kind === "quiz" ? exam : null });
        if (!generated?.cards?.length) {
          return res.status(502).json({ detail: "The study assistant returned an unusable response." });
        }
        title = generated.title || title;
        cards = generated.cards;
      } else {
        notice = "Educational deck scaffold. Full AI generation needs OPENAI_API_KEY on the student portal.";
        if (kind === "quiz") {
          cards = Array.from({ length: QUIZ_COUNT }, (_, index) => ({
            stem: `${index + 1}. Which statement best describes ${topic || "this topic"}?`,
            options: ["Option A", "Option B", "Option C", "Option D"],
            correct_index: 0,
            rationale: "Connect platform AI keys to generate real vignette questions.",
          }));
        } else {
          cards = Array.from({ length: FLASHCARD_COUNT }, (_, index) => ({
            front: `${index + 1}. Key point about ${topic || "this topic"}`,
            back: "Write the core definition from your notes.",
            explanation: "Scaffold only — set OPENAI_API_KEY to generate a full deck.",
          }));
        }
      }

      const now = new Date().toISOString();
      const deck = {
        id: crypto.randomUUID(),
        user_id: user.user_id,
        kind,
        source,
        topic: source === "topic" ? topic : null,
        document_id: ownedDocumentId,
        exam: kind === "quiz" ? exam : null,
        title: String(title).slice(0, 200),
        cards,
        latest_score: null,
        missed: [],
        disclaimer: STUDY_SUPPORT_DISCLAIMER,
        created_at: now,
        updated_at: now,
      };
      store.study_decks[deck.id] = deck;
      writeStore(store);
      console.log(
        `study deck created user=${user.user_id} kind=${kind} cards=${cards.length} ai=${openaiConfigured()}`,
      );
      return res.json({ accepted: true, notice, deck: serializeStudyDeck(deck) });
    } catch (err) {
      console.error("study deck create failed", err.message);
      return res.status(502).json({ detail: err.message || "The study assistant is unavailable." });
    }
  });

  app.get("/api/student/study/decks/:deckId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const deck = store.study_decks[req.params.deckId];
    if (!deck || deck.user_id !== user.user_id) return res.status(404).json({ detail: "Not found" });
    return res.json(serializeStudyDeck(deck));
  });

  app.delete("/api/student/study/decks/:deckId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    delete store.study_decks[req.params.deckId];
    writeStore(store);
    return res.json({ ok: true });
  });

  app.post("/api/student/study/decks/:deckId/attempts", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const deck = store.study_decks[req.params.deckId];
    if (!deck || deck.user_id !== user.user_id) return res.status(404).json({ detail: "Not found" });
    const cards = Array.isArray(deck.cards) ? deck.cards : [];
    if (deck.kind === "flashcards") {
      const marks = Array.isArray(req.body?.marks) ? req.body.marks : [];
      const known = marks.filter((item) => item && item.known).length;
      deck.latest_score = { correct: known, total: cards.length || marks.length || 0 };
      deck.missed = marks
        .filter((item) => item && !item.known)
        .map((item) => {
          const card = cards[item.index] || {};
          return {
            index: Number(item.index) || 0,
            front: card.front || "",
            back: card.back || "",
            explanation: card.explanation || "",
          };
        });
    } else {
      const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
      if (answers.length !== cards.length) {
        return res.status(400).json({ detail: "Answer every question." });
      }
      let correct = 0;
      const missed = [];
      cards.forEach((card, index) => {
        const selected = Number(answers[index]);
        const expected = Number(card.correct_index);
        if (selected === expected) correct += 1;
        else {
          missed.push({
            index,
            stem: card.stem || "",
            selected,
            correct_index: expected,
            rationale: card.rationale || "",
          });
        }
      });
      deck.latest_score = { correct, total: cards.length };
      deck.missed = missed;
    }
    deck.updated_at = new Date().toISOString();
    writeStore(store);
    return res.json(serializeStudyDeck(deck));
  });

  // ---- anatomy ----
  // Full atlas payload lives in anatomyCatalog.json (exported from the monorepo
  // Python catalog). Detail routes must return structures for the 3D studio.
  app.get("/api/student/anatomy/systems", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const systems = anatomyCatalog.systems || [];
    console.log(`anatomy systems list user=${user.user_id} count=${systems.length}`);
    return res.json({ systems });
  });

  app.get("/api/student/anatomy/systems/:systemId/structures/:structureId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const detail = anatomyCatalog.systems_detail?.[req.params.systemId];
    if (!detail) return res.status(404).json({ detail: "Anatomy system not found." });
    const structure = (detail.structures || []).find((item) => item.id === req.params.structureId);
    if (!structure) return res.status(404).json({ detail: "Anatomy structure not found." });
    return res.json({ ...structure, system_id: req.params.systemId });
  });

  app.get("/api/student/anatomy/systems/:systemId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const detail = anatomyCatalog.systems_detail?.[req.params.systemId];
    if (detail) return res.json(detail);
    const system = (anatomyCatalog.systems || []).find((s) => s.id === req.params.systemId);
    if (!system) return res.status(404).json({ detail: "Anatomy system not found." });
    return res.json({ ...system, structures: [] });
  });

  app.get("/api/student/anatomy/regions", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ regions: anatomyCatalog.regions || [] });
  });

  app.get("/api/student/anatomy/regions/:regionId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const detail = anatomyCatalog.regions_detail?.[req.params.regionId];
    if (detail) return res.json(detail);
    const region = (anatomyCatalog.regions || []).find((r) => r.id === req.params.regionId);
    if (!region) return res.status(404).json({ detail: "Anatomy region not found." });
    return res.json({
      id: region.id,
      title: region.title,
      summary: region.title,
      structures: [],
    });
  });

  app.get("/api/student/anatomy/search", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const q = String(req.query?.q || "").trim().toLowerCase();
    if (!q || q.length > 100) return res.status(400).json({ detail: "Enter a search between 1 and 100 characters." });
    const hits = [];
    for (const [systemId, detail] of Object.entries(anatomyCatalog.systems_detail || {})) {
      for (const structure of detail.structures || []) {
        const hay = `${structure.name || ""} ${structure.id || ""} ${systemId} ${detail.title || ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
        hits.push({
          id: structure.id,
          name: structure.name,
          system: systemId,
          region: structure.region || "",
        });
        if (hits.length >= 25) break;
      }
      if (hits.length >= 25) break;
    }
    return res.json({ results: hits });
  });

  app.get("/api/student/anatomy/structure/:structureId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const fromIndex = anatomyCatalog.structures?.[req.params.structureId];
    if (fromIndex) return res.json(fromIndex);
    for (const [systemId, detail] of Object.entries(anatomyCatalog.systems_detail || {})) {
      const structure = (detail.structures || []).find((item) => item.id === req.params.structureId);
      if (structure) return res.json({ ...structure, system_id: systemId });
    }
    return res.status(404).json({ detail: "Anatomy structure not found." });
  });

  app.post("/api/student/anatomy/ask", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const question = String(req.body?.question || "").trim();
    const systemId = String(req.body?.system_id || "").trim();
    const structureId = req.body?.structure_id ? String(req.body.structure_id).trim() : null;
    const system = anatomyCatalog.systems_detail?.[systemId];
    const structure = structureId
      ? (system?.structures || []).find((item) => item.id === structureId)
      : null;
    const notes = structure
      ? [
          `Structure: ${structure.name}`,
          structure.summary && `Summary: ${structure.summary}`,
          structure.location && `Location: ${structure.location}`,
          structure.origin && `Origin: ${structure.origin}`,
          structure.insertion && `Insertion: ${structure.insertion}`,
          structure.action && `Action: ${structure.action}`,
          structure.arterial_supply && `Arterial supply: ${structure.arterial_supply}`,
          structure.venous_drainage && `Venous drainage: ${structure.venous_drainage}`,
          structure.innervation && `Innervation: ${structure.innervation}`,
          structure.clinical_correlations && `Clinical: ${structure.clinical_correlations}`,
        ]
          .filter(Boolean)
          .join("\n")
      : system
        ? `System: ${system.title}\n${system.summary || ""}`
        : "";
    let answer = null;
    try {
      answer = await llmReply(
        notes ? `Reference notes:\n${notes}\n\nStudent question: ${question}` : question,
        user,
      );
    } catch {
      answer = null;
    }
    if (!answer && structure) {
      answer =
        structure.summary ||
        structure.location ||
        (question ? `Review ${structure.name}: location → relations → clinical pearl.` : null);
    } else if (!answer && question) {
      answer = `Break “${question}” into location → relations → clinical pearl.`;
    }
    return res.json({
      accepted: Boolean(question),
      notice: answer && !process.env.OPENAI_API_KEY
        ? "Anatomy tutor uses OPENAI_API_KEY when set; answering from atlas notes."
        : null,
      system_id: systemId,
      structure_id: structureId,
      question,
      answer,
      disclaimer: "Educational only — not a substitute for dissection lab or textbooks.",
    });
  });

  // ---- evidence / research companion ----
  const evidenceSessions = new Map();

  function evidenceProfileFor(user) {
    return {
      full_name: user.full_name,
      institution: user.institution,
      course_year: user.course_year,
      interests: user.interests || [],
    };
  }

  function serializeEvidenceSession(session) {
    return {
      id: session.id,
      question: session.question,
      profile: session.profile,
      works: (session.works || []).map((work) => ({
        openalex_id: work.openalex_id,
        title: work.title,
        year: work.year,
        doi: work.doi,
        landing_url: work.landing_url,
        is_preprint: Boolean(work.is_preprint),
      })),
      claims: session.claims || [],
      appraisal: session.appraisal || undefined,
    };
  }

  function loadEvidenceSession(user, sessionId) {
    const session = evidenceSessions.get(sessionId);
    if (!session || session.user_id !== user.user_id) return null;
    return session;
  }

  app.get("/api/student/evidence/profile", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json(evidenceProfileFor(user));
  });

  app.get("/api/student/evidence/sessions", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const sessions = [...evidenceSessions.values()]
      .filter((row) => row.user_id === user.user_id)
      .map((row) => serializeEvidenceSession(row));
    return res.json({ sessions });
  });

  app.post("/api/student/evidence/sessions", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const question = String(req.body?.question || "").trim();
    if (!question) return res.status(400).json({ detail: "Enter a research question." });
    if (question.length > 1000) return res.status(400).json({ detail: "Keep the question under 1000 characters." });
    const session = {
      id: crypto.randomUUID(),
      user_id: user.user_id,
      question,
      profile: evidenceProfileFor(user),
      works: [],
      claims: [],
      appraisal: null,
      created_at: new Date().toISOString(),
    };
    evidenceSessions.set(session.id, session);
    return res.status(201).json(serializeEvidenceSession(session));
  });

  app.post("/api/student/evidence/sessions/:id/search", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const session = loadEvidenceSession(user, req.params.id);
    if (!session) return res.status(404).json({ detail: "Evidence session not found." });
    try {
      const works = await searchEvidenceWorks(session.question, 8);
      return res.json({ works: works.map((work) => ({
        openalex_id: work.openalex_id,
        title: work.title,
        year: work.year,
        doi: work.doi,
        landing_url: work.landing_url,
        is_preprint: Boolean(work.is_preprint),
      })) });
    } catch (err) {
      console.error("openalex search failed", err.message);
      const detail = err instanceof OpenAlexError ? err.message : "OpenAlex search failed.";
      return res.status(err instanceof OpenAlexError ? 503 : 502).json({ detail });
    }
  });

  app.post("/api/student/evidence/sessions/:id/works", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const session = loadEvidenceSession(user, req.params.id);
    if (!session) return res.status(404).json({ detail: "Evidence session not found." });
    const ids = Array.isArray(req.body?.openalex_ids) ? req.body.openalex_ids : [];
    const attached = [];
    try {
      for (const raw of ids.slice(0, 5)) {
        const text = String(raw || "").trim();
        const pmid = text.match(/^PMID:(\d+)$/i);
        const id = openalexKey(text) || (pmid ? `PMID:${pmid[1]}` : null);
        if (!id) continue;
        if (session.works.some((row) => row.openalex_id === id)) {
          attached.push(session.works.find((row) => row.openalex_id === id));
          continue;
        }
        const work = await getWork(id);
        if (!work) continue;
        session.works.push(work);
        attached.push(work);
      }
      evidenceSessions.set(session.id, session);
      return res.json(serializeEvidenceSession(session));
    } catch (err) {
      console.error("openalex attach failed", err.message);
      const detail = err instanceof OpenAlexError ? err.message : "Could not attach OpenAlex papers.";
      return res.status(503).json({ detail });
    }
  });

  app.post("/api/student/evidence/sessions/:id/ask", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const session = loadEvidenceSession(user, req.params.id);
    if (!session) return res.status(404).json({ detail: "Evidence session not found." });
    const question = String(req.body?.question || "").trim();
    if (!question) return res.status(400).json({ detail: "Enter a question about the selected papers." });
    const keys = (Array.isArray(req.body?.openalex_ids) ? req.body.openalex_ids : [])
      .map((id) => openalexKey(id))
      .filter(Boolean);
    const works = session.works.filter((work) => !keys.length || keys.includes(work.openalex_id));
    if (!works.length) return res.status(400).json({ detail: "Select at least one OpenAlex paper first." });
    const result = appraiseFromAbstracts(question, works);
    session.claims = result.claims;
    session.appraisal = result.appraisal;
    evidenceSessions.set(session.id, session);
    return res.json(serializeEvidenceSession(session));
  });

  app.post("/api/student/evidence/sessions/:id/pdf", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const session = loadEvidenceSession(user, req.params.id);
    if (!session) return res.status(404).json({ detail: "Evidence session not found." });
    // Multipart PDF extraction is limited on this deploy; keep the session usable.
    return res.json(serializeEvidenceSession(session));
  });

  app.post("/api/student/evidence/sessions/:id/voice", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const session = loadEvidenceSession(user, req.params.id);
    if (!session) return res.status(404).json({ detail: "Evidence session not found." });
    if (!transcriptionConfigured()) {
      return res.status(503).json({ detail: "Voice transcription is not configured. Set OPENAI_API_KEY on Render." });
    }
    try {
      const upload = await readMultipartUpload(req);
      if (!upload.file?.data) {
        return res.status(400).json({ detail: "Send a multipart audio clip." });
      }
      const language = String(upload.fields?.language || "en");
      const transcript = await transcribeClip(upload.file.data, { filename: upload.file.filename || "clip.webm", language });
      const keys = String(upload.fields?.openalex_ids || "")
        .split(",")
        .map((id) => openalexKey(id))
        .filter(Boolean);
      const works = session.works.filter((work) => !keys.length || keys.includes(work.openalex_id));
      const result = appraiseFromAbstracts(transcript, works.length ? works : session.works);
      session.claims = result.claims;
      session.appraisal = result.appraisal;
      evidenceSessions.set(session.id, session);
      return res.json({
        transcript,
        spoken_text: result.claims[0]?.text || transcript,
        session: serializeEvidenceSession(session),
      });
    } catch (err) {
      console.error("evidence voice failed", err.message);
      return res.status(503).json({ detail: "Voice evidence check failed." });
    }
  });

  app.get("/api/student/research-companion/timeline", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    if (!store.research_plans) store.research_plans = {};
    if (!store.clinic_appointments) store.clinic_appointments = {};
    const plan = store.research_plans[user.user_id] || null;
    const appointments = (store.clinic_appointments[user.user_id] || [])
      .slice()
      .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    const upcoming = appointments.filter((row) => new Date(row.starts_at).getTime() >= Date.now() - 60_000);
    const events = [
      ...appointments.map((row) => ({
        id: row.id,
        kind: "appointment",
        title: row.title,
        detail: row.location || null,
        occurs_at: row.starts_at,
      })),
    ];
    if (plan?.approved && plan.next_run_at) {
      events.push({
        id: `report-${user.user_id}`,
        kind: "report",
        title: `${plan.specialty || "Specialty"} report`,
        detail: "Scheduled specialty report",
        occurs_at: plan.next_run_at,
      });
    }
    events.sort((a, b) => String(a.occurs_at).localeCompare(String(b.occurs_at)));
    return res.json({
      plan,
      latest_brief: null,
      latest_report: null,
      upcoming_appointments: upcoming,
      events,
    });
  });

  app.put("/api/student/research-companion/plan", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    if (!store.research_plans) store.research_plans = {};
    const cadence = Math.min(30, Math.max(1, Number(req.body?.cadence_days) || 7));
    const plan = {
      specialty: String(req.body?.specialty || "").trim(),
      cadence_days: cadence,
      voice_opt_in: Boolean(req.body?.voice_opt_in),
      approved: Boolean(req.body?.approved),
      next_run_at: new Date(Date.now() + cadence * 24 * 60 * 60 * 1000).toISOString(),
    };
    store.research_plans[user.user_id] = plan;
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("research plan save failed", err.message);
      return res.status(503).json({ detail: "Could not save the research schedule." });
    }
    return res.json(plan);
  });

  app.post("/api/student/research-companion/appointments", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const title = String(req.body?.title || "").trim();
    const startsAt = String(req.body?.starts_at || "").trim();
    const location = String(req.body?.location || "").trim() || null;
    if (!title || !startsAt) {
      return res.status(400).json({ detail: "Add a title and time for the reminder." });
    }
    const when = new Date(startsAt);
    if (Number.isNaN(when.getTime())) {
      return res.status(400).json({ detail: "Use a valid calendar date and time." });
    }
    const store = ensurePlatformChannels(readStore());
    if (!store.clinic_appointments) store.clinic_appointments = {};
    const row = {
      id: crypto.randomUUID(),
      title: title.slice(0, 200),
      starts_at: when.toISOString(),
      location: location ? location.slice(0, 200) : null,
      created_at: new Date().toISOString(),
    };
    store.clinic_appointments[user.user_id] = [...(store.clinic_appointments[user.user_id] || []), row].slice(-50);
    writeStore(store);
    try {
      await flushStore();
    } catch (err) {
      console.error("clinic reminder save failed", err.message);
      return res.status(503).json({ detail: "Could not save the clinic reminder." });
    }
    return res.status(201).json(row);
  });

  // ---- AVA ----
  app.post("/api/student/assistant/chat", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const message = String(req.body?.message || "");
    const language = String(req.body?.language || "en").toLowerCase();
    const activeFiles = parseActiveFiles(req.body?.active_files);
    if (message.length > 1000) {
      return res.status(400).json({ detail: "Enter a message of up to 1000 characters." });
    }
    try {
      const store = await storeForRequest();
      const orchestrated = voiceOrchestratorEnabled()
        ? await orchestratedVoiceTurn(message, user, language, activeFiles, store)
        : null;
      if (orchestrated?.text) {
        return res.json(avaReply(orchestrated.text, orchestrated.tools_used, {
          citations: orchestrated.citations || [],
          learning: orchestrated.learning || null,
        }));
      }
      const llm = await llmReply(message, user, language, activeFiles);
      if (llm) return res.json(avaReply(llm, activeFiles.length ? ["llm", "lecture"] : ["llm"]));
      return res.json(localAssistantReply(message, user));
    } catch (err) {
      console.error("assistant chat failed", err.message);
      return res.json(localAssistantReply(message, user));
    }
  });

  app.post("/api/student/assistant/voice", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    try {
      if (!transcriptionConfigured()) {
        return res.status(503).json({
          detail: "Voice transcription is not configured. Set OPENAI_API_KEY on Render.",
        });
      }
      const type = String(req.headers["content-type"] || "");
      if (!type.includes("multipart/form-data")) {
        return res.status(400).json({ detail: "Send a multipart audio clip." });
      }
      const upload = await readMultipartUpload(req);
      const audio = upload.file;
      if (!audio?.data?.length) {
        return res.status(400).json({ detail: "Record a short clip, then send it." });
      }
      const language = String(upload.fields.language || "en").trim().toLowerCase() || "en";
      const activeFiles = parseActiveFiles(upload.fields.active_files);
      const transcript = await transcribeClip(audio.data, {
        filename: audio.filename,
        contentType: audio.contentType,
        language,
      });
      let reply;
      try {
        const store = await storeForRequest();
        const orchestrated = voiceOrchestratorEnabled()
          ? await orchestratedVoiceTurn(transcript, user, language, activeFiles, store)
          : null;
        if (orchestrated?.text) {
          reply = avaReply(orchestrated.text, orchestrated.tools_used, {
            citations: orchestrated.citations || [],
            learning: orchestrated.learning || null,
          });
        } else {
          const llm = await llmReply(transcript, user, language, activeFiles);
          reply = llm
            ? avaReply(llm, activeFiles.length ? ["voice", "llm", "lecture"] : ["voice", "llm"])
            : localAssistantReply(transcript, user);
        }
      } catch (err) {
        console.error("assistant voice chat failed", err.message);
        reply = localAssistantReply(transcript, user);
      }
      reply.tools_used = Array.from(new Set([...(reply.tools_used || []), "voice", "whisper", ...(activeFiles.length ? ["lecture"] : [])]));
      reply.transcript = transcript;
      return res.json(reply);
    } catch (err) {
      console.error("assistant voice failed", err.message);
      return res.status(err.statusCode || 502).json({
        detail: err.message || "Voice transcription failed.",
      });
    }
  });

  app.post("/api/student/assistant/photo", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json(
      avaReply(
        "Photo reading isn’t enabled on this Render demo yet. Describe the finding in text and I’ll help you study it.",
        ["camera"],
      ),
    );
  });

  app.get("/api/student/assistant/notes", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const notes = Object.values(store.lecture_notes).filter((n) => n.user_id === user.user_id);
    return res.json({ notes });
  });

  app.post("/api/student/assistant/notes", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    try {
      const type = String(req.headers["content-type"] || "");
      if (!type.includes("multipart/form-data")) {
        return res.status(400).json({ detail: "Upload a lecture PDF or text file." });
      }
      const upload = await readMultipartUpload(req);
      if (!upload.file?.data?.length) {
        return res.status(400).json({ detail: "Choose a lecture file to upload." });
      }
      const filename = String(upload.file.filename || "lecture.pdf").slice(0, 200);
      const lower = filename.toLowerCase();
      const kind = lower.endsWith(".pdf") ? "pdf" : "note";
      const { text, pageCount } = await excerptFromUpload(kind, upload.file.data);
      const excerpt = String(text || "").trim();
      if (!excerpt) {
        return res.status(400).json({ detail: "Could not read text from that file. Try a text PDF." });
      }
      const title = filename.replace(/\.[^.]+$/, "") || "Lecture notes";
      const preview = excerpt.slice(0, 500).replace(/\s+/g, " ").trim();
      const note = {
        id: crypto.randomUUID(),
        user_id: user.user_id,
        title,
        source_kind: "upload",
        filename,
        created_at: new Date().toISOString(),
        page_count: pageCount,
        excerpt: excerpt.slice(0, 20000),
        assistant_text: `Loaded ${filename}${pageCount ? ` (${pageCount} pages)` : ""}. Ask by voice or text and I will use this lecture.\n\nPreview: ${preview}`,
        notes: {
          title,
          topics: [
            {
              name: title,
              definition: preview.slice(0, 240) || "Lecture excerpt",
              explanation: excerpt.slice(0, 1200),
              examples: [],
              questions: [],
            },
          ],
        },
      };
      const store = ensurePlatformChannels(readStore());
      const libraryDocument = saveLibraryUpload(store, user, upload.file, "AI Voice Assistant", "Lecture upload");
      note.library_document_id = libraryDocument?.id || null;
      store.lecture_notes[note.id] = note;
      writeStore(store);
      try {
        await flushStore();
      } catch (err) {
        console.error("lecture note save failed", err.message);
        return res.status(503).json({ detail: "Lecture notes could not be saved." });
      }
      return res.status(201).json(note);
    } catch (err) {
      console.error("lecture note upload failed", err.message);
      return res.status(err.statusCode || 500).json({ detail: err.message || "Lecture upload failed." });
    }
  });

  app.delete("/api/student/assistant/notes/:noteId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    delete store.lecture_notes[req.params.noteId];
    writeStore(store);
    return res.json({ ok: true });
  });

  app.post("/api/student/assistant/speak", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const text = prepareForSpeech(String(req.body?.text || ""));
    if (!text || text.length > 4000) {
      return res.status(400).json({ detail: "Nothing to speak." });
    }
    const language = String(req.body?.language || "en");
    try {
      const spoken = await synthesizeAvaSpeech(text, language);
      if (!spoken?.audio) {
        // No cloud key — frontend falls back to browser female synthesis.
        return res.status(501).json({
          detail:
            "Set ELEVENLABS_API_KEY (preferred) or OPENAI_API_KEY for cloud TTS, or use browser voice playback.",
          voice: elevenLabsConfigured() ? resolveElevenLabsVoice().label : AVA_TTS_VOICE,
          providers: {
            elevenlabs: elevenLabsConfigured(),
            openai: Boolean((process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim()),
          },
        });
      }
      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Ava-Voice", spoken.voice);
      res.setHeader("X-Ava-TTS-Provider", spoken.provider);
      return res.send(spoken.audio);
    } catch (err) {
      console.error("assistant speak failed", err.message);
      return res.status(502).json({ detail: "Voice playback is unavailable right now." });
    }
  });

  // Catch-all: never proxy unknown /api/student/* to the platform upstream.
  app.use("/api/student", (req, res) => {
    if (!userFromSession(req.cookies?.[SESSION_COOKIE])) {
      return res.status(401).json({ detail: "Not authenticated" });
    }
    if (req.method === "GET" || req.method === "HEAD") {
      return res.json({});
    }
    return res.status(501).json({
      detail: "This student endpoint is not enabled on the standalone Render backend yet.",
    });
  });
}
