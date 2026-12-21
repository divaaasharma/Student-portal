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
  publicProfile,
  readStore,
  writeStore,
  userFromSession,
} from "./studentStore.mjs";

const SESSION_COOKIE = "sp_session";
const REPORT_REASONS = new Set([
  "abusive_language",
  "bullying_harassment",
  "hate_discrimination",
  "sexual_harassment",
  "threatening_behavior",
  "spam_scams",
  "inappropriate_media",
  "patient_privacy",
  "uncomfortable",
  "other",
]);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const STUDY_TOPICS = [
  "Anatomy",
  "Physiology",
  "Pathology",
  "Pharmacology",
  "Clinical Cases",
  "Research",
];

let anatomyCatalog = { systems: [], regions: [] };
try {
  anatomyCatalog = JSON.parse(readFileSync(path.join(__dirname, "anatomyCatalog.json"), "utf8"));
} catch {
  // optional asset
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
  if (!store.chat_messages) store.chat_messages = {};
  if (!store.research_briefs) store.research_briefs = {};
  if (!store.study_decks) store.study_decks = {};
  if (!store.lecture_notes) store.lecture_notes = {};
  if (!store.friends) store.friends = {};
  if (!store.friend_requests) store.friend_requests = {};
  if (!store.blocks) store.blocks = {};
  if (!Array.isArray(store.community_reports)) store.community_reports = [];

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
    ...publicProfile(user),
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

function avaReply(text, tools = ["help"]) {
  return {
    text,
    tools_used: tools,
    pending_confirmation: null,
  };
}

function normalizeAvaLanguage(value) {
  const language = String(value || "en").trim().toLowerCase();
  if (language === "hi" || language === "hinglish") return language;
  return "en";
}

function avaLanguageHint(language) {
  if (language === "hi") {
    return "Reply entirely in Hindi using Devanagari. Keep medical terms accurate; use the English term when that is how it is taught, then explain in Hindi.";
  }
  if (language === "hinglish") {
    return "Reply in natural Hinglish (Hindi mixed with English in Latin script). Keep medical terms accurate. Do not reply in pure English.";
  }
  return "Reply in clear English.";
}

async function llmReply(message, user, language = "en") {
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
    avaLanguageHint(language),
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

function localAssistantReply(message, user, language = "en") {
  const text = String(message || "").trim();
  const folded = text.toLowerCase();
  const name = user.full_name.split(" ")[0];
  const interest = user.interests?.[0] || "your coursework";
  if (!text) {
    if (language === "hi") return avaReply("नमस्ते। अध्ययन का कोई सवाल पूछें, या इस चैट में लेक्चर PDF अपलोड करें।");
    if (language === "hinglish") return avaReply("Namaste! Study ka sawaal poochho, ya is chat mein lecture PDF upload karo.");
    return avaReply("Say hello, ask a study question, or upload a lecture PDF in this chat.");
  }
  if (/^(hi|hello|hey|namaste|good (morning|afternoon|evening))\b/.test(folded) || /नमस्ते/.test(text)) {
    if (language === "hi") {
      return avaReply(
        `नमस्ते ${name}! मैं अध्ययन, lecture notes और clinic timeline में मदद कर सकती हूँ। ${interest} के बारे में पूछें।`,
        ["help"],
      );
    }
    if (language === "hinglish") {
      return avaReply(
        `Hi ${name}! Main study questions, lecture notes aur clinic timeline mein help kar sakti hoon. ${interest} ke baare mein poochho.`,
        ["help"],
      );
    }
    return avaReply(
      `Hi ${name}! I can help with study questions, lecture notes, and your clinic timeline. Ask me anything about ${interest}.`,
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

function slugify(name) {
  const base = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "group"}-${crypto.randomBytes(3).toString("hex")}`;
}

export function mountStudentApiRoutes(app) {
  // ---- identity / workspace ----
  app.get("/api/student/me", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json(publicProfile(user));
  });

  app.get("/api/student/workspace", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const docs = Object.values(store.documents || {}).filter((d) => d.user_id === user.user_id);
    const chats = Object.values(store.chat_messages || {}).filter((m) => m.author_id === user.user_id);
    return res.json({
      ...publicProfile(user),
      streak_days: 1,
      chat_messages: chats.length,
      documents: docs.length,
      saved_notes: chats.filter((m) => m.saved).length,
    });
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
      .map((u) => publicProfile(u));
    return res.json({ students });
  });

  app.get("/api/student/classmates/:studentId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = readStore();
    const other = Object.values(store.users).find((u) => u.user_id === req.params.studentId);
    if (!other) return res.status(404).json({ detail: "Student not found" });
    return res.json(publicProfile(other));
  });

  app.get("/api/student/friends", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const ids = store.friends[user.user_id] || [];
    const friends = ids
      .map((id) => Object.values(store.users).find((u) => u.user_id === id))
      .filter(Boolean)
      .map((u) => publicProfile(u));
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

  app.get("/api/student/community/channels/:slug/messages", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const channel = store.channels[req.params.slug];
    if (!channel || channel.is_archived) return res.status(404).json({ detail: "Channel not found" });
    ensureMember(store, channel.slug, user.user_id, "member");
    writeStore(store);
    const messages = (store.channel_messages[channel.slug] || []).slice(-100);
    return res.json({
      channel: channelPayload(channel, true, store.channel_members[`${channel.slug}:${user.user_id}`]?.role || "member"),
      messages,
    });
  });

  app.post("/api/student/community/channels/:slug/messages", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const channel = store.channels[req.params.slug];
    if (!channel || channel.is_archived) return res.status(404).json({ detail: "Channel not found" });
    ensureMember(store, channel.slug, user.user_id, "member");
    const body = String(req.body?.body || req.body?.text || "").trim();
    const message = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      body: body || null,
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
    store.channel_messages[channel.slug] = [...(store.channel_messages[channel.slug] || []), message];
    writeStore(store);
    return res.status(201).json(message);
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
    const store = ensurePlatformChannels(readStore());
    const reports = store.community_reports
      .filter((report) => report.reporter_id === user.user_id)
      .map((report) => ({
        id: report.id,
        case_id: report.id,
        channel_slug: report.channel_slug,
        created_at: report.created_at,
        status: report.status,
        resolution: null,
        reason: report.reason,
      }));
    return res.json({ reports, violations: [], restrictions: [], active_points: 0 });
  });

  app.post("/api/student/community/moderation/reports", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const reason = String(req.body?.reason || "").trim();
    if (!REPORT_REASONS.has(reason)) {
      return res.status(400).json({ detail: "Invalid report reason." });
    }
    const slug = String(req.body?.channel_slug || "").trim();
    const messageId = String(req.body?.message_id || "").trim();
    const store = ensurePlatformChannels(readStore());
    const channel = store.channels[slug];
    if (!channel || channel.is_archived) return res.status(404).json({ detail: "Channel not found" });
    ensureMember(store, channel.slug, user.user_id, "member");
    const message = (store.channel_messages[channel.slug] || []).find((item) => item.id === messageId);
    if (!message) return res.status(404).json({ detail: "Message not found." });
    const authorId = message.author?.id || message.author?.user_id || message.author_user_id;
    if (authorId && authorId === user.user_id) {
      return res.status(400).json({ detail: "You cannot report your own message." });
    }
    const existing = store.community_reports.find(
      (report) => report.reporter_id === user.user_id && report.message_id === messageId && report.channel_slug === channel.slug,
    );
    if (existing) {
      return res.status(409).json({ detail: "You already reported this message." });
    }
    const report = {
      id: crypto.randomUUID(),
      reporter_id: user.user_id,
      channel_slug: channel.slug,
      message_id: messageId,
      reason,
      description: String(req.body?.description || "").trim().slice(0, 2000),
      status: "submitted",
      created_at: new Date().toISOString(),
    };
    store.community_reports.push(report);
    writeStore(store);
    return res.status(201).json({ report_id: report.id, status: report.status });
  });

  app.get("/api/student/community/moderation/preferences", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ tier_floor: "mild" });
  });

  // ---- direct messages ----
  app.get("/api/student/messages", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const threads = Object.values(store.direct_threads)
      .filter((t) => t.member_ids.includes(user.user_id))
      .map((t) => {
        const otherId = t.member_ids.find((id) => id !== user.user_id);
        const other = Object.values(store.users).find((u) => u.user_id === otherId);
        return {
          id: t.id,
          updated_at: t.updated_at,
          classmate: other ? publicProfile(other) : {
            id: otherId || "unknown",
            full_name: "Student",
            institution: "",
            course_year: "",
            interests: [],
          },
          preview: t.preview || "",
          last_message_at: t.updated_at,
          unread_count: 0,
          last_seen_at: null,
          presence_expires_at: null,
          delivery_cursor: null,
          has_avatar: false,
        };
      });
    return res.json({ threads });
  });

  app.post("/api/student/messages", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const classmateId = String(req.body?.user_id || "");
    const other = Object.values(store.users).find((u) => u.user_id === classmateId);
    if (!other) return res.status(404).json({ detail: "Student not found" });
    let thread = Object.values(store.direct_threads).find(
      (t) => t.member_ids.includes(user.user_id) && t.member_ids.includes(classmateId),
    );
    if (!thread) {
      thread = {
        id: crypto.randomUUID(),
        member_ids: [user.user_id, classmateId],
        updated_at: new Date().toISOString(),
        preview: "",
      };
      store.direct_threads[thread.id] = thread;
      store.direct_messages[thread.id] = [];
      writeStore(store);
    }
    return res.status(201).json({
      id: thread.id,
      updated_at: thread.updated_at,
      classmate: publicProfile(other),
      preview: thread.preview || "",
      last_message_at: thread.updated_at,
      unread_count: 0,
      last_seen_at: null,
      presence_expires_at: null,
      delivery_cursor: null,
      has_avatar: false,
    });
  });

  app.get("/api/student/messages/:threadId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    return res.json({
      messages: store.direct_messages[thread.id] || [],
      pins: [],
    });
  });

  app.post("/api/student/messages/:threadId/messages", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const thread = store.direct_threads[req.params.threadId];
    if (!thread || !thread.member_ids.includes(user.user_id)) {
      return res.status(404).json({ detail: "Thread not found" });
    }
    const body = String(req.body?.body || "").trim();
    const message = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      body: body || null,
      attachment: null,
      attachments: [],
      author: publicProfile(user),
      topic: null,
      saved: false,
      channel_id: null,
      channel_slug: null,
      delivered_at: new Date().toISOString(),
      read_at: null,
      reply_to: null,
      forwarded: false,
    };
    store.direct_messages[thread.id] = [...(store.direct_messages[thread.id] || []), message];
    thread.updated_at = message.created_at;
    thread.preview = body.slice(0, 120);
    writeStore(store);
    return res.status(201).json(message);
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

  app.get("/api/student/chat/saved", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const messages = Object.values(store.chat_messages).filter(
      (m) => m.author_id === user.user_id && m.saved,
    );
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

  app.post("/api/student/chat/:messageId/pin", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const message = store.chat_messages[req.params.messageId];
    if (message) message.saved = true;
    writeStore(store);
    return res.json(message || { id: req.params.messageId, saved: true });
  });

  app.delete("/api/student/chat/:messageId/pin", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const message = store.chat_messages[req.params.messageId];
    if (message) message.saved = false;
    writeStore(store);
    return res.json(message || { id: req.params.messageId, saved: false });
  });

  app.get("/api/student/analyser/documents", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const documents = Object.values(store.documents).filter((d) => d.user_id === user.user_id);
    return res.json({ documents });
  });

  app.post("/api/student/analyser/documents", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const doc = {
      id: crypto.randomUUID(),
      user_id: user.user_id,
      filename: String(req.body?.filename || "document.pdf"),
      kind: "pdf",
      content_type: "application/pdf",
      byte_size: 0,
      page_count: null,
      created_at: new Date().toISOString(),
    };
    store.documents[doc.id] = doc;
    writeStore(store);
    return res.status(201).json(doc);
  });

  app.post("/api/student/analyser/url", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const doc = {
      id: crypto.randomUUID(),
      user_id: user.user_id,
      filename: String(req.body?.url || "link"),
      kind: "note",
      content_type: "text/plain",
      byte_size: 0,
      page_count: null,
      created_at: new Date().toISOString(),
    };
    store.documents[doc.id] = doc;
    writeStore(store);
    return res.status(201).json(doc);
  });

  app.get("/api/student/analyser/documents/:documentId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const doc = store.documents[req.params.documentId];
    if (!doc || doc.user_id !== user.user_id) return res.status(404).json({ detail: "Not found" });
    return res.json(doc);
  });

  app.delete("/api/student/analyser/documents/:documentId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    delete store.documents[req.params.documentId];
    writeStore(store);
    return res.json({ ok: true });
  });

  app.post("/api/student/analyser/documents/:documentId/questions", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const q = String(req.body?.question || "").trim();
    return res.json({
      messages: [
        { id: crypto.randomUUID(), role: "user", body: q, created_at: new Date().toISOString() },
        {
          id: crypto.randomUUID(),
          role: "assistant",
          body: "Document Q&A needs the full platform analyser. For now, open the PDF locally and ask AVA a study question about the topic.",
          created_at: new Date().toISOString(),
        },
      ],
    });
  });

  // ---- search / cases / research / study ----
  app.post("/api/student/search", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const query = String(req.body?.query || "").trim();
    return res.json({
      accepted: Boolean(query),
      notice: query
        ? "Live medical search needs the platform API keys. AVA can still help with study framing."
        : "Enter a medical search query.",
      query,
      answers: query
        ? [
            {
              point: `Study angle for “${query}”: define the term, name the key mechanism, and one exam pearl.`,
              source: { title: "DKAI Student Portal", url: "https://dkaitech.com", published: null },
            },
          ]
        : [],
    });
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

  app.post("/api/student/research", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const query = String(req.body?.query || "").trim();
    const mode = String(req.body?.mode || "synthesis");
    const brief = {
      id: crypto.randomUUID(),
      mode,
      query,
      title: query.slice(0, 80) || "Research brief",
      sources: [],
      body: {
        synthesis:
          mode === "synthesis"
            ? {
                consensus: [
                  {
                    text: `Outline the consensus around “${query}” from textbooks and recent reviews.`,
                    source: { title: "Study scaffold", url: null, published: null },
                  },
                ],
                controversies: [],
                gaps: [],
              }
            : null,
        protocol:
          mode === "protocol"
            ? {
                pico: {
                  population: "Medical students / patients as specified",
                  intervention: query || "Intervention",
                  comparison: "Standard care",
                  outcome: "Clinically meaningful endpoint",
                },
                sections: [{ heading: "Methods sketch", text: "Define inclusion, endpoints, and sample size next.", sources: [] }],
              }
            : null,
      },
      disclaimer: "Educational scaffold only. Connect platform research APIs for cited literature.",
      created_at: new Date().toISOString(),
      user_id: user.user_id,
    };
    store.research_briefs[brief.id] = brief;
    writeStore(store);
    return res.json({ accepted: true, notice: null, query, mode, brief });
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

  app.post("/api/student/study/decks", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const kind = String(req.body?.kind || "flashcards");
    const topic = req.body?.topic || "Anatomy";
    const now = new Date().toISOString();
    const deck = {
      id: crypto.randomUUID(),
      user_id: user.user_id,
      kind,
      source: req.body?.document_id ? "document" : "topic",
      topic,
      document_id: req.body?.document_id || null,
      exam: req.body?.exam || null,
      title: `${topic} ${kind}`,
      cards:
        kind === "quiz"
          ? [{ stem: `Which statement best describes ${topic}?`, options: ["A", "B", "C", "D"] }]
          : [{ front: `Define ${topic}`, back: "Write the core definition.", explanation: "Keep it exam-ready." }],
      latest_score: null,
      missed: [],
      disclaimer: "Educational deck scaffold. Full AI generation needs platform keys.",
      created_at: now,
      updated_at: now,
    };
    store.study_decks[deck.id] = deck;
    writeStore(store);
    return res.json({ accepted: true, notice: null, deck });
  });

  app.get("/api/student/study/decks/:deckId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const deck = store.study_decks[req.params.deckId];
    if (!deck || deck.user_id !== user.user_id) return res.status(404).json({ detail: "Not found" });
    return res.json(deck);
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
    deck.latest_score = { correct: 1, total: deck.cards?.length || 1 };
    deck.updated_at = new Date().toISOString();
    writeStore(store);
    return res.json(deck);
  });

  // ---- anatomy ----
  app.get("/api/student/anatomy/systems", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ systems: anatomyCatalog.systems || [] });
  });

  app.get("/api/student/anatomy/systems/:systemId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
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
    const region = (anatomyCatalog.regions || []).find((r) => r.id === req.params.regionId);
    if (!region) return res.status(404).json({ detail: "Anatomy region not found." });
    return res.json({ ...region, summary: region.title, structures: [] });
  });

  app.post("/api/student/anatomy/ask", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const question = String(req.body?.question || "").trim();
    let answer = null;
    try {
      answer = await llmReply(question, user);
    } catch {
      answer = null;
    }
    return res.json({
      accepted: Boolean(question),
      notice: answer ? null : "Anatomy tutor uses OPENAI_API_KEY when set; otherwise study from the atlas notes.",
      system_id: req.body?.system_id || "",
      structure_id: req.body?.structure_id || null,
      question,
      answer: answer || (question ? `Break “${question}” into location → relations → clinical pearl.` : null),
      disclaimer: "Educational only — not a substitute for dissection lab or textbooks.",
    });
  });

  // ---- evidence / research companion ----
  app.get("/api/student/evidence/profile", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({
      full_name: user.full_name,
      institution: user.institution,
      course_year: user.course_year,
      interests: user.interests || [],
    });
  });

  app.get("/api/student/evidence/sessions", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({ sessions: [] });
  });

  app.post("/api/student/evidence/sessions", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.status(201).json({
      id: crypto.randomUUID(),
      question: String(req.body?.question || ""),
      profile: {
        full_name: user.full_name,
        institution: user.institution,
        course_year: user.course_year,
        interests: user.interests || [],
      },
      works: [],
      claims: [],
    });
  });

  app.get("/api/student/research-companion/timeline", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json({
      plan: null,
      latest_brief: null,
      upcoming_appointments: [],
      events: [],
    });
  });

  app.put("/api/student/research-companion/plan", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.json(req.body || {});
  });

  app.post("/api/student/research-companion/appointments", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.status(201).json({ ok: true });
  });

  // ---- AVA ----
  app.post("/api/student/assistant/chat", async (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const message = String(req.body?.message || "");
    const language = normalizeAvaLanguage(req.body?.language);
    if (message.length > 1500) {
      return res.status(400).json({ detail: "Enter a message of up to 1000 characters." });
    }
    try {
      const llm = await llmReply(message, user, language);
      if (llm) return res.json(avaReply(llm, ["llm"]));
      return res.json(localAssistantReply(message, user, language));
    } catch (err) {
      console.error("assistant chat failed", err.message);
      return res.json(localAssistantReply(message, user, language));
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

  app.get("/api/student/assistant/notes", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const notes = Object.values(store.lecture_notes).filter((n) => n.user_id === user.user_id);
    return res.json({ notes });
  });

  app.post("/api/student/assistant/notes", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    const note = {
      id: crypto.randomUUID(),
      user_id: user.user_id,
      title: "Lecture notes",
      source_kind: "upload",
      filename: "lecture.pdf",
      created_at: new Date().toISOString(),
      assistant_text: "Notes scaffold saved. Full PDF extraction needs platform AI.",
      notes: { title: "Lecture notes", topics: [] },
    };
    store.lecture_notes[note.id] = note;
    writeStore(store);
    return res.status(201).json(note);
  });

  app.delete("/api/student/assistant/notes/:noteId", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    const store = ensurePlatformChannels(readStore());
    delete store.lecture_notes[req.params.noteId];
    writeStore(store);
    return res.json({ ok: true });
  });

  app.post("/api/student/assistant/speak", (req, res) => {
    const user = requireLocalStudent(req, res);
    if (!user) return;
    return res.status(501).json({ detail: "TTS not enabled on this Render service yet." });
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
