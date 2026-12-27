/**
 * Bridge upstream DKAI Health platform login to local sp_session cookies.
 * Never mints a session from HTTP status alone ΓÇö confirms identity via /auth/me.
 */
import { loginPayload, resolveStudentForUpstreamIdentity } from "./studentStore.mjs";

export function normalizeLoginEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function cookieHeaderFromSetCookies(setCookies) {
  const pairs = [];
  for (const line of setCookies || []) {
    const part = String(line).split(";")[0].trim();
    if (part) pairs.push(part);
  }
  return pairs.join("; ");
}

export function rewriteUpstreamSetCookies(setCookies) {
  const rewritten = [];
  for (const cookie of setCookies || []) {
    rewritten.push(
      String(cookie)
        .replace(/;\s*Domain=[^;]*/gi, "")
        .replace(/;\s*SameSite=[^;]*/gi, "; SameSite=Lax"),
    );
  }
  return rewritten;
}

function parseJsonBody(text, contentType) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  const type = String(contentType || "").toLowerCase();
  if (type && !type.includes("json") && trimmed[0] !== "{" && trimmed[0] !== "[") {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

export function parseUpstreamStudentIdentity(body) {
  if (!body || typeof body !== "object") return null;
  const userId = String(body.user_id || body.id || "").trim();
  const email = normalizeLoginEmail(body.email);
  const userType = String(body.user_type || "").trim().toLowerCase();
  if (!userId || !email) return null;
  return {
    user_id: userId,
    email,
    user_type: userType,
    profile_id: String(body.profile_id || "").trim(),
    name: String(body.name || body.full_name || "").trim(),
    institution: String(body.institution || "").trim(),
    course_year: String(body.course_year || "").trim(),
  };
}

export function identityMatchesLoginEmail(identity, email) {
  return normalizeLoginEmail(identity?.email) === normalizeLoginEmail(email);
}

function upstreamFetchHeaders(upstream, upstreamHost, extra = {}) {
  return {
    origin: upstream,
    referer: `${upstream}/`,
    host: upstreamHost,
    accept: "application/json",
    ...extra,
  };
}

/**
 * @returns {Promise<
 *   | { kind: "success", user: object, loginJson: object, upstreamSetCookies: string[] }
 *   | { kind: "proxy", status: number, text: string, contentType: string | null, setCookies: string[] }
 * >}
 */
export async function bridgeUpstreamStudentLogin(req, { upstream, upstreamHost }) {
  const email = normalizeLoginEmail(req.body?.email);
  const loginBody = { ...(req.body || {}), email };

  let loginResponse;
  try {
    loginResponse = await fetch(`${upstream}/auth/login`, {
      method: "POST",
      headers: upstreamFetchHeaders(upstream, upstreamHost, {
        "content-type": "application/json",
      }),
      body: JSON.stringify(loginBody),
    });
  } catch (err) {
    console.error("upstream login unreachable", err.message);
    return {
      kind: "proxy",
      status: 502,
      text: JSON.stringify({ detail: "Upstream API unavailable." }),
      contentType: "application/json; charset=utf-8",
      setCookies: [],
    };
  }

  const loginText = await loginResponse.text();
  const loginContentType = loginResponse.headers.get("content-type");
  const setCookies = loginResponse.headers.getSetCookie?.() || [];
  const rewrittenCookies = rewriteUpstreamSetCookies(setCookies);

  if (!loginResponse.ok) {
    return {
      kind: "proxy",
      status: loginResponse.status,
      text: loginText,
      contentType: loginContentType,
      setCookies: rewrittenCookies,
    };
  }

  if (!setCookies.length) {
    return {
      kind: "proxy",
      status: 401,
      text: JSON.stringify({ detail: "Invalid credentials." }),
      contentType: "application/json; charset=utf-8",
      setCookies: rewrittenCookies,
    };
  }

  const cookieHeader = cookieHeaderFromSetCookies(setCookies);
  let meResponse;
  try {
    meResponse = await fetch(`${upstream}/auth/me`, {
      method: "GET",
      headers: upstreamFetchHeaders(upstream, upstreamHost, { cookie: cookieHeader }),
    });
  } catch (err) {
    console.error("upstream auth/me unreachable", err.message);
    return {
      kind: "proxy",
      status: 502,
      text: JSON.stringify({ detail: "Upstream API unavailable." }),
      contentType: "application/json; charset=utf-8",
      setCookies: rewrittenCookies,
    };
  }

  const meText = await meResponse.text();
  const meJson = parseJsonBody(meText, meResponse.headers.get("content-type"));
  const identity = parseUpstreamStudentIdentity(meJson);

  if (!meResponse.ok || !identity) {
    return {
      kind: "proxy",
      status: 401,
      text: JSON.stringify({ detail: "Invalid credentials." }),
      contentType: "application/json; charset=utf-8",
      setCookies: rewrittenCookies,
    };
  }

  if (String(identity.user_type || "").trim() && identity.user_type !== "student") {
    return {
      kind: "proxy",
      status: 403,
      text: JSON.stringify({ detail: "This portal is for student accounts only." }),
      contentType: "application/json; charset=utf-8",
      setCookies: rewrittenCookies,
    };
  }

  if (!identityMatchesLoginEmail(identity, email)) {
    return {
      kind: "proxy",
      status: 401,
      text: JSON.stringify({ detail: "Invalid credentials." }),
      contentType: "application/json; charset=utf-8",
      setCookies: rewrittenCookies,
    };
  }

  const localUser = resolveStudentForUpstreamIdentity(identity);
  return {
    kind: "success",
    user: localUser,
    loginJson: loginPayload(localUser),
    upstreamSetCookies: rewrittenCookies,
  };
}

export function sendProxyLoginResult(res, result) {
  for (const cookie of result.setCookies || []) {
    res.append("set-cookie", cookie);
  }
  res.status(result.status);
  if (result.contentType) res.setHeader("content-type", result.contentType);
  res.send(result.text);
}
