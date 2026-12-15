import apiClient from "./client";

const PREFIX = "/api/student/community/moderation";
export const COMMUNITY_MODERATION_WS_PATH = `${PREFIX}/ws`;

export const reportReasons = {
  abusive_language: "Abusive language",
  bullying_harassment: "Bullying or harassment",
  hate_discrimination: "Hate or discrimination",
  sexual_harassment: "Sexual harassment",
  threatening_behavior: "Threatening behavior",
  spam_scams: "Spam or scams",
  inappropriate_media: "Inappropriate media",
  patient_privacy: "Patient privacy",
  uncomfortable: "Made me uncomfortable",
  other: "Other",
} as const;

export type CommunityReportReason = keyof typeof reportReasons;
export type CommunityPreferenceKind = "block_user" | "mute_user" | "hide_message";

type CaseSummary = {
  id: string;
  channel_slug: string | null;
  created_at: string;
  status: string;
  resolution: string | null;
};

export type CommunityModerationReport = CaseSummary & {
  case_id: string;
  reason: CommunityReportReason;
};

export type CommunityViolation = CaseSummary & {
  category: string;
  severity: number;
  points: number;
  expires_at: string | null;
  revoked?: boolean;
};

export type CommunityModerationHistory = {
  reports: CommunityModerationReport[];
  violations: CommunityViolation[];
  restrictions: {
    id: string;
    kind: string;
    channel_slug: string | null;
    starts_at: string;
    ends_at: string | null;
    reason: string | null;
  }[];
  active_points: number;
};

export type CommunityModerationWarning = {
  code: "community_moderation";
  case_id: string;
  category: string;
  severity: string | number;
  confidence?: number;
  tier?: string;
  points: number;
  explanation: string;
  rewrite: string | null;
};

export function readModerationWarning(error: unknown): CommunityModerationWarning | null {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (!detail || typeof detail !== "object") return null;
  const warning = detail as Partial<CommunityModerationWarning>;
  if (warning.code !== "community_moderation" || typeof warning.case_id !== "string" ||
    !warning.case_id || typeof warning.category !== "string" ||
    (typeof warning.severity !== "string" && typeof warning.severity !== "number") ||
    typeof warning.points !== "number" || !Number.isFinite(warning.points) ||
    typeof warning.explanation !== "string") return null;
  const confidence = typeof warning.confidence === "number" && Number.isFinite(warning.confidence)
    ? warning.confidence : undefined;
  const tier = typeof warning.tier === "string" && warning.tier.trim() ? warning.tier : undefined;
  return {
    code: "community_moderation",
    case_id: warning.case_id,
    category: warning.category,
    severity: warning.severity as string | number,
    confidence,
    tier,
    points: warning.points,
    explanation: warning.explanation,
    rewrite: typeof warning.rewrite === "string" && warning.rewrite.trim() ? warning.rewrite : null,
  };
}

export async function reportCommunityMessage(payload: {
  channel_slug: string;
  message_id: string;
  reason: CommunityReportReason;
  description?: string;
}, signal?: AbortSignal) {
  const body: Record<string, string> = {
    channel_slug: payload.channel_slug,
    message_id: payload.message_id,
    reason: payload.reason,
  };
  const description = payload.description?.trim();
  if (description) body.description = description;
  await apiClient.post(`${PREFIX}/reports`, body, { signal });
}

export async function setCommunityModerationPreference(payload: {
  kind: CommunityPreferenceKind;
  target_id: string;
  enabled: boolean;
}, signal?: AbortSignal) {
  await apiClient.put(`${PREFIX}/preferences`, payload, { signal });
}

export async function fetchCommunityModeration(signal?: AbortSignal) {
  const { data } = await apiClient.get<CommunityModerationHistory>(`${PREFIX}/me`, { signal });
  return data;
}

export async function appealCommunityCase(caseId: string, reason: string, signal?: AbortSignal) {
  await apiClient.post(`${PREFIX}/appeals`, { case_id: caseId, reason }, { signal });
}

export async function reviewCommunityCase(caseId: string, signal?: AbortSignal) {
  await apiClient.post(`${PREFIX}/cases/${encodeURIComponent(caseId)}/review`, {}, { signal });
}
