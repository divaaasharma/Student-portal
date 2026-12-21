/**
 * Community chat rows live in Render Postgres when DATABASE_URL is set.
 * The JSON file remains the account store; it is not the chat database.
 */
import pg from "pg";

const { Pool } = pg;

let pool;
let ready;
let storeReady;

function connectionString() {
  return (process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
}

export function communityDbEnabled() {
  return Boolean(connectionString());
}

function getPool() {
  const url = connectionString();
  if (!url) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: url,
      max: 3,
      ssl: url.includes("render.com") ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

export async function loadAccountDocument() {
  const db = getPool();
  if (!db) return null;
  if (!storeReady) {
    storeReady = db.query(`
      CREATE TABLE IF NOT EXISTS student_portal_store (
        id integer PRIMARY KEY,
        document jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  }
  await storeReady;
  const result = await db.query(
    "SELECT document FROM student_portal_store WHERE id = 1",
  );
  return result.rows[0]?.document || null;
}

export async function saveAccountDocument(document) {
  const db = getPool();
  if (!db) return false;
  await loadAccountDocument();
  await db.query(
    `INSERT INTO student_portal_store (id, document, updated_at)
     VALUES (1, $1::jsonb, now())
     ON CONFLICT (id) DO UPDATE
     SET document = EXCLUDED.document, updated_at = now()`,
    [JSON.stringify(document)],
  );
  return true;
}

export async function ensureCommunityDb() {
  const db = getPool();
  if (!db) return false;
  if (!ready) {
    ready = db.query(`
      CREATE TABLE IF NOT EXISTS student_community_messages (
        id text PRIMARY KEY,
        channel_slug text NOT NULL,
        author_id text NOT NULL,
        author_name text NOT NULL,
        author_institution text,
        author_course_year text,
        body text NOT NULL,
        client_message_id text,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `).then(() => db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS student_community_messages_client
      ON student_community_messages (channel_slug, author_id, client_message_id)
      WHERE client_message_id IS NOT NULL
    `));
  }
  await ready;
  return true;
}

export async function listCommunityMessages(slug) {
  const db = getPool();
  const result = await db.query(
    `SELECT id, channel_slug, author_id, author_name, author_institution, author_course_year, body, created_at
     FROM (
       SELECT id, channel_slug, author_id, author_name, author_institution, author_course_year, body, created_at
       FROM student_community_messages
       WHERE channel_slug = $1
       ORDER BY created_at DESC
       LIMIT 100
     ) recent
     ORDER BY created_at ASC`,
    [slug],
  );
  return result.rows.map(rowToMessage);
}

export async function insertCommunityMessage(message, clientMessageId) {
  const db = getPool();
  const author = message.author;
  if (clientMessageId) {
    const existing = await db.query(
      `SELECT id, channel_slug, author_id, author_name, author_institution, author_course_year, body, created_at
       FROM student_community_messages
       WHERE channel_slug = $1 AND author_id = $2 AND client_message_id = $3`,
      [message.channel_slug, author.id, clientMessageId],
    );
    if (existing.rows[0]) return rowToMessage(existing.rows[0]);
  }
  const result = await db.query(
    `INSERT INTO student_community_messages
      (id, channel_slug, author_id, author_name, author_institution, author_course_year, body, client_message_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, channel_slug, author_id, author_name, author_institution, author_course_year, body, created_at`,
    [
      message.id,
      message.channel_slug,
      author.id,
      author.full_name,
      author.institution || null,
      author.course_year || null,
      message.body,
      clientMessageId || null,
      message.created_at,
    ],
  );
  return rowToMessage(result.rows[0]);
}

export async function listCommunityActivityTimestamps(userId) {
  const db = getPool();
  if (!db) return [];
  await ensureCommunityDb();
  const result = await db.query(
    `SELECT created_at FROM student_community_messages WHERE author_id = $1`,
    [userId],
  );
  return result.rows.map((row) => new Date(row.created_at).toISOString());
}

export async function getCommunityMessagesByIds(ids) {
  const db = getPool();
  if (!db || !ids.length) return [];
  await ensureCommunityDb();
  const result = await db.query(
    `SELECT id, channel_slug, author_id, author_name, author_institution, author_course_year, body, created_at
     FROM student_community_messages
     WHERE id::text = ANY($1::text[])`,
    [ids],
  );
  return result.rows.map(rowToMessage);
}

export async function listCommunityActivityDayKeys(userId) {
  const db = getPool();
  if (!db) return [];
  await ensureCommunityDb();
  const result = await db.query(
    `SELECT DISTINCT ((created_at AT TIME ZONE 'UTC')::date) AS day
     FROM student_community_messages
     WHERE author_id = $1`,
    [userId],
  );
  return result.rows.map((row) => {
    const day = row.day;
    if (day instanceof Date) return day.toISOString().slice(0, 10);
    return String(day).slice(0, 10);
  });
}

function rowToMessage(row) {
  return {
    id: row.id,
    created_at: new Date(row.created_at).toISOString(),
    body: row.body,
    attachment: null,
    attachments: [],
    author: {
      id: row.author_id,
      full_name: row.author_name,
      institution: row.author_institution || "",
      course_year: row.author_course_year || "",
      interests: [],
      is_faculty: false,
    },
    topic: null,
    saved: false,
    channel_id: row.channel_slug,
    channel_slug: row.channel_slug,
    reply_to: null,
    forwarded: false,
  };
}
