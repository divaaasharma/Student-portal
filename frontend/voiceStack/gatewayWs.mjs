/**
 * Thin WebSocket layer: audio/events in, text turns to orchestrator, spoken script out.
 * Streaming ASR/TTS and barge-in belong here later (diagram voice gateway).
 */
import { WebSocketServer } from "ws";

function sendJson(ws, payload) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function cookieValue(req, name) {
  const header = req.headers.cookie || "";
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

export function attachVoiceAssistantWs(server, { userFromSession, sessionCookie = "sp_session", onTextTurn }) {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/api/student/assistant/ws") return;

    wss.handleUpgrade(req, socket, head, (ws) => {
      const token = cookieValue(req, sessionCookie);
      const user = typeof userFromSession === "function" ? userFromSession(token) : null;
      if (!user?.user_id) {
        ws.close(4401, "Not authenticated");
        return;
      }
      sendJson(ws, { type: "voice.ready", orchestrator: true });

      ws.on("message", async (raw) => {
        let message;
        try {
          message = JSON.parse(String(raw));
        } catch {
          sendJson(ws, { type: "voice.error", detail: "Invalid JSON" });
          return;
        }
        if (message?.type === "voice.ping") {
          sendJson(ws, { type: "voice.pong" });
          return;
        }
        if (message?.type !== "voice.turn" || typeof onTextTurn !== "function") return;
        const text = String(message.text || "").trim();
        const language = String(message.language || "en").toLowerCase();
        const activeFiles = Array.isArray(message.active_files) ? message.active_files : [];
        if (!text) {
          sendJson(ws, { type: "voice.error", detail: "Missing text" });
          return;
        }
        sendJson(ws, { type: "voice.processing" });
        try {
          const reply = await onTextTurn(user, { text, language, activeFiles });
          sendJson(ws, {
            type: "voice.reply",
            text: reply.text,
            tools_used: reply.tools_used,
            transcript: text,
          });
        } catch (err) {
          sendJson(ws, { type: "voice.error", detail: err.message || "Turn failed" });
        }
      });
    });
  });
}