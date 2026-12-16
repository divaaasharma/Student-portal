/**
 * Minimal LiveKit access-token JWT (HS256) without livekit-server-sdk.
 */
import crypto from "crypto";

function b64url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export function livekitConfigured() {
  return Boolean(String(process.env.LIVEKIT_API_KEY || "").trim() && String(process.env.LIVEKIT_API_SECRET || "").trim());
}

export function browserLivekitUrl() {
  const direct = String(process.env.LIVEKIT_URL || "").trim();
  if (direct.startsWith("ws://127.0.0.1") || direct.startsWith("ws://localhost") || direct.startsWith("ws://[::1]")) {
    return direct.replace("ws://localhost", "ws://127.0.0.1");
  }
  const publicUrl = String(process.env.LIVEKIT_PUBLIC_URL || "").trim();
  return publicUrl || direct;
}

export function createLivekitJoinToken({ roomName, identity, name, ttlSeconds = 7200 }) {
  const apiKey = String(process.env.LIVEKIT_API_KEY || "").trim();
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || "").trim();
  if (!apiKey || !apiSecret) {
    throw new Error("LiveKit is not configured. Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET.");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    iss: apiKey,
    sub: String(identity),
    name: String(name || identity).slice(0, 100),
    nbf: now - 10,
    exp: now + Math.min(Math.max(Number(ttlSeconds) || 7200, 60), 86400),
    video: {
      roomJoin: true,
      room: String(roomName),
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
  };
  const encoded = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = crypto.createHmac("sha256", apiSecret).update(encoded).digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${encoded}.${sig}`;
}
