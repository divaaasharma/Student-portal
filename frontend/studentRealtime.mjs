/**
 * In-process realtime for the standalone Student Portal Node server.
 *
 * - Personal chats: /api/student/messages/ws (ticket auth)
 * - Community rooms: SSE /api/student/community/channels/:slug/events
 * - Moderation: /api/student/community/moderation/ws (session cookie)
 *
 * Invalidations only — message bodies stay on REST.
 */
import crypto from "crypto";
import { WebSocketServer } from "ws";

const TICKET_TTL_MS = 60_000;
const HEARTBEAT_MS = 12_000;

const tickets = new Map(); // ticket -> { userId, expiresAt }
const dmSockets = new Map(); // userId -> Set<WebSocket>
const roomSse = new Map(); // slug -> Set<ServerResponse>
const moderationSockets = new Set(); // WebSocket

function cookieValue(req, name) {
  const raw = String(req.headers?.cookie || "");
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return "";
}

export function issueRealtimeTicket(userId) {
  const ticket = crypto.randomBytes(24).toString("hex");
  tickets.set(ticket, { userId, expiresAt: Date.now() + TICKET_TTL_MS });
  return ticket;
}

function consumeTicket(ticket) {
  const row = tickets.get(String(ticket || ""));
  tickets.delete(String(ticket || ""));
  if (!row || row.expiresAt < Date.now()) return null;
  return row.userId;
}

function trackDmSocket(userId, ws) {
  let set = dmSockets.get(userId);
  if (!set) {
    set = new Set();
    dmSockets.set(userId, set);
  }
  set.add(ws);
  ws._dkaiUserId = userId;
}

function untrackDmSocket(ws) {
  const userId = ws._dkaiUserId;
  if (!userId) return;
  const set = dmSockets.get(userId);
  if (!set) return;
  set.delete(ws);
  if (!set.size) dmSockets.delete(userId);
}

function sendJson(ws, payload) {
  if (ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    /* closed mid-send */
  }
}

export function notifyDirectChanged(memberIds, threadId) {
  const payload = { event: "dm.changed", thread_id: threadId || null };
  for (const userId of memberIds || []) {
    const set = dmSockets.get(userId);
    if (!set) continue;
    for (const ws of set) sendJson(ws, payload);
  }
}

export function notifyDirectPresence(userId, active) {
  const payload = {
    event: "dm.presence",
    user_id: userId,
    active: Boolean(active),
    last_seen_at: active ? null : new Date().toISOString(),
    presence_expires_at: active ? new Date(Date.now() + 60_000).toISOString() : null,
  };
  for (const set of dmSockets.values()) {
    for (const ws of set) sendJson(ws, payload);
  }
}

export function notifyRoomChanged(slug) {
  const set = roomSse.get(String(slug || "").toLowerCase());
  if (!set?.size) return;
  const frame = "event: room.changed\ndata: {}\n\n";
  for (const res of [...set]) {
    try {
      res.write(frame);
    } catch {
      set.delete(res);
    }
  }
}

export function notifyModerationChanged() {
  const payload = JSON.stringify({ type: "moderation.changed" });
  for (const ws of [...moderationSockets]) {
    if (ws.readyState !== 1) {
      moderationSockets.delete(ws);
      continue;
    }
    try {
      ws.send(payload);
    } catch {
      moderationSockets.delete(ws);
    }
  }
}

/** Express SSE handler for community room invalidations. */
export function attachRoomEventStream(req, res, { slug, userId }) {
  const key = String(slug || "").toLowerCase();
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "private, no-store, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 5000\n\n");
  res.write("event: room.ready\ndata: {}\n\n");

  let set = roomSse.get(key);
  if (!set) {
    set = new Set();
    roomSse.set(key, set);
  }
  set.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(": heartbeat\n\n");
    } catch {
      clearInterval(heartbeat);
    }
  }, HEARTBEAT_MS);

  const cleanup = () => {
    clearInterval(heartbeat);
    set.delete(res);
    if (!set.size) roomSse.delete(key);
  };
  req.on("close", cleanup);
  res.on("close", cleanup);
  void userId;
}

/**
 * Bind WebSocket upgrade handlers on the HTTP server.
 * Must run before http-proxy-middleware steals /api upgrades.
 */
export function attachStudentRealtime(server, { userFromSession, sessionCookie = "sp_session", readStore }) {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname === "/api/student/messages/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        const url = new URL(req.url || "/", "http://localhost");
        const userId = consumeTicket(url.searchParams.get("ticket"));
        if (!userId) {
          sendJson(ws, { event: "dm.error", detail: "Invalid or expired ticket" });
          ws.close(4401, "Invalid or expired ticket");
          return;
        }
        trackDmSocket(userId, ws);
        notifyDirectPresence(userId, true);
        sendJson(ws, { event: "dm.ready" });

        ws.on("message", (raw) => {
          let message;
          try {
            message = JSON.parse(String(raw));
          } catch {
            return;
          }
          if (message?.event !== "dm.typing" || !message.thread_id) return;
          const store = typeof readStore === "function" ? readStore() : null;
          const thread = store?.direct_threads?.[message.thread_id];
          if (!thread?.member_ids?.includes(userId)) return;
          const peerId = thread.member_ids.find((id) => id !== userId);
          if (!peerId) return;
          const payload = {
            event: "dm.typing",
            thread_id: message.thread_id,
            user_id: userId,
            active: Boolean(message.active),
          };
          const peers = dmSockets.get(peerId);
          if (!peers) return;
          for (const peer of peers) sendJson(peer, payload);
        });

        ws.on("close", () => {
          untrackDmSocket(ws);
          notifyDirectPresence(userId, false);
        });
      });
      return;
    }

    if (pathname === "/api/student/community/moderation/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        const token = cookieValue(req, sessionCookie);
        const user = typeof userFromSession === "function" ? userFromSession(token) : null;
        if (!user?.user_id) {
          ws.close(4401, "Not authenticated");
          return;
        }
        moderationSockets.add(ws);
        sendJson(ws, { type: "moderation.ready" });
        const heartbeat = setInterval(() => sendJson(ws, { type: "moderation.heartbeat" }), HEARTBEAT_MS);
        ws.on("close", () => {
          clearInterval(heartbeat);
          moderationSockets.delete(ws);
        });
      });
      return;
    }

    // Let other upgrade handlers (e.g. upstream proxy) run; do not destroy.
  });

  // Opportunistic ticket cleanup
  setInterval(() => {
    const now = Date.now();
    for (const [ticket, row] of tickets) {
      if (row.expiresAt < now) tickets.delete(ticket);
    }
  }, 30_000).unref?.();
}
