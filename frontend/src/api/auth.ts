import apiClient from "./client";
import { normalizeStoredUser, type StoredLoginUser } from "./authStorage";

export type LoginCredentials = {
  email: string;
  password: string;
  captcha_token?: string;
};

export type LoginResponse = StoredLoginUser & {
  name?: string;
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  session_id?: string;
};

export type StudentRegisterPayload = {
  email: string;
  password: string;
  full_name: string;
  institution: string;
  course_year: string;
  interests?: string[];
};

export type StudentRegisterResponse = {
  message: string;
  user_id: string;
  profile_id: string;
  email: string;
  name: string;
  user_type: string;
  email_verified: boolean;
};

export async function login(credentials: LoginCredentials): Promise<LoginResponse> {
  const { data } = await apiClient.post<LoginResponse>("/auth/login", {
    ...credentials,
    timezone_offset_minutes: new Date().getTimezoneOffset(),
  });
  return data;
}

export async function registerStudent(
  payload: StudentRegisterPayload,
): Promise<StudentRegisterResponse> {
  const { data } = await apiClient.post<StudentRegisterResponse>("/auth/register/student", payload);
  return data;
}

export async function logout(): Promise<void> {
  try {
    await apiClient.post("/auth/logout");
  } catch {
    // Clear local session even if the server call fails.
  }
}

export function saveUser(user: LoginResponse): void {
  const normalized = normalizeStoredUser(user);
  if (!normalized) {
    localStorage.removeItem("user");
    return;
  }
  localStorage.setItem("user", JSON.stringify(normalized));
}

export function getCurrentUser(): LoginResponse | null {
  try {
    const raw = localStorage.getItem("user");
    if (!raw) return null;
    return normalizeStoredUser(JSON.parse(raw));
  } catch {
    return null;
  }
}
