import { useEffect, useRef, useState, type FormEvent } from "react";
import { EyeOff, ShieldAlert, UserX, VolumeX } from "lucide-react";
import {
  appealCommunityCase,
  reportCommunityMessage,
  reportReasons,
  reviewCommunityCase,
  setCommunityModerationPreference,
  type CommunityModerationWarning,
  type CommunityPreferenceKind,
  type CommunityReportReason,
} from "../../../../api/communityModeration";
import { ChatDialog } from "../personalChat/ChatControls";
import { errorText, primaryButton, secondaryButton } from "../personalChat/chatUtils";
import {
  moderationError, moderationField, moderationLabel, severityBadgeLabel, severityClass,
} from "./moderationDisplay";

function useModerationAction() {
  const pendingRequest = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => pendingRequest.current?.abort(), []);

  const run = async (action: (signal: AbortSignal) => Promise<void>, success: () => void, fallback: string) => {
    if (pendingRequest.current) return;
    const request = new AbortController();
    pendingRequest.current = request;
    setPending(true);
    setError(null);
    try {
      await action(request.signal);
      if (!request.signal.aborted) success();
    } catch (reason) {
      if (!request.signal.aborted) setError(errorText(reason, fallback));
    } finally {
      pendingRequest.current = null;
      if (!request.signal.aborted) setPending(false);
    }
  };
  return { run, pending, error };
}

const preferences = [
  { kind: "block_user", title: "Block User", applied: "User blocked", Icon: UserX },
  { kind: "mute_user", title: "Mute User", applied: "User muted", Icon: VolumeX },
  { kind: "hide_message", title: "Hide Message", applied: "Message hidden", Icon: EyeOff },
] as const;

export function ReportMessageDialog({ channelSlug, messageId, authorId, close, preferenceSaved }: {
  channelSlug: string;
  messageId: string;
  authorId: string;
  close: () => void;
  preferenceSaved: () => void;
}) {
  const [reason, setReason] = useState<CommunityReportReason | "">("");
  const [description, setDescription] = useState("");
  const [reported, setReported] = useState(false);
  const [applied, setApplied] = useState<CommunityPreferenceKind[]>([]);
  const { run, pending, error } = useModerationAction();

  const report = (event: FormEvent) => {
    event.preventDefault();
    if (!reason || reported) return;
    const details = description.trim();
    void run((signal) => reportCommunityMessage({
      channel_slug: channelSlug, message_id: messageId, reason, ...(details ? { description: details } : {}),
    }, signal), () => setReported(true), "Could not submit your report. Please try again.");
  };

  return <ChatDialog title={reported ? "Report submitted" : "Report Message"} close={close} dismissible={!pending}>
    {reported ? <>
      <p role="status" className="text-sm text-[var(--sp-ink-soft)]">
        Your report was sent confidentially. You can follow its status in My Reports.
      </p>
      <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">You can also change what you see in Communities.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {preferences.map(({ kind, title, applied: label, Icon }) => {
          const saved = applied.includes(kind);
          return <button key={kind} type="button" className={`${secondaryButton} inline-flex items-center gap-1.5`}
            disabled={pending || saved} onClick={() => void run(
              (signal) => setCommunityModerationPreference({
                kind, target_id: kind === "hide_message" ? messageId : authorId, enabled: true,
              }, signal),
              () => { setApplied((current) => [...current, kind]); preferenceSaved(); },
              `Could not ${title.toLowerCase()}. Please try again.`,
            )}>
            <Icon size={15} aria-hidden="true" /> {saved ? label : title}
          </button>;
        })}
      </div>
      {error && <p role="alert" className={moderationError}>{error}</p>}
      <div className="mt-4 flex justify-end">
        <button type="button" className={primaryButton} disabled={pending} onClick={close}>Done</button>
      </div>
    </> : <form onSubmit={report}>
      <p className="mb-3 text-sm text-[var(--sp-ink-soft)]">
        Reports are confidential. The person who posted the message won't be told who reported it.
      </p>
      <label className="block text-sm font-semibold">Reason
        <select required disabled={pending} value={reason} className={moderationField}
          onChange={(event) => setReason(event.target.value as CommunityReportReason | "")}>
          <option value="">Choose a reason</option>
          {Object.entries(reportReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label className="mt-3 block text-sm font-semibold">Description (optional)
        <textarea disabled={pending} rows={3} value={description} className={moderationField}
          onChange={(event) => setDescription(event.target.value)} />
      </label>
      {error && <p role="alert" className={moderationError}>{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={secondaryButton} disabled={pending} onClick={close}>Cancel</button>
        <button type="submit" className={primaryButton} disabled={pending || !reason}>
          {pending ? "Submitting…" : "Submit Report"}
        </button>
      </div>
    </form>}
  </ChatDialog>;
}

export function ModerationWarningDialog({ warning, close, onEdit, useSuggestion, forwarding = false }: {
  warning: CommunityModerationWarning;
  close: () => void;
  onEdit: () => void;
  useSuggestion?: (rewrite: string) => void;
  forwarding?: boolean;
}) {
  const [reviewed, setReviewed] = useState(false);
  const { run, pending, error } = useModerationAction();
  const rewrite = warning.rewrite;
  return <ChatDialog title="Community moderation warning" close={close} dismissible={!pending}>
    <div className="flex items-start gap-2 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2.5">
      <ShieldAlert className="mt-0.5 shrink-0 text-[var(--sp-action)]" size={19} aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-sm font-semibold">{forwarding ? "This message wasn't forwarded." : "Your message wasn't sent."}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          <span>{moderationLabel(warning.category)}</span>
          <span className={`rounded-full px-2 py-0.5 font-semibold ${severityClass(warning.tier ?? warning.severity)}`}>
            {severityBadgeLabel(warning.tier ?? warning.severity)} severity
          </span>
          <span className="font-semibold">{warning.points} confirmed {warning.points === 1 ? "point" : "points"}</span>
        </div>
      </div>
    </div>
    <p className="mt-3 whitespace-pre-wrap break-words text-sm text-[var(--sp-ink-soft)]">{warning.explanation}</p>
    {rewrite && <div className="mt-3 rounded-xl border border-[var(--sp-line)] p-3">
      <p className="text-xs font-semibold text-[var(--sp-action)]">AI suggestion</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{rewrite}</p>
      <p className="mt-1 text-xs text-[var(--sp-ink-soft)]">
        {forwarding ? "Forwarding can't change the original. You can write a new message separately."
          : "Using this suggestion replaces the text in your draft. You'll still need to send it yourself."}
      </p>
    </div>}
    {reviewed && <p role="status" className="mt-3 text-sm text-[var(--sp-ink-soft)]">Review requested. Follow its status in My Violations.</p>}
    {error && <p role="alert" className={moderationError}>{error}</p>}
    <div className="mt-4 flex flex-wrap justify-end gap-2">
      <button type="button" className={secondaryButton} disabled={pending} onClick={close}>Cancel</button>
      <button type="button" className={secondaryButton} disabled={pending || reviewed} onClick={() => void run(
        (signal) => reviewCommunityCase(warning.case_id, signal), () => setReviewed(true),
        "Could not request a review. Please try again.",
      )}>{pending ? "Requesting…" : reviewed ? "Review Requested" : "Request Review"}</button>
      <button type="button" className={secondaryButton} disabled={pending} onClick={onEdit}>{forwarding ? "Edit Recipients" : "Edit"}</button>
      {rewrite && useSuggestion && <button type="button" className={primaryButton} disabled={pending}
        onClick={() => useSuggestion(rewrite)}>Use AI Suggestion</button>}
    </div>
  </ChatDialog>;
}

export function ModerationAppealDialog({ caseId, close, onSubmitted }: {
  caseId: string;
  close: () => void;
  onSubmitted: () => void;
}) {
  const [reason, setReason] = useState("");
  const { run, pending, error } = useModerationAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) return;
    void run((signal) => appealCommunityCase(caseId, reason.trim(), signal), onSubmitted,
      "Could not submit your appeal. Please try again.");
  };
  return <ChatDialog title="Appeal violation" close={close} dismissible={!pending}>
    <form onSubmit={submit}>
      <p className="mb-3 text-sm text-[var(--sp-ink-soft)]">Explain why you think this decision should be reconsidered.</p>
      <label className="block text-sm font-semibold">Appeal reason
        <textarea required disabled={pending} rows={4} className={moderationField}
          value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      {error && <p role="alert" className={moderationError}>{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={secondaryButton} disabled={pending} onClick={close}>Cancel</button>
        <button type="submit" className={primaryButton} disabled={pending || !reason.trim()}>
          {pending ? "Submitting…" : "Submit Appeal"}
        </button>
      </div>
    </form>
  </ChatDialog>;
}
