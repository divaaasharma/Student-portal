export const REMINDER_LEAD_MS = 15 * 60 * 1000;
const NOTIFIED_KEY = "sp-calendar-notified";

export function reminderKey(id: string, occursAt: string): string {
  return `${id}@${occursAt}`;
}

/** True during the window from (event − lead) until one minute after start. */
export function isReminderDue(occursAt: string, now = Date.now()): boolean {
  const time = new Date(occursAt).getTime();
  if (Number.isNaN(time)) return false;
  return time - now <= REMINDER_LEAD_MS && now - time <= 60_000;
}

export function wasReminderNotified(id: string, occursAt: string): boolean {
  try {
    const raw = localStorage.getItem(NOTIFIED_KEY);
    const keys = raw ? (JSON.parse(raw) as string[]) : [];
    return keys.includes(reminderKey(id, occursAt));
  } catch {
    return false;
  }
}

export function markReminderNotified(id: string, occursAt: string): void {
  try {
    const raw = localStorage.getItem(NOTIFIED_KEY);
    const keys = raw ? (JSON.parse(raw) as string[]) : [];
    const next = [...keys.filter((key) => key !== reminderKey(id, occursAt)), reminderKey(id, occursAt)].slice(-80);
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(next));
  } catch {
    // In-app banner still works when storage is blocked.
  }
}