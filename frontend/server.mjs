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

const proxy = createProxyMiddleware({
  target: upstream,
  changeOrigin: true,
  secure: true,
  ws: true,
  cookieDomainRewrite: "",
  xfwd: true,
  // Keep /auth and /api prefixes when forwarding (do not mount with app.use('/auth', …)).
  pathFilter: ["/auth", "/auth/**", "/api", "/api/**"],
  on: {
    proxyReq(proxyReq) {
      // Production rejects browser Origin from other hosts; present as same-site to upstream.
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
  },
});

app.use(proxy);

app.use(express.static(dist, { index: false, maxAge: "1h" }));

app.get("*", (_req, res) => {
  res.sendFile(path.join(dist, "index.html"));
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Student portal listening on :${port} → ${upstream}`);
});
