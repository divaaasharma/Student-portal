import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { addClinicReminder, fetchResearchCompanion, fetchStudentWorkspace, type ResearchCompanionTimeline } from "../../../api/student";
import { STUDENT_PATHS } from "../routes";
import { card } from "../ui/tokens";

const field =
  "w-full min-w-0 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-base text-[var(--sp-ink)] outline-none";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function monthGrid(cursor: Date): Date[] {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7;
  const start = addDays(first, -lead);
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

function toDatetimeLocalValue(day: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}T09:00`;
}

type CalendarEvent = ResearchCompanionTimeline["events"][number];

const StudentCalendar: React.FC = () => {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [cursor, setCursor] = useState(() => new Date());
  const [selected, setSelected] = useState(() => startOfDay(new Date()));
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState(() => toDatetimeLocalValue(startOfDay(new Date())));
  const [location, setLocation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [streakDays, setStreakDays] = useState<number | null>(null);
  const [loginDays, setLoginDays] = useState<string[]>([]);
  const [notifyState, setNotifyState] = useState<NotificationPermission | "unsupported">(
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );

  const load = async () => {
    const row = await fetchResearchCompanion();
    setEvents(row.events ?? []);
  };

  useEffect(() => {
    let cancelled = false;
    fetchResearchCompanion()
      .then((row) => {
        if (!cancelled) setEvents(row.events ?? []);
      })
      .catch(() => {
        if (!cancelled) setError("The calendar could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    fetchStudentWorkspace()
      .then((workspace) => {
        setStreakDays(workspace.streak_days);
        setLoginDays(workspace.login_days ?? []);
      })
      .catch(() => setStreakDays(null));
  }, []);

  useEffect(() => {
    setWhen(toDatetimeLocalValue(selected));
  }, [selected]);

  const days = useMemo(() => monthGrid(cursor), [cursor]);
  const loginDaySet = useMemo(() => new Set(loginDays), [loginDays]);
  const monthLabel = cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  const eventsOnDay = (day: Date) =>
    events.filter((item) => sameDay(new Date(item.occurs_at), day));

  const selectedEvents = useMemo(() => eventsOnDay(selected), [events, selected]);
  const upcoming = useMemo(
    () =>
      [...events]
        .filter((item) => new Date(item.occurs_at).getTime() >= Date.now() - 60_000)
        .sort((a, b) => a.occurs_at.localeCompare(b.occurs_at))
        .slice(0, 8),
    [events],
  );

  const run = async (action: () => Promise<void>, successNotice: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(successNotice);
    } catch (err) {
      setError(errorText(err, "That reminder could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const enableNotifications = async () => {
    if (typeof Notification === "undefined") return;
    const permission = await Notification.requestPermission();
    setNotifyState(permission);
    setNotice(
      permission === "granted"
        ? "Reminders will notify you at the scheduled time while this portal is open."
        : "Browser notifications are blocked. You will still see an in-app banner before each reminder.",
    );
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--sp-ink-soft)]">
        <Link to={STUDENT_PATHS.dashboard} className="font-semibold text-[var(--sp-action)] hover:underline">
          ← Back to dashboard
        </Link>
      </p>

      <section className={`${card} p-5 sm:p-6`}>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">
          {streakDays == null ? "Day streak" : `🔥 ${streakDays} day streak`}
          {loginDays.length > 0 && <span className="ml-2 text-emerald-600">✓ Updated today</span>}
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-[var(--sp-ink)]">Your calendar</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--sp-ink-soft)]">
          Save reminders for study blocks, deadlines, clinic, or anything on your timeline. Notifications fire at the
          scheduled time when notifications are enabled.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-lg bg-[var(--sp-bg)] px-3 py-1.5 text-sm font-semibold"
              onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
            >
              Previous
            </button>
            <button
              type="button"
              className="rounded-lg bg-[var(--sp-bg)] px-3 py-1.5 text-sm font-semibold"
              onClick={() => {
                const today = new Date();
                setCursor(today);
                setSelected(startOfDay(today));
              }}
            >
              Today
            </button>
            <button
              type="button"
              className="rounded-lg bg-[var(--sp-bg)] px-3 py-1.5 text-sm font-semibold"
              onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
            >
              Next
            </button>
          </div>
          <h3 className="text-lg font-semibold text-[var(--sp-ink)]">{monthLabel}</h3>
        </div>
        <div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs font-semibold uppercase text-[var(--sp-ink-soft)]">
          {WEEKDAYS.map((day) => (
            <div key={day} className="py-1">
              {day}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {days.map((day) => {
            const inMonth = day.getMonth() === cursor.getMonth();
            const dayEvents = eventsOnDay(day);
            const active = sameDay(day, selected);
            const pad = (value: number) => String(value).padStart(2, "0");
            const dayKey = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
            const loginComplete = loginDaySet.has(dayKey);
            return (
              <button
                key={day.toISOString()}
                type="button"
                onClick={() => setSelected(startOfDay(day))}
                className={[
                  "min-h-16 rounded-xl border px-1 py-1 text-left",
                  active ? "border-[var(--sp-action)] bg-[var(--sp-action-soft)]" : "border-[var(--sp-line)] bg-[var(--sp-surface)]",
                  inMonth ? "text-[var(--sp-ink)]" : "text-[var(--sp-ink-soft)] opacity-60",
                ].join(" ")}
              >
                <span className="flex items-center justify-between text-sm font-semibold">
                  {day.getDate()}
                  {loginComplete && <span className="text-base font-bold text-emerald-600" title="Daily login completed" aria-label="Daily login completed">✓</span>}
                </span>
                {dayEvents.slice(0, 2).map((item) => (
                  <span key={item.id} className="mt-1 block truncate text-[10px] font-semibold text-[var(--sp-action)]">
                    {item.title}
                  </span>
                ))}
                {dayEvents.length > 2 && (
                  <span className="block text-[10px] text-[var(--sp-ink-soft)]">+{dayEvents.length - 2} more</span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`${card} space-y-3 p-5 sm:p-6`}>
          <h3 className="text-lg font-semibold text-[var(--sp-ink)]">
            {selected.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
          </h3>
          {selectedEvents.length === 0 && (
            <p className="text-sm text-[var(--sp-ink-soft)]">No reminders on this day yet.</p>
          )}
          <ul className="space-y-2">
            {selectedEvents.map((item) => (
              <li key={item.id} className="text-sm text-[var(--sp-ink)]">
                {item.title} · {new Date(item.occurs_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                {item.detail ? ` · ${item.detail}` : ""}
              </li>
            ))}
          </ul>
        </section>

        <section className={`${card} space-y-3 p-5 sm:p-6`}>
          <h3 className="text-lg font-semibold text-[var(--sp-ink)]">Add a reminder</h3>
          <p className="text-sm leading-6 text-[var(--sp-ink-soft)]">
            Pick a day on the grid, then save a title and time. Use the note field for ward, room, or extra context.
          </p>
          <form
            className="grid grid-cols-1 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await addClinicReminder({
                  title: title.trim(),
                  starts_at: new Date(when).toISOString(),
                  location: location.trim(),
                });
                setTitle("");
                setLocation("");
                await load();
              }, "Reminder saved. You will be notified before it starts.");
            }}
          >
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Reminder title"
              className={field}
              aria-label="Reminder title"
            />
            <input
              type="datetime-local"
              value={when}
              onChange={(event) => setWhen(event.target.value)}
              className={field}
              aria-label="Reminder time"
            />
            <input
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="Note (optional)"
              className={field}
              aria-label="Reminder note"
            />
            <button
              type="submit"
              disabled={busy || !title.trim() || !when}
              className="justify-self-start rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
            >
              Save reminder
            </button>
          </form>
          {notifyState !== "granted" && notifyState !== "unsupported" && (
            <button type="button" onClick={() => void enableNotifications()} className="text-sm font-semibold text-[var(--sp-action)]">
              Turn on browser notifications
            </button>
          )}
          {notifyState === "granted" && (
            <p className="text-sm text-[var(--sp-ink-soft)]">Browser notifications are on for this device.</p>
          )}
          <h4 className="pt-2 text-sm font-semibold text-[var(--sp-ink)]">Coming up</h4>
          <ul className="space-y-2">
            {upcoming.length === 0 && <li className="text-sm text-[var(--sp-ink-soft)]">No upcoming reminders.</li>}
            {upcoming.map((item) => (
              <li key={item.id} className="text-sm text-[var(--sp-ink)]">
                {item.title} · {new Date(item.occurs_at).toLocaleString()}
                {item.detail ? ` · ${item.detail}` : ""}
              </li>
            ))}
          </ul>
        </section>
      </div>
      {notice && (
        <p className="text-sm font-medium text-[var(--sp-action)]" role="status">
          {notice}
        </p>
      )}
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </div>
  );
};

export default StudentCalendar;
