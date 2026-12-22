import React, { useEffect, useState } from "react";
import { fetchResearchCompanion, fetchStudentWorkspace } from "../../../api/student";
import { useStudentSession } from "../session";
import { isReminderDue, markReminderNotified, wasReminderNotified } from "./calendarNotify";

type DueEvent = {
  id: string;
  title: string;
  occurs_at: string;
  detail: string | null;
};

const CalendarReminderNotifier: React.FC = () => {
  const { profile } = useStudentSession();
  const [alert, setAlert] = useState<DueEvent | null>(null);
  const [streakMessage, setStreakMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    const day = new Date().toLocaleDateString("en-CA");
    const key = `sp-streak-popup:${profile.id}:${day}`;
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      // The popup can still be shown when browser storage is unavailable.
    }
    fetchStudentWorkspace()
      .then((workspace) => {
        const count = workspace.streak_days;
        setStreakMessage(
          count > 1
            ? `🔥 Daily login complete — your streak is now ${count} days!`
            : "🔥 Daily login complete — your 1-day streak has started!",
        );
        try {
          localStorage.setItem(key, "shown");
        } catch {
          // Ignore private-mode storage failures.
        }
      })
      .catch(() => {});
  }, [profile]);

  useEffect(() => {
    if (!profile) {
      setAlert(null);
      return;
    }
    let cancelled = false;

    const tick = async () => {
      try {
        const data = await fetchResearchCompanion();
        const due = (data.events ?? [])
          .filter((item) => isReminderDue(item.occurs_at))
          .sort((a, b) => a.occurs_at.localeCompare(b.occurs_at))[0];
        if (cancelled) return;
        setAlert(due ?? null);
        if (!due || wasReminderNotified(due.id, due.occurs_at)) return;
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          const when = new Date(due.occurs_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
          new Notification("Calendar reminder", {
            body: `${due.title} at ${when}${due.detail ? ` · ${due.detail}` : ""}`,
          });
          markReminderNotified(due.id, due.occurs_at);
        }
      } catch {
        if (!cancelled) setAlert(null);
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [profile]);

  if (!alert && !streakMessage) return null;
  const when = alert ? new Date(alert.occurs_at).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) : "";

  return (
    <div className="flex items-center justify-between gap-3 bg-[var(--sp-action)] px-4 py-2 text-sm font-semibold text-[var(--sp-action-ink)]" role="status">
      <span>
        {alert ? `Reminder: ${alert.title} · ${when}${alert.detail ? ` · ${alert.detail}` : ""}` : streakMessage}
      </span>
      {streakMessage && !alert && (
        <button type="button" className="shrink-0 rounded px-2 py-1 hover:bg-white/15" onClick={() => setStreakMessage(null)} aria-label="Dismiss streak notification">
          Dismiss
        </button>
      )}
    </div>
  );
};

export default CalendarReminderNotifier;
