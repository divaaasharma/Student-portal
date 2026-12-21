/**
 * End-to-end smoke test against local server.mjs (file account store).
 * Run: node e2e-portal.mjs
 */
import { spawn } from "child_process";
import WebSocket from "ws";

const PORT = Number(process.env.E2E_PORT) || 9876;
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION = "72d7934e985aff8a9b3205391b5c7d664cf37643b2055e8ae0db3ef138a9e1a8";
const COOKIE = `sp_session=${SESSION}`;
const MSG_ID = "afb80daf-3a96-4971-867d-6d597c823676";

let failed = 0;
function ok(label) {
  console.log(`  ✓ ${label}`);
}
function fail(label, detail) {
  failed += 1;
  console.error(`  ✗ ${label}${detail ? `: ${detail}` : ""}`);
}

async function waitForServer(child, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      const text = String(chunk);
      if (text.includes("listening on")) {
        child.stdout?.off("data", onData);
        resolve();
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    const timer = setInterval(() => {
      if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error("Server did not start in time"));
      }
    }, 250);
    child.on("exit", (code) => {
      clearInterval(timer);
      reject(new Error(`Server exited with code ${code}`));
    });
    const check = setInterval(async () => {
      try {
        const res = await fetch(`${BASE}/api/student-portal/health`);
        if (res.ok) {
          clearInterval(check);
          clearInterval(timer);
          child.stdout?.off("data", onData);
          resolve();
        }
      } catch {
        // retry
      }
    }, 300);
  });
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      cookie: COOKIE,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function wsTurn(text) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/student/assistant/ws`, {
      headers: { cookie: COOKIE },
    });
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error("WebSocket timeout"));
    }, 15000);
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "voice.ready") {
        ws.send(JSON.stringify({ type: "voice.turn", text, language: "en" }));
        return;
      }
      if (msg.type === "voice.processing") return;
      if (msg.type === "voice.reply") {
        clearTimeout(timer);
        ws.close();
        resolve(msg);
        return;
      }
      if (msg.type === "voice.error") {
        clearTimeout(timer);
        ws.close();
        reject(new Error(msg.detail || "voice error"));
      }
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function main() {
  console.log("E2E: unit tests");
  for (const script of ["messagePins.test.mjs", "voiceStack/voiceStack.test.mjs", "documentGrounding.test.mjs"]) {
    const child = spawn("node", [script], { cwd: new URL(".", import.meta.url).pathname, stdio: "inherit" });
    const code = await new Promise((r) => child.on("exit", r));
    if (code !== 0) {
      fail(script);
      process.exit(1);
    }
    ok(script);
  }

  console.log(`\nE2E: starting API on :${PORT} (orchestrator on)`);
  const server = spawn("node", ["server.mjs"], {
    cwd: new URL(".", import.meta.url).pathname,
    env: {
      ...process.env,
      PORT: String(PORT),
      STUDENT_VOICE_ORCHESTRATOR: "1",
      STUDENT_DATA_DIR: new URL(".data", import.meta.url).pathname,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await waitForServer(server);
    ok("server health");

    const ws0 = await api("/api/student/workspace");
    if (ws0.status !== 200) fail("workspace", ws0.status);
    else ok(`workspace (streak=${ws0.data.streak_days}, saved=${ws0.data.saved_notes})`);

    const pin = await api(`/api/student/community/messages/${MSG_ID}/pin`, { method: "POST" });
    if (pin.status !== 200 || !pin.data.saved) fail("community pin", JSON.stringify(pin.data).slice(0, 80));
    else ok("community bookmark");

    const saved = await api("/api/student/chat/saved");
    if (saved.status !== 200 || !Array.isArray(saved.data.messages)) fail("saved list");
    else if (!saved.data.messages.some((m) => m.id === MSG_ID)) fail("saved list contains pinned id");
    else ok(`saved notes (${saved.data.messages.length} items)`);

    const ws1 = await api("/api/student/workspace");
    if (ws1.data.saved_notes < 1) fail("workspace saved_notes after pin", String(ws1.data.saved_notes));
    else ok(`workspace saved_notes=${ws1.data.saved_notes}`);

    const unpin = await api(`/api/student/community/messages/${MSG_ID}/pin`, { method: "DELETE" });
    if (unpin.status !== 200) fail("community unpin", unpin.status);
    else ok("community unpin");

    const timeline = await api("/api/student/research-companion/timeline");
    if (timeline.status !== 200 || !Array.isArray(timeline.data.events)) fail("calendar timeline");
    else ok("calendar timeline API");

    const channels = await api("/api/student/community/channels/general/messages");
    if (channels.status !== 200 || !Array.isArray(channels.data.messages)) fail("channel messages");
    else ok("channel messages with saved flags");

    try {
      const reply = await wsTurn("Plan my study week");
      if (!reply.text || !String(reply.text).trim()) fail("voice WS reply empty");
      else if (!Array.isArray(reply.tools_used) || !reply.tools_used.includes("orchestrator"))
        fail("voice WS tools_used", JSON.stringify(reply.tools_used));
      else ok(`voice WS orchestrator (${reply.tools_used.join(", ")})`);
    } catch (err) {
      fail("voice WebSocket", err.message);
    }
  } finally {
    server.kill("SIGTERM");
  }

  console.log(failed ? `\nE2E FAILED (${failed} checks)` : "\nE2E PASSED");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});