/**
 * Local student API handlers for Render when the platform upstream
 * does not yet serve /api/student/*.
 */
import { publicProfile, userFromSession } from "./studentStore.mjs";

const SESSION_COOKIE = "sp_session";

function requireLocalStudent(req, res) {
  const user = userFromSession(req.cookies?.[SESSION_COOKIE]);
  if (!user) {
    res.status(401).json({ detail: "Not authenticated" });
    return null;
  }
  return user;
}

function avaReply(text, tools = ["help"]) {
  return {
    text,
    tools_used: tools,
    pending_confirmation: null,
  };
}

async function llmReply(message, user) {
  const key = process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "";
  const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  const model = process.env.OPENAI_MODEL || process.env.LLM_MODEL || "gpt-4o-mini";
  if (!key) return null;

  const system = [
    "You are AVA, the DKAI Student Portal voice assistant for medical students.",
    "Be concise, encouraging, and clinically educational.",
    "Do not diagnose patients, read ECGs, or interpret scans.",
    `Student: ${user.full_name} at ${user.institution} (${user.course_year}).`,
    user.interests?.length ? `Interests: ${user.interests.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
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

function localAssistantReply(message, user) {
  const text = String(message || "").trim();
  const folded = text.toLowerCase();
  if (!text) {
    return avaReply("Say hello, ask a study question, or upload a lecture PDF in this chat.");
  }
  if (/^(hi|hello|hey|namaste|good (morning|afternoon|evening))\b/.test(folded)) {
    return avaReply(
      `Hi ${user.full_name.split(" ")[0]}! I can help with study questions, lecture notes, and your clinic timeline. Ask me anything about ${user.interests?.[0] || "your coursework"}.`,
      ["help"],
    );
  }
  if (/\b(who am i|my profile|my year|my interests)\b/.test(folded)) {
    return avaReply(
      `${user.full_name} · ${user.course_year} at ${user.institution}. Interests: ${(user.interests || []).join(", ") || "not set yet"}.`,
      ["profile"],
    );
  }
  if (/\b(help|what can you do)\b/.test(folded)) {
    return avaReply(
      "I can show your profile, answer study questions, and guide lecture-note quizzes. Upload a PDF or lecture video, then say “quiz me” or “my notes”. I don’t diagnose or interpret scans.",
      ["help"],
    );
  }
  return avaReply(
    `Here’s a study-focused take on “${text.slice(0, 160)}”: break it into definition → mechanism → clinical clue → one exam pearl. ` +
      `If you want a deeper answer, add an OPENAI_API_KEY on the Render service, or upload a lecture PDF and ask about that file.`,
    ["study"],
  );
}

export function mountStudentApiRoutes(app) {
  app.get("/api/student/me", (req, res, next) => {
    const user = userFromSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) return next();
    return res.json(publicProfile(user));
  });

  app.get("/api/student/workspace", (req, res, next) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({
      ...publicProfile(user),
      streak_days: 1,
      chat_messages: 0,
      documents: 0,
      saved_notes: 0,
    });
  });

  app.get("/api/student/analyser/documents", (req, res, next) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ documents: [] });
  });

  app.post("/api/student/assistant/chat", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const message = String(req.body?.message || "");
    if (message.length > 1000) {
      return res.status(400).json({ detail: "Enter a message of up to 1000 characters." });
    }
    try {
      const llm = await llmReply(message, user);
      if (llm) return res.json(avaReply(llm, ["llm"]));
      return res.json(localAssistantReply(message, user));
    } catch (err) {
      console.error("assistant chat failed", err.message);
      return res.json(localAssistantReply(message, user));
    }
  });

  app.post("/api/student/assistant/voice", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json(
      avaReply(
        "Voice transcription isn’t enabled on this Render demo yet. Type your question in the chat, and I’ll answer there.",
        ["voice"],
      ),
    );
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

  // Empty-safe stubs so sidebar pages don’t hard-fail while the full platform student API is absent.
  app.get("/api/student/community", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    res.json({ lounges: [], specialties: [], study_groups: [] });
  });

  app.get("/api/student/direct/threads", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    res.json({ threads: [] });
  });

  app.get("/api/student/settings", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    res.json({
      profile: publicProfile(user),
      privacy: {},
      has_avatar: false,
    });
  });
}
