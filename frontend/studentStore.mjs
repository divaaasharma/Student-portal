/**
 * Lightweight student account store for the Render portal when the
 * platform API does not yet expose /auth/register/student.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { communityDbEnabled, loadAccountDocument, saveAccountDocument } from "./communityDb.mjs";

const dataDir = process.env.STUDENT_DATA_DIR || path.join(process.cwd(), ".data");
const storePath = path.join(dataDir, "students.json");

let memory = null;
let persistChain = Promise.resolve();

function emptyStore() {
  return { users: {}, sessions: {} };
}

function normalize(data) {
  const store = data && typeof data === "object" ? data : emptyStore();
  if (!store.users) store.users = {};
  if (!store.sessions) store.sessions = {};
  return store;
}

function readFileStore() {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    if (!fs.existsSync(storePath)) return emptyStore();
    return normalize(JSON.parse(fs.readFileSync(storePath, "utf8")));
  } catch (err) {
    console.error("student file store unreadable", err.message);
    return emptyStore();
  }
}

export async function initStore() {
  if (communityDbEnabled()) {
    const saved = await loadAccountDocument();
    const fileStore = readFileStore();
    const savedUsers = saved && typeof saved === "object" ? Object.keys(saved.users || {}).length : 0;
    const fileUsers = Object.keys(fileStore.users || {}).length;
    memory = normalize(savedUsers > 0 ? saved : fileUsers > 0 ? fileStore : saved || fileStore);
    if (savedUsers === 0 && fileUsers > 0) {
      await saveAccountDocument(memory);
    }
    console.log(`student accounts: postgres (${Object.keys(memory.users).length} saved)`);
    return;
  }
  memory = readFileStore();
  console.log(`student accounts: file (${Object.keys(memory.users).length} saved)`);
}

export function readStore() {
  if (!memory) memory = emptyStore();
  return memory;
}

export function writeStore(data) {
  memory = normalize(data);
  if (communityDbEnabled()) {
    const snapshot = memory;
    persistChain = persistChain
      .catch(() => {})
      .then(() => saveAccountDocument(snapshot));
    return;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify(memory, null, 2));
}

export function flushStore() {
  return persistChain;
}

export function findUserByEmail(email) {
  const store = readStore();
  const key = String(email || "").trim().toLowerCase();
  return store.users[key] || null;
}
function findUserByUpstreamId(upstreamUserId) {
  const id = String(upstreamUserId || "").trim();
  if (!id) return null;

  const store = readStore();
  return Object.values(store.users).find(
    (user) => user.upstream_user_id === id
  ) || null;
}

/**
 * Map a verified upstream student identity to a local portal account.
 */
export function resolveStudentForUpstreamIdentity(identity) {
  const upstreamUserId = String(identity?.user_id || "").trim();
  const emailKey = String(identity?.email || "").trim().toLowerCase();

  if (!upstreamUserId || !emailKey || !emailKey.includes("@")) {
    const err = new Error("Upstream identity is incomplete.");
    err.status = 502;
    throw err;
  }

  const store = readStore();
  let user = store.users[emailKey] || findUserByUpstreamId(upstreamUserId);

  const displayName =
    String(identity?.name || identity?.full_name || "").trim() ||
    emailKey.split("@")[0];

  const profileId = String(identity?.profile_id || "").trim();

  if (user) {
    user.upstream_user_id = upstreamUserId;

    if (!user.full_name || user.full_name === user.email.split("@")[0]) {
      user.full_name = displayName;
    }

    if (profileId && !user.profile_id) {
      user.profile_id = profileId;
    }

    if (!user.auth_source) {
      user.auth_source = user.password_hash ? "local" : "upstream";
    }

    store.users[user.email] = user;
    writeStore(store);
    return user;
  }

  const userId = crypto.randomUUID();

  store.users[emailKey] = {
    user_id: userId,
    profile_id: profileId || crypto.randomUUID(),
    email: emailKey,
    password_hash: bcrypt.hashSync(
      crypto.randomBytes(32).toString("hex"),
      12
    ),
    full_name: displayName,
    institution: String(identity?.institution || "").trim(),
    course_year: String(identity?.course_year || "").trim(),
    interests: [],
    upstream_user_id: upstreamUserId,
    auth_source: "upstream",
    created_at: new Date().toISOString(),
  };

  writeStore(store);
  return store.users[emailKey];
}

export function createStudent({ email, password, full_name, institution, course_year, interests }) {
  const key = String(email || "").trim().toLowerCase();
  if (!key || !key.includes("@")) {
    const err = new Error("Valid email is required");
    err.status = 400;
    throw err;
  }
  if (!password || password.length < 12) {
    const err = new Error("Password must be 12-128 characters.");
    err.status = 400;
    throw err;
  }
  if (password.length > 128) {
    const err = new Error("Password must be 12-128 characters.");
    err.status = 400;
    throw err;
  }
  const fullName = String(full_name || "").trim();
  const school = String(institution || "").trim();
  const year = String(course_year || "").trim();
  if (!fullName || !school || !year) {
    const err = new Error("Full name, institution, and course / year are required");
    err.status = 400;
    throw err;
  }

  const store = readStore();
  if (store.users[key]) {
    const err = new Error(`Email already registered: ${key}`);
    err.status = 409;
    throw err;
  }

  const userId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  const cleanedInterests = [];
  for (const item of interests || []) {
    const text = String(item).trim();
    if (text && !cleanedInterests.includes(text)) cleanedInterests.push(text);
  }

  store.users[key] = {
    user_id: userId,
    profile_id: profileId,
    email: key,
    password_hash: bcrypt.hashSync(password, 12),
    full_name: fullName,
    institution: school,
    course_year: year,
    interests: cleanedInterests,
    created_at: new Date().toISOString(),
  };
  writeStore(store);
  return store.users[key];
}

export function authenticateStudent(email, password) {
  const user = findUserByEmail(email);
  if (!user || !bcrypt.compareSync(password || "", user.password_hash)) {
    return null;
  }
  return user;
}

export function createSession(userId) {
  const store = readStore();
  const token = crypto.randomBytes(32).toString("hex");
  store.sessions[token] = {
    user_id: userId,
    created_at: new Date().toISOString(),
  };
  writeStore(store);
  return token;
}

export function destroySession(token) {
  if (!token) return;
  const store = readStore();
  delete store.sessions[token];
  writeStore(store);
}

export function userFromSession(token) {
  if (!token) return null;
  const store = readStore();
  const session = store.sessions[token];
  if (!session) return null;
  return Object.values(store.users).find((u) => u.user_id === session.user_id) || null;
}

export function publicProfile(user) {
  return {
    id: user.user_id,
    full_name: user.full_name,
    institution: user.institution,
    course_year: user.course_year,
    interests: user.interests || [],
    is_faculty: false,
  };
}

export function loginPayload(user) {
  return {
    access_token: "",
    token_type: "bearer",
    user_id: user.user_id,
    email: user.email,
    user_type: "student",
    profile_id: user.profile_id,
    name: user.full_name,
    email_verified: true,
    email_verification_required: false,
  };
}
