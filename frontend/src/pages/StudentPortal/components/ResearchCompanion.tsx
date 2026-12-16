import React, { useEffect, useState } from "react";
import {
  addClinicReminder,
  fetchResearchCompanion,
  saveResearchPlan,
  type ResearchCompanionTimeline,
} from "../../../api/student";
import { card } from "../ui/tokens";

const field =
  "w-full min-w-0 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-base text-[var(--sp-ink)] outline-none";

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

const ResearchCompanion: React.FC = () => {
  const [data, setData] = useState<ResearchCompanionTimeline | null>(null);
  const [specialty, setSpecialty] = useState("");
  const [cadence, setCadence] = useState(7);
  const [voice, setVoice] = useState(false);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [location, setLocation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => setData(await fetchResearchCompanion());

  useEffect(() => {
    let cancelled = false;
    fetchResearchCompanion()
      .then((row) => {
        if (cancelled) return;
        setData(row);
        if (row.plan) {
          setSpecialty(row.plan.specialty || "");
          setCadence(row.plan.cadence_days || 7);
          setVoice(Boolean(row.plan.voice_opt_in));
        }
      })
      .catch(() => {
        if (!cancelled) setError("The research schedule could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const run = async (action: () => Promise<void>, successNotice?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (successNotice) setNotice(successNotice);
    } catch (err) {
      setError(errorText(err, "That update could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const report = data?.latest_report;

  return (
    <section className={`${card} space-y-4 p-5 sm:p-6`}>
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Scheduled research</p>
      <h2 className="text-2xl font-semibold text-[var(--sp-ink)]">Specialty reports and clinic timeline</h2>
      <p className="max-w-2xl text-sm leading-6 text-[var(--sp-ink-soft)]">
        Reports repeat claims you already checked. Nothing runs until you approve the schedule. Voice is optional and the recording is not kept.
      </p>
      <form
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await saveResearchPlan({ specialty: specialty.trim(), cadence_days: cadence, voice_opt_in: voice, approved: true });
            await load();
          }, "Schedule saved. You’ll get specialty reports on this cadence.");
        }}
      >
        <label>
          <span className="text-sm font-semibold text-[var(--sp-ink)]">Specialty</span>
          <input value={specialty} onChange={(event) => setSpecialty(event.target.value)} className={`${field} mt-1`} placeholder="Cardiology" />
        </label>
        <label>
          <span className="text-sm font-semibold text-[var(--sp-ink)]">Every N days</span>
          <input type="number" min={1} max={30} value={cadence} onChange={(event) => setCadence(Number(event.target.value))} className={`${field} mt-1`} />
        </label>
        <label className="flex items-center gap-2 text-sm text-[var(--sp-ink)]">
          <input type="checkbox" checked={voice} onChange={(event) => setVoice(event.target.checked)} />
          Allow voice questions
        </label>
        <button type="submit" disabled={busy || !specialty.trim()} className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-60">
          Approve schedule
        </button>
      </form>
      {data?.plan?.approved && (
        <p className="text-sm text-[var(--sp-ink-soft)]">
          Next report {data.plan.next_run_at ? new Date(data.plan.next_run_at).toLocaleString() : "when you open this page after the interval"}.
        </p>
      )}
      {report && (
        <div className="space-y-2 rounded-xl bg-[var(--sp-bg)] px-3 py-3">
          <h3 className="text-sm font-semibold text-[var(--sp-ink)]">{report.specialty} report</h3>
          <p className="text-sm text-[var(--sp-ink-soft)]">{report.body?.note}</p>
          {(report.body?.findings ?? []).map((item) => (
            <p key={item.text} className="text-sm text-[var(--sp-ink)]">Published finding. {item.text}</p>
          ))}
          {(report.body?.ideas ?? []).map((item) => (
            <p key={item.text} className="text-sm text-[var(--sp-ink)]">AI-generated idea. {item.text}</p>
          ))}
        </div>
      )}
      <form
        className="grid grid-cols-1 gap-2 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await addClinicReminder({ title: title.trim(), starts_at: new Date(when).toISOString(), location: location.trim() });
            setTitle("");
            setWhen("");
            setLocation("");
            await load();
          }, "Added to your clinical timeline. Saved on your calendar list.");
        }}
      >
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Clinic or skills session" className={field} aria-label="Appointment title" />
        <input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} className={field} aria-label="Appointment time" />
        <input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Ward or room" className={field} aria-label="Appointment location" />
        <button type="submit" disabled={busy || !title.trim() || !when} className="rounded-xl bg-[var(--sp-bg)] px-4 py-2 text-sm font-semibold text-[var(--sp-ink)] disabled:opacity-60 sm:col-span-3 sm:justify-self-start">
          Add to timeline
        </button>
      </form>
      <ul className="space-y-2">
        {(data?.upcoming_appointments ?? []).map((item) => (
          <li key={item.id} className="text-sm text-[var(--sp-ink)]">
            Upcoming: {item.title} · {new Date(item.starts_at).toLocaleString()}{item.location ? ` · ${item.location}` : ""}
          </li>
        ))}
        {(data?.events ?? []).map((item) => (
          <li key={item.id} className="text-sm text-[var(--sp-ink-soft)]">
            {item.kind === "appointment" ? "Appointment" : "Report"} · {item.title} · {new Date(item.occurs_at).toLocaleString()}
          </li>
        ))}
      </ul>
      {notice && <p className="text-sm font-medium text-[var(--sp-action)]" role="status">{notice}</p>}
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </section>
  );
};

export default ResearchCompanion;
