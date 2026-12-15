/**
 * Production server for Render: serve the Vite build and proxy API/auth
 * same-origin so cookie sessions work across the student portal URL.
 */
import express from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(__dirname, "build");
const port = Number(process.env.PORT) || 3000;
const upstream = (process.env.API_UPSTREAM || "https://health.dkaitech.com").replace(/\/$/, "");
const upstreamHost = new URL(upstream).host;

const app = express();

function makeProxy(mountPrefix) {
  return createProxyMiddleware({
    target: upstream,
    changeOrigin: true,
    secure: true,
    ws: mountPrefix === "/api",
    cookieDomainRewrite: "",
    xfwd: true,
    // Express strips the mount path; put it back so upstream sees /auth/... or /api/...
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
app.use("/api", makeProxy("/api"));

app.use(express.static(dist, { index: false, maxAge: "1h" }));

app.get("*", (_req, res) => {
  res.sendFile(path.join(dist, "index.html"));
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Student portal listening on :${port} → ${upstream}`);
});
