import { reportReasons, type CommunityReportReason } from "../../../../api/communityModeration";

export const moderationField = "mt-1 w-full rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2 text-sm text-[var(--sp-ink)] focus:outline focus:outline-2 focus:outline-[var(--sp-action)]";
export const moderationError = "mt-2 text-sm text-red-700 dark:text-red-300";

export function moderationLabel(value: string) {
  if (Object.hasOwn(reportReasons, value)) return reportReasons[value as CommunityReportReason];
  const words = value.replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Unknown";
}

const TIER_THRESHOLDS = [20, 40, 60, 80] as const;
const TIER_NAMES = ["safe", "mild", "moderate", "severe", "critical"] as const;

export function severityTierFromScore(score: number) {
  const value = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
  const tier = TIER_NAMES[Math.min(TIER_NAMES.length - 1, TIER_THRESHOLDS.filter((bound) => value >= bound).length)];
  return tier;
}

export function severityBadgeLabel(severity: string | number) {
  if (typeof severity === "number") return moderationLabel(severityTierFromScore(severity));
  return moderationLabel(severity);
}

export function severityClass(severity: string | number) {
  const key = typeof severity === "number" ? severityTierFromScore(severity) : severity;
  switch (key.toLowerCase()) {
    case "critical":
    case "severe":
      return "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200";
    case "high":
      return "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200";
    case "moderate":
    case "medium":
      return "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200";
    case "low":
    case "minor":
      return "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200";
    default:
      return "bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]";
  }
}

const STATUS_LABELS: Record<string, string> = {
  submitted: "Submitted",
  under_review: "Under Review",
  action_taken: "Action Taken",
  resolved: "Resolved",
  dismissed: "Dismissed",
  appealed: "Appealed",
  approved: "Approved",
  false_positive: "False Positive",
};

export function moderationStatusLabel(status: string) {
  return STATUS_LABELS[status] ?? moderationLabel(status);
}

export function violationCanAppeal(violation: { status: string; revoked?: boolean }) {
  if (violation.revoked || violation.status === "appealed") return false;
  return violation.status === "action_taken" || violation.status === "resolved" || violation.status === "dismissed";
}

export function timeRemaining(deadline: number, now: number) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const clock = [hours, minutes, seconds % 60].map((part) => String(part).padStart(2, "0")).join(":");
  return days ? `${days}d ${clock}` : clock;
}
