export interface StoredLoginUser {
  access_token: string;
  token_type: string;
  user_id: string;
  email: string;
  user_type: string;
  profile_id?: string;
  name?: string;
  email_verified?: boolean;
  email_verification_required?: boolean;
}

/** Read bearer token from flat or legacy nested localStorage shape. */
export function getStoredAccessToken(): string | null {
  return null;
}

/** Drop any bearer token a previous bundle saved in localStorage. */
export function stripStoredAccessToken(): void {
  try {
    const raw = localStorage.getItem("user");
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    delete parsed.access_token;
    delete parsed.refresh_token;
    const nested = parsed.user;
    if (nested && typeof nested === "object") {
      delete (nested as Record<string, unknown>).access_token;
      delete (nested as Record<string, unknown>).refresh_token;
    }
    localStorage.setItem("user", JSON.stringify(parsed));
  } catch {
    localStorage.removeItem("user");
  }
}

/** Normalize flat or legacy nested auth payload into LoginResponse. */
export function normalizeStoredUser(raw: unknown): StoredLoginUser | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const nested =
    obj.user && typeof obj.user === "object"
      ? (obj.user as Record<string, unknown>)
      : undefined;
  const user_id = obj.user_id ?? nested?.user_id;
  if (typeof user_id !== "string" || !user_id.trim()) return null;
  const access_token = "";

  const verifiedRaw = obj.email_verified ?? nested?.email_verified;
  const email_verified =
    typeof verifiedRaw === "boolean"
      ? verifiedRaw
      : verifiedRaw == null
        ? undefined
        : Boolean(verifiedRaw);

  const reqRaw =
    obj.email_verification_required ?? nested?.email_verification_required;
  const email_verification_required =
    typeof reqRaw === "boolean"
      ? reqRaw
      : reqRaw == null
        ? undefined
        : Boolean(reqRaw);

  return {
    access_token,
    token_type: String(obj.token_type ?? nested?.token_type ?? "bearer"),
    user_id: String(obj.user_id ?? nested?.user_id ?? ""),
    email: String(obj.email ?? nested?.email ?? ""),
    user_type: String(obj.user_type ?? nested?.user_type ?? ""),
    profile_id: (obj.profile_id ?? nested?.profile_id) as string | undefined,
    name: (obj.name ?? nested?.name) as string | undefined,
    email_verified,
    email_verification_required,
  };
}
