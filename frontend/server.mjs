/**
 * Production server for Render: serve the Vite build, handle student
 * register/login + /api/student/* locally, proxy remaining /auth + /api
 * to the platform upstream when needed.
 */
import express from "express";
import cookieParser from "cookie-parser";
import { createProxyMiddleware } from "http-proxy-middleware";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  authenticateStudent,
  createSession,
  createStudent,
  destroySession,
  flushStore,
  initStore,
  loginPayload,
  recordStudentLogin,
  readStore,
  userFromSession,
} from "./studentStore.mjs";
import { attachVoiceOrchestratorWs, mountStudentApiRoutes } from "./studentApiRoutes.mjs";
import { attachStudentRealtime } from "./studentRealtime.mjs";
import { AVA_TTS_VOICE, resolveElevenLabsVoice } from "./avaPersona.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Load local env files when keys are not already set (local `npm run api`). */
function loadLocalEnv() {
  // The repository keeps shared API credentials at its root, while allowing
  // frontend/.env to override them for this standalone service.
  const envPaths = [path.join(__dirname, ".env"), path.join(__dirname, "..", ".env")];
  for (const envPath of envPaths) {
    if (!existsSync(envPath)) continue;
    for (const raw of readFileSync(envPath, "utf8").split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  }
}
loadLocalEnv();

const dist = path.join(__dirname, "build");
const port = Number(process.env.PORT) || 3000;
const upstream = (process.env.API_UPSTREAM || "https://health.dkaitech.com").replace(/\/$/, "");
const upstreamHost = new URL(upstream).host;
const SESSION_COOKIE = "sp_session";

const app = express();
app.use(cookieParser());

app.get("/api/student-portal/health", (_req, res) => {
  const eleven = Boolean((process.env.ELEVENLABS_API_KEY || "").trim());
  const openai = Boolean((process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim());
  res.json({
    ok: true,
    service: "dkai-student-portal",
    student_api: "local",
    accounts: process.env.DATABASE_URL || process.env.POSTGRES_URL ? "postgres" : "file",
    tts: {
      elevenlabs: eleven,
      openai,
      preferred: eleven ? "elevenlabs" : openai ? "openai" : "browser",
      voice_name: eleven ? resolveElevenLabsVoice().name : AVA_TTS_VOICE,
    },
    stt: {
      whisper: openai,
      model: (process.env.WHISPER_MODEL || "whisper-1").trim(),
      preferred: openai ? "openai-whisper" : "unavailable",
    },
    realtime: {
      direct_ws: "/api/student/messages/ws",
      community_sse: "/api/student/community/channels/:slug/events",
      moderation_ws: "/api/student/community/moderation/ws",
    },
    upstream,
  });
});

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 1000 * 60 * 60 * 24 * 30,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

async function forwardJson(req, res, upstreamPath) {
  try {
    const response = await fetch(`${upstream}${upstreamPath}`, {
      method: req.method,
      headers: {
        "content-type": "application/json",
        origin: upstream,
        referer: `${upstream}/`,
        host: upstreamHost,
        cookie: req.headers.cookie || "",
      },
      body: ["GET", "HEAD"].includes(req.method) ? undefined : JSON.stringify(req.body ?? {}),
    });
    const text = await response.text();
    const setCookie = response.headers.getSetCookie?.() || [];
    for (const cookie of setCookie) {
      res.append(
        "set-cookie",
        cookie
          .replace(/;\s*Domain=[^;]*/gi, "")
          .replace(/;\s*SameSite=[^;]*/gi, "; SameSite=Lax"),
      );
    }
    res.status(response.status);
    const type = response.headers.get("content-type");
    if (type) res.setHeader("content-type", type);
    res.send(text);
  } catch (err) {
    console.error("upstream forward failed", upstreamPath, err.message);
    res.status(502).json({ detail: "Upstream API unavailable." });
  }
}

app.post("/auth/register/student", express.json({ limit: "1mb" }), async (req, res) => {
  try {
    const body = req.body || {};
    const user = createStudent({
      email: body.email,
      password: body.password,
      full_name: body.full_name,
      institution: body.institution,
      course_year: body.course_year,
      interests: body.interests,
    });
    await flushStore();
    res.status(201).json({
      message: "Student registered successfully. You can sign in now.",
      user_id: user.user_id,
      profile_id: user.profile_id,
      email: user.email,
      name: user.full_name,
      user_type: "student",
      email_verified: true,
    });
  } catch (err) {
    if (!err.status) console.error("student register failed", err.message);
    res.status(err.status || 500).json({
      detail: err.status ? err.message : "Could not save the student account.",
    });
  }
});

app.post("/auth/login", express.json({ limit: "1mb" }), async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const local = authenticateStudent(email, password);
  if (local) {
    recordStudentLogin(local, req.body?.timezone_offset_minutes);
    const token = createSession(local.user_id);
    try {
      await flushStore();
    } catch (err) {
      console.error("student session save failed", err.message);
      return res.status(503).json({ detail: "Account database is unavailable. Try again." });
    }
    setSessionCookie(res, token);
    return res.json(loginPayload(local));
  }
  return forwardJson(req, res, "/auth/login");
});

app.post("/auth/logout", express.json({ limit: "1mb" }), async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) {
    destroySession(token);
    try {
      await flushStore();
    } catch (err) {
      console.error("student session save failed", err.message);
    }
    clearSessionCookie(res);
    return res.json({ ok: true });
  }
  return forwardJson(req, res, "/auth/logout");
});

app.get("/auth/me", express.json({ limit: "1mb" }), (req, res, next) => {
  const user = userFromSession(req.cookies?.[SESSION_COOKIE]);
  if (user) {
    return res.json(loginPayload(user));
  }
  return next();
});

// Local student APIs (platform upstream does not expose /api/student/* yet).
// Skip JSON parsing for multipart uploads (analyser / chat attachments).
app.use("/api/student", (req, res, next) => {
  const type = String(req.headers["content-type"] || "");
  if (type.includes("multipart/form-data")) return next();
  return express.json({ limit: "12mb" })(req, res, next);
});
mountStudentApiRoutes(app);

function makeProxy(mountPrefix) {
  return createProxyMiddleware({
    target: upstream,
    changeOrigin: true,
    secure: true,
    // Student realtime WebSockets are handled locally. Do not let the upstream
    // proxy steal /api/student/*/ws upgrades (that produced the 404 / 200 errors).
    ws: false,
    cookieDomainRewrite: "",
    xfwd: true,
    pathRewrite: (reqPath) => `${mountPrefix}${reqPath}`,
    on: {
      proxyReq(proxyReq) {
        proxyReq.setHeader("origin", upstream);
        proxyReq.setHeader("referer", `${upstream}/`);
        proxyReq.setHeader("host", upstreamHost);
      },
      proxyRes(proxyRes) {
        const cookies = proxyRes.headers["set-cookie"];
        if (!cookies) return;
        proxyRes.headers["set-cookie"] = cookies.map((cookie) =>
          cookie
            .replace(/;\s*Domain=[^;]*/gi, "")
            .replace(/;\s*Secure/gi, "; Secure")
            .replace(/;\s*SameSite=[^;]*/gi, "; SameSite=Lax"),
        );
      },
      error(err, _req, res) {
        console.error("proxy error", mountPrefix, err.message);
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
        }
        res.end(JSON.stringify({ detail: "Upstream API unavailable." }));
      },
    },
  });
}

app.use("/auth", makeProxy("/auth"));
const apiProxy = makeProxy("/api");
// Do not proxy /api/student — already handled above. Other /api/* still upstream.
app.use("/api", (req, res, next) => {
  if (req.path === "/student" || req.path.startsWith("/student/")) {
    return res.status(404).json({ detail: "Student API route not found." });
  }
  return apiProxy(req, res, next);
});

app.use(
  express.static(dist, {
    index: false,
    maxAge: "1h",
    setHeaders(res, filePath) {
      if (filePath.endsWith(".wasm")) {
        res.setHeader("Content-Type", "application/wasm");
      }
    },
  }),
);

// Never SPA-fallback binary/static asset paths (Draco, GLBs, etc.) — missing
// files must 404 so Three.js can fail clearly instead of parsing index.html.
app.get("*", (req, res) => {
  const p = req.path || "";
  if (
    p.startsWith("/models/") ||
    p.startsWith("/draco/") ||
    p.startsWith("/assets/") ||
    /\.(glb|gltf|wasm|bin|png|jpg|jpeg|webp|svg|ico|map|css|js)$/i.test(p)
  ) {
    return res.status(404).type("text/plain").send("Not found");
  }
  return res.sendFile(path.join(dist, "index.html"));
});

initStore()
  .then(() => {
    const server = app.listen(port, "0.0.0.0", () => {
      console.log(`Student portal listening on :${port} (local /api/student) → ${upstream}`);
    });
    server.on("error", (err) => {
      if (err?.code === "EADDRINUSE") {
        console.error(
          `Port ${port} is already in use (another API is probably still running).`,
        );
        console.error("From frontend/: npm run dev:stop");
        console.error(`Or use another port: PORT=8001 npm run api  (and set REACT_APP_API_PROXY=http://127.0.0.1:8001 for Vite)`);
        process.exit(1);
      }
      console.error("server listen failed", err);
      process.exit(1);
    });
    attachStudentRealtime(server, {
      sessionCookie: SESSION_COOKIE,
      userFromSession,
      readStore,
    });
    attachVoiceOrchestratorWs(server);
  })
  .catch((err) => {
    console.error("student account database failed to open", err.message);
    process.exit(1);
  });
