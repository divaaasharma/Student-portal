/** Per-user saved study notes (bookmark), separate from message rows. */

export const MAX_PINS_PER_USER = 200;

export function ensureMessagePins(store) {
  if (!store.message_pins) store.message_pins = {};
  return store.message_pins;
}

function ensurePinSnapshots(store) {
  if (!store.message_pin_snapshots) store.message_pin_snapshots = {};
  return store.message_pin_snapshots;
}

export function sanitizeMessageId(messageId) {
  const id = String(messageId || "").trim();
  if (!id || id.length > 80) return null;
  return id;
}

export function pinnedIdSet(store, userId) {
  return new Set(ensureMessagePins(store)[userId] || []);
}

export function pinCount(store, userId) {
  return (ensureMessagePins(store)[userId] || []).length;
}

/** Trim stored copy so the account blob stays small (attachments stay in chat DB). */
export function snapshotForPin(message) {
  if (!message || typeof message !== "object") return null;
  return {
    id: message.id,
    created_at: message.created_at ?? null,
    body: message.body ?? (message.attachments?.length ? "(attachment)" : null),
    author: message.author ?? null,
    topic: message.topic ?? null,
    channel_slug: message.channel_slug ?? null,
    channel_id: message.channel_id ?? null,
    attachment: message.attachment ? { kind: message.attachment.kind || "file" } : null,
    attachments: [],
    saved: true,
  };
}

export function unavailablePinStub(messageId) {
  return {
    id: messageId,
    created_at: null,
    body: "This message is no longer available. You can remove this saved note.",
    author: null,
    topic: null,
    channel_slug: null,
    channel_id: null,
    attachment: null,
    attachments: [],
    saved: true,
  };
}

export function setMessagePinned(store, userId, messageId, pinned, snapshot = null) {
  const id = sanitizeMessageId(messageId);
  if (!id) return { ok: false, reason: "invalid_id" };
  const pins = ensureMessagePins(store);
  const next = new Set(pins[userId] || []);
  if (pinned) {
    if (!next.has(id) && next.size >= MAX_PINS_PER_USER) {
      return { ok: false, reason: "limit" };
    }
    next.add(id);
  } else {
    next.delete(id);
  }
  pins[userId] = [...next];
  const snapshots = ensurePinSnapshots(store);
  const compact = snapshot ? snapshotForPin(snapshot) : null;
  if (pinned && compact) {
    snapshots[userId] = { ...(snapshots[userId] || {}), [id]: compact };
  } else if (!pinned && snapshots[userId]) {
    delete snapshots[userId][id];
  }
  return { ok: true };
}

export function findMessageById(store, messageId) {
  const id = sanitizeMessageId(messageId);
  if (!id) return null;
  for (const [slug, messages] of Object.entries(store.channel_messages || {})) {
    const row = (messages || []).find((m) => m.id === id);
    if (row) {
      return {
        ...row,
        channel_slug: row.channel_slug || slug,
        channel_id: row.channel_id ?? null,
      };
    }
  }
  for (const messages of Object.values(store.direct_messages || {})) {
    const row = (messages || []).find((m) => m.id === id);
    if (row) return { ...row, channel_slug: null, channel_id: null };
  }
  const legacy = store.chat_messages?.[id];
  if (legacy) {
    return {
      ...legacy,
      author: legacy.author || {
        id: legacy.author_id,
        full_name: "",
        institution: "",
        course_year: "",
        interests: [],
      },
      channel_slug: legacy.channel_slug ?? null,
      channel_id: legacy.channel_id ?? null,
    };
  }
  return null;
}

export function withSavedFlags(store, userId, messages) {
  const pinned = pinnedIdSet(store, userId);
  return (messages || []).map((row) => ({
    ...row,
    saved: pinned.has(row.id),
  }));
}

/** Move legacy chat_messages.saved=true into message_pins (no snapshot side effects elsewhere). */
export function migrateLegacyChatPins(store, userId) {
  let changed = false;
  for (const message of Object.values(store.chat_messages || {})) {
    if (!message?.saved || message.author_id !== userId) continue;
    const id = sanitizeMessageId(message.id);
    if (!id) continue;
    if (!pinnedIdSet(store, userId).has(id)) {
      const result = setMessagePinned(store, userId, id, true, message);
      if (result.ok) changed = true;
    }
  }
  return changed;
}

export function collectPinnedMessages(store, userId, { includeUnavailable = true } = {}) {
  migrateLegacyChatPins(store, userId);
  const pinned = pinnedIdSet(store, userId);
  const rows = new Map();
  for (const id of pinned) {
    let message = findMessageById(store, id);
    if (!message) message = store.message_pin_snapshots?.[userId]?.[id] || null;
    if (message) rows.set(id, { ...message, saved: true });
    else if (includeUnavailable) rows.set(id, unavailablePinStub(id));
  }
  return [...rows.values()].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
}

export function pruneUnavailablePins(store, userId) {
  const pinned = [...pinnedIdSet(store, userId)];
  let changed = false;
  for (const id of pinned) {
    if (findMessageById(store, id)) continue;
    if (store.message_pin_snapshots?.[userId]?.[id]) continue;
    setMessagePinned(store, userId, id, false);
    changed = true;
  }
  return changed;
}