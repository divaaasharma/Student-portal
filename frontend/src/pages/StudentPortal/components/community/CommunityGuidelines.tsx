import React from "react";
import { AlertTriangle, BookOpen, CheckCircle2, Lock, Scale, ShieldAlert } from "lucide-react";
import { ChatDialog } from "../personalChat/ChatControls";
import { primaryButton, secondaryButton } from "../personalChat/chatUtils";

const GUIDELINES_STORAGE_PREFIX = "dkai:community-guidelines:v1";

export function guidelinesStorageKey(userId: string) {
  return `${GUIDELINES_STORAGE_PREFIX}:${userId}`;
}

export function hasAcceptedCommunityGuidelines(userId: string | null | undefined): boolean {
  if (!userId || typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(guidelinesStorageKey(userId)) === "accepted";
  } catch {
    return true;
  }
}

export function markCommunityGuidelinesAccepted(userId: string | null | undefined): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(guidelinesStorageKey(userId), "accepted");
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

const VIOLATION_CATEGORIES = [
  {
    title: "Abusive Language & Profanity",
    summary: "Insults, slurs, name-calling, or degrading remarks directed at students, faculty, or staff.",
  },
  {
    title: "Bullying, Harassment & Sexual Harassment",
    summary: "Targeted intimidation, repeated unwanted contact, mocking, or sexually explicit/unwelcome remarks.",
  },
  {
    title: "Hate Speech & Discrimination",
    summary: "Attacks or demeaning content based on race, religion, caste, gender, sexual orientation, nationality, or disability.",
  },
  {
    title: "Threatening Behavior & Blackmail",
    summary: "Threats of harm, coercion, extortion, or pressuring peers to share accounts, answers, or private material.",
  },
  {
    title: "Patient Privacy (PHI) & Personal Privacy",
    summary: "Sharing identifiable patient data, clinical photos with identifiers, or another user's private contact details without consent.",
  },
  {
    title: "Spam, Scams & Inappropriate Media",
    summary: "Unsolicited promotions, phishing links, exam-leak scams, or graphic/NSFW media unrelated to clinical education.",
  },
] as const;

const POINT_TIERS = [
  { tier: "Mild", points: "1 pt", action: "Warning or rewrite suggestion before publishing" },
  { tier: "Moderate", points: "3 pts", action: "Case review and temporary room mute (60 min)" },
  { tier: "Severe", points: "5 pts", action: "Extended mute (24 hours) or restricted posting" },
  { tier: "Critical", points: "10 pts", action: "Immediate review hold or community suspension (7 days)" },
] as const;

export const CommunityGuidelinesModal: React.FC<{
  onAccept: () => void;
  onViewAll: () => void;
}> = ({ onAccept, onViewAll }) => {
  return (
    <ChatDialog title="General Community Guidelines" close={onAccept}>
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] p-3">
          <ShieldAlert size={20} className="mt-0.5 shrink-0 text-[var(--sp-action)]" aria-hidden="true" />
          <p className="text-sm leading-6 text-[var(--sp-ink)]">
            Welcome to <strong>#Student Lounge</strong>. To keep medical discussions respectful and safe, messages and uploads are screened against our violation policy.
          </p>
        </div>

        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--sp-ink-soft)]">
            What counts as a violation
          </h3>
          <ul className="mt-2 space-y-2">
            {VIOLATION_CATEGORIES.slice(0, 4).map((item) => (
              <li
                key={item.title}
                className="rounded-lg border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2"
              >
                <p className="text-sm font-semibold text-[var(--sp-ink)]">{item.title}</p>
                <p className="mt-0.5 text-xs leading-5 text-[var(--sp-ink-soft)]">{item.summary}</p>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs leading-5 text-[var(--sp-ink-soft)]">
          Violations carry <strong>1–10 points</strong> (active for 30 days) and can result in warnings, mutes, or suspension. You can preview the complete policy, point tiers, and appeal process anytime in the <strong>Guidelines</strong> tab.
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button type="button" className={secondaryButton} onClick={onViewAll}>
            Preview Full Guidelines
          </button>
          <button type="button" className={primaryButton} onClick={onAccept}>
            I Understand &amp; Agree
          </button>
        </div>
      </div>
    </ChatDialog>
  );
};

export const CommunityGuidelinesView: React.FC = () => {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-surface)] p-5">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]">
              <BookOpen size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-[var(--sp-ink)]">
                Community Violation Guidelines
              </h2>
              <p className="mt-1 text-sm leading-6 text-[var(--sp-ink-soft)]">
                Standards for respectful academic collaboration across General Student Lounge, Study Specialties, and Study Groups.
              </p>
            </div>
          </div>
        </header>

        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--sp-ink)]">
            <AlertTriangle size={16} className="text-[var(--sp-action)]" aria-hidden="true" />
            What Comes Under a Violation
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {VIOLATION_CATEGORIES.map((item) => (
              <div
                key={item.title}
                className="rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] p-4"
              >
                <p className="text-sm font-semibold text-[var(--sp-ink)]">{item.title}</p>
                <p className="mt-1.5 text-xs leading-5 text-[var(--sp-ink-soft)]">{item.summary}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--sp-ink)]">
            <Scale size={16} className="text-[var(--sp-action)]" aria-hidden="true" />
            Violation Points &amp; Enforcement Actions
          </h3>
          <div className="overflow-hidden rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)]">
            <ul className="divide-y divide-[var(--sp-line)]">
              {POINT_TIERS.map((row) => (
                <li key={row.tier} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-full bg-[var(--sp-action-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--sp-action-soft-ink)]">
                      {row.tier}
                    </span>
                    <span className="text-sm font-semibold text-[var(--sp-ink)]">{row.points}</span>
                  </div>
                  <p className="text-xs text-[var(--sp-ink-soft)] sm:text-sm">{row.action}</p>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-xs leading-5 text-[var(--sp-ink-soft)]">
            Active violation points expire automatically after <strong>30 days</strong> unless further violations occur.
          </p>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-[var(--sp-ink)]">
              <Lock size={15} className="text-[var(--sp-action)]" aria-hidden="true" />
              Confidential Reporting
            </p>
            <p className="mt-1.5 text-xs leading-5 text-[var(--sp-ink-soft)]">
              Use the message menu to report violations. Reporters are never disclosed to the author, and you can track case status and moderator actions under <strong>My Reports</strong>.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-[var(--sp-ink)]">
              <CheckCircle2 size={15} className="text-[var(--sp-action)]" aria-hidden="true" />
              Reviews &amp; Appeals
            </p>
            <p className="mt-1.5 text-xs leading-5 text-[var(--sp-ink-soft)]">
              If your message is flagged or actioned, you can inspect the case and submit an appeal under <strong>My Violations</strong> for independent moderator review.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};
