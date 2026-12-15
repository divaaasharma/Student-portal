import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Flag, Shield } from "lucide-react";
import { Link } from "react-router-dom";
import type {
  CommunityModerationHistory,
  CommunityModerationReport,
  CommunityViolation,
} from "../../../../api/communityModeration";
import { STUDENT_PATHS } from "../../routes";
import { clockTime } from "../../ui/format";
import { secondaryButton } from "../personalChat/chatUtils";
import { ModerationAppealDialog } from "./CommunityModerationDialogs";
import {
  moderationLabel,
  moderationStatusLabel,
  severityBadgeLabel,
  severityClass,
  timeRemaining,
  violationCanAppeal,
} from "./moderationDisplay";

function useTicker(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function expiryLabel(iso: string | null | undefined, now: number) {
  if (!iso) return null;
  const deadline = new Date(iso).getTime();
  if (Number.isNaN(deadline)) return null;
  const remaining = deadline - now;
  if (remaining <= 0) return "Expired";
  return `Expires in ${timeRemaining(deadline, now)}`;
}

function restrictionLabel(kind: string) {
  switch (kind) {
    case "mute": return "Muted in community";
    case "suspend": return "Community suspended";
    case "block": return "Community access blocked";
    case "review_hold": return "Temporary review hold";
    case "privileges": return "Community privileges suspended";
    default: return moderationLabel(kind);
  }
}

function ChannelLink({ slug }: { slug: string | null }) {
  if (!slug) return <span className="text-[var(--sp-ink-soft)]">All communities</span>;
  return (
    <Link className="font-semibold text-[var(--sp-action)] hover:underline" to={`${STUDENT_PATHS.community}/${slug}`}>
      #{slug}
    </Link>
  );
}

function ReportCard({ report }: { report: CommunityModerationReport }) {
  return (
    <li className="rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <ReportTitle reason={report.reason} />
        <span className="rounded-full bg-[var(--sp-action-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--sp-action-soft-ink)]">
          {moderationStatusLabel(report.status)}
        </span>
      </div>
      <p className="mt-2 text-xs text-[var(--sp-ink-soft)]">
        <ChannelLink slug={report.channel_slug} /> · {clockTime(report.created_at)}
      </p>
      {report.resolution && (
        <p className="mt-2 text-sm leading-6 text-[var(--sp-ink)]">{report.resolution}</p>
      )}
    </li>
  );
}

function ReportTitle({ reason }: { reason: string }) {
  return (
    <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--sp-ink)]">
      <Flag size={15} aria-hidden="true" className="text-[var(--sp-action)]" />
      {moderationLabel(reason)}
    </p>
  );
}

function ViolationCard({
  violation,
  now,
  onAppeal,
}: {
  violation: CommunityViolation;
  now: number;
  onAppeal: (caseId: string) => void;
}) {
  const timer = expiryLabel(violation.expires_at, now);
  const appeal = violationCanAppeal(violation);
  return (
    <li className="rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-[var(--sp-ink)]">{moderationLabel(violation.category)}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <span className={`rounded-full px-2 py-0.5 font-semibold ${severityClass(violation.severity)}`}>
              {severityBadgeLabel(violation.severity)}
            </span>
            <span className="font-semibold text-[var(--sp-ink)]">
              {violation.points} {violation.points === 1 ? "point" : "points"}
              {violation.revoked ? " · revoked" : ""}
            </span>
          </div>
        </div>
        <span className="rounded-full border border-[var(--sp-line)] px-2.5 py-0.5 text-xs font-semibold text-[var(--sp-ink-soft)]">
          {moderationStatusLabel(violation.status)}
        </span>
      </div>
      <p className="mt-2 text-xs text-[var(--sp-ink-soft)]">
        <ChannelLink slug={violation.channel_slug} /> · {clockTime(violation.created_at)}
        {timer && <> · <span className="font-medium text-[var(--sp-ink)]">{timer}</span></>}
      </p>
      {violation.resolution && (
        <p className="mt-2 text-sm leading-6 text-[var(--sp-ink)]">{violation.resolution}</p>
      )}
      {appeal && (
        <button type="button" className={`${secondaryButton} mt-3`} onClick={() => onAppeal(violation.id)}>
          Appeal
        </button>
      )}
    </li>
  );
}

export default function CommunityModerationPanel({
  view,
  history,
  loading,
  error,
  onAppealSubmitted,
}: {
  view: "reports" | "violations";
  history: CommunityModerationHistory | null;
  loading: boolean;
  error: string | null;
  onAppealSubmitted: () => void;
}) {
  const [appealCaseId, setAppealCaseId] = useState<string | null>(null);
  const restrictions = history?.restrictions ?? [];
  const ticking = view === "violations" && (
    restrictions.some((row) => row.ends_at) ||
    (history?.violations ?? []).some((row) => row.expires_at && !row.revoked)
  );
  const now = useTicker(ticking);

  const restrictionTimers = useMemo(
    () => restrictions.map((row) => ({
      row,
      label: restrictionLabel(row.kind),
      remaining: row.ends_at ? expiryLabel(row.ends_at, now) : "Until lifted",
    })),
    [restrictions, now],
  );

  const title = view === "reports" ? "My Reports" : "My Violations";
  const empty = view === "reports"
    ? "You have not submitted any confidential community reports yet."
    : "You have no confirmed community violations on record.";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
      <div className="flex items-start gap-2">
        {view === "reports"
          ? <Flag className="mt-0.5 text-[var(--sp-action)]" size={20} aria-hidden="true" />
          : <Shield className="mt-0.5 text-[var(--sp-action)]" size={20} aria-hidden="true" />}
        <div>
          <h2 className="text-base font-semibold text-[var(--sp-ink)]">{title}</h2>
          <p className="mt-1 text-sm text-[var(--sp-ink-soft)]">
            {view === "reports"
              ? "Confidential reports you filed in community rooms. Reporters are never disclosed."
              : "Confirmed strikes, rolling points, and any active restrictions on your community access."}
          </p>
        </div>
      </div>

      {view === "violations" && history && (
        <div className="mt-4 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-4 py-3">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--sp-action)]">Active points</p>
          <p className="mt-1 text-2xl font-semibold text-[var(--sp-ink)]">{history.active_points}</p>
          <p className="mt-1 text-xs text-[var(--sp-ink-soft)]">Rolling 30-day window from confirmed violations.</p>
        </div>
      )}

      {view === "violations" && restrictionTimers.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-[var(--sp-ink)]">
            <AlertTriangle size={16} aria-hidden="true" className="text-amber-600 dark:text-amber-300" />
            Active restrictions
          </p>
          <ul className="space-y-2">
            {restrictionTimers.map(({ row, label, remaining }) => (
              <li key={row.id} className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm dark:border-amber-900 dark:bg-amber-950/40">
                <p className="font-semibold text-[var(--sp-ink)]">{label}</p>
                <p className="mt-1 text-xs text-[var(--sp-ink-soft)]">
                  <ChannelLink slug={row.channel_slug} /> · {remaining}
                </p>
                {row.reason && <p className="mt-2 text-sm leading-6 text-[var(--sp-ink)]">{row.reason}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {loading && !history && <p role="status" className="mt-4 text-sm text-[var(--sp-ink-soft)]">Loading…</p>}

      {!loading && history && (view === "reports" ? history.reports : history.violations).length === 0 && (
        <p className="mt-4 rounded-xl border border-dashed border-[var(--sp-line)] bg-[var(--sp-bg)] p-4 text-sm text-[var(--sp-ink-soft)]">
          {empty}
        </p>
      )}

      {history && view === "reports" && history.reports.length > 0 && (
        <ul className="mt-4 space-y-2.5">
          {history.reports.map((report) => <ReportCard key={report.id} report={report} />)}
        </ul>
      )}

      {history && view === "violations" && history.violations.length > 0 && (
        <ul className="mt-4 space-y-2.5">
          {history.violations.map((violation) => (
            <ViolationCard key={violation.id} violation={violation} now={now} onAppeal={setAppealCaseId} />
          ))}
        </ul>
      )}

      {appealCaseId && (
        <ModerationAppealDialog
          caseId={appealCaseId}
          close={() => setAppealCaseId(null)}
          onSubmitted={() => {
            setAppealCaseId(null);
            onAppealSubmitted();
          }}
        />
      )}
    </div>
  );
}