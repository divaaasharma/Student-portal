import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bone, FileSearch, GraduationCap, MessagesSquare, Search, Stethoscope, UserRound } from "lucide-react";
import { fetchAllStudentDocuments, fetchStudentWorkspace, STUDENT_WORKSPACE_CHANGED } from "../../../api/student";
import { STUDENT_WORKSPACE_TITLE, type StudentLibraryDocument, type StudentWorkspace } from "../types";
import { STUDENT_PATHS } from "../routes";
import { useStudentSession } from "../session";
import { formatBytes, initials } from "../ui/format";
import { card } from "../ui/tokens";

const ACTIONS = [
  {
    to: STUDENT_PATHS.community,
    title: "Community",
    detail: "General lounge and study specialty rooms",
    icon: <MessagesSquare size={18} />,
  },
  {
    to: STUDENT_PATHS.messages,
    title: "Personal Chats",
    detail: "1-on-1 concept discussions with peers",
    icon: <UserRound size={18} />,
  },
  {
    to: STUDENT_PATHS.analyser,
    title: "AI Document Analyser",
    detail: "Upload a thesis, PDF, or diagram for AI Q&A",
    icon: <FileSearch size={18} />,
  },
  {
    to: STUDENT_PATHS.cases,
    title: "Clinical Case Simulator",
    detail: "Practice a case from the opening through the debrief",
    icon: <Stethoscope size={18} />,
  },
  {
    to: STUDENT_PATHS.research,
    title: "AI Medical Research",
    detail: "Evidence-based study search plus cited research briefs",
    icon: <Search size={18} />,
  },
  {
    to: STUDENT_PATHS.study,
    title: "Personal Study Assistant",
    detail: "Build flashcards or a vignette quiz from a topic or your notes",
    icon: <GraduationCap size={18} />,
  },
  {
    to: STUDENT_PATHS.anatomy,
    title: "Interactive 3D Anatomy",
    detail: "Orbit photoreal anatomical models and ask the anatomy tutor",
    icon: <Bone size={18} />,
  },
];

const TIPS = [
  { label: "Pathophysiology of acute heart failure", q: "Pathophysiology of acute heart failure" },
  { label: "Mechanism of ACE inhibitors", q: "Mechanism of action of ACE inhibitors" },
  { label: "Microcytic anemia differential", q: "Differential diagnosis of microcytic anemia" },
];

const STATS: Array<{ key: keyof Pick<StudentWorkspace, "streak_days" | "documents" | "saved_notes">; label: string }> = [
  { key: "streak_days", label: "Day streak" },
  { key: "documents", label: "Documents" },
  { key: "saved_notes", label: "Saved notes" },
];

const StudentDashboard: React.FC = () => {
  const { profile, loading } = useStudentSession();
  const [documents, setDocuments] = useState<StudentLibraryDocument[]>([]);
  const [workspace, setWorkspace] = useState<StudentWorkspace | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refreshWorkspace = () => {
      fetchStudentWorkspace()
        .then((row) => {
          if (!cancelled) setWorkspace(row);
        })
        .catch(() => {
          if (!cancelled) setWorkspace(null);
        });
    };
    fetchAllStudentDocuments()
      .then((rows) => {
        if (!cancelled) {
          setDocuments(
            [...rows]
              .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
              .slice(0, 5),
          );
        }
      })
      .catch(() => {
        if (!cancelled) setDocuments([]);
      });
    refreshWorkspace();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshWorkspace();
    };
    window.addEventListener("focus", refreshWorkspace);
    window.addEventListener(STUDENT_WORKSPACE_CHANGED, refreshWorkspace);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refreshWorkspace);
      window.removeEventListener(STUDENT_WORKSPACE_CHANGED, refreshWorkspace);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (loading) {
    return <p className="text-sm text-[var(--sp-ink-soft)]">Loading your workspace…</p>;
  }
  if (!profile) {
    return <p className="text-sm text-[var(--sp-ink-soft)]">We could not load your student profile.</p>;
  }

  const visibleDetails = [
    profile.privacy?.show_course_year !== false ? profile.course_year : "",
    profile.privacy?.show_institution !== false ? profile.institution : "",
  ].filter(Boolean);
  const showInterests = profile.privacy?.show_interests !== false;

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-2xl bg-[linear-gradient(135deg,#0B1E3F,#1D63ED)] p-5 text-white shadow-[0_12px_30px_rgba(11,30,63,0.18)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/15 text-xl font-bold">
              {initials(profile.full_name)}
            </span>
            <div>
              <p className="text-xs font-semibold leading-5 text-blue-100">{STUDENT_WORKSPACE_TITLE}</p>
              <h2 className="mt-1 text-2xl font-semibold">{profile.full_name}</h2>
              {visibleDetails.length > 0 && (
                <p className="mt-1 inline-flex rounded-full bg-white/15 px-3 py-1 text-sm">
                  {visibleDetails.join(" · ")}
                </p>
              )}
            </div>
          </div>
          {showInterests && (
            <Link
              to={STUDENT_PATHS.settings}
              className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-[#0B1E3F]"
            >
              + View interests
            </Link>
          )}
        </div>
        {showInterests && profile.interests.length > 0 && (
          <ul className="mt-5 flex flex-wrap gap-2">
            {profile.interests.map((interest) => (
              <li key={interest} className="rounded-full bg-white/15 px-3 py-1 text-sm font-medium">
                {interest}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {STATS.map((stat) => {
          const value = workspace?.[stat.key] ?? 0;
          const label = (
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-[var(--sp-ink-soft)]">{stat.label}</p>
          );
          if (stat.key === "streak_days") {
            const active = value > 0;
            return (
              <Link
                key={stat.key}
                to={STUDENT_PATHS.calendar}
                className={[
                  card,
                  "px-4 py-3 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sp-action)]",
                  active
                    ? "border-emerald-500/50 bg-emerald-500/10 hover:border-emerald-600"
                    : "hover:border-[var(--sp-action)]",
                ].join(" ")}
                aria-label={`${value} day streak. Open calendar.`}
              >
                <p className={["text-2xl font-semibold", active ? "text-emerald-700 dark:text-emerald-400" : "text-[var(--sp-ink)]"].join(" ")}>
                  {value}
                  {active && <span className="ml-1.5 text-base font-bold text-emerald-600 dark:text-emerald-400">●</span>}
                </p>
                {label}
                <p className={`mt-2 text-[11px] font-semibold ${active ? "text-emerald-700 dark:text-emerald-400" : "text-[var(--sp-action)]"}`}>
                  Open calendar
                </p>
              </Link>
            );
          }
          if (stat.key === "saved_notes") {
            return (
              <Link
                key={stat.key}
                to={STUDENT_PATHS.savedNotes}
                className={`${card} px-4 py-3 transition hover:border-[var(--sp-action)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sp-action)]`}
                aria-label={`${value} saved notes. View all.`}
              >
                <p className="text-2xl font-semibold text-[var(--sp-ink)]">{value}</p>
                {label}
                <p className="mt-2 text-[11px] font-semibold text-[var(--sp-action)]">View all</p>
              </Link>
            );
          }
          return (
            <Link key={stat.key} to={STUDENT_PATHS.documents} className={`${card} px-4 py-3 transition hover:border-[var(--sp-action)]`}>
              <p className="text-2xl font-semibold text-[var(--sp-ink)]">{value}</p>
              {label}
              <p className="mt-2 text-[11px] font-semibold text-[var(--sp-action)]">View documents</p>
            </Link>
          );
        })}
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        {ACTIONS.map((action) => (
          <Link
            key={action.to}
            to={action.to}
            className={`${card} flex items-start gap-3 p-4 transition hover:-translate-y-0.5 hover:border-[var(--sp-action)]`}
          >
            <span className="rounded-xl bg-[var(--sp-action-soft)] p-2 text-[var(--sp-action)]">{action.icon}</span>
            <span>
              <span className="block text-sm font-semibold text-[var(--sp-ink)]">{action.title}</span>
              <span className="mt-1 block text-sm leading-5 text-[var(--sp-ink-soft)]">{action.detail}</span>
            </span>
          </Link>
        ))}
      </section>

      <section className={`${card} p-5`}>
        <h2 className="text-sm font-semibold text-[var(--sp-ink)]">
          {documents.length > 0 ? "Recent documents" : "Study prompts"}
        </h2>
        {documents.length > 0 ? (
          <ul className="mt-3 divide-y divide-[var(--sp-line)]">
            {documents.map((document) => (
              <li key={document.id}>
                <Link to={STUDENT_PATHS.documents} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">{document.filename}</span>
                    <span className="text-xs text-[var(--sp-ink-soft)]">
                      <span className="uppercase">{document.kind}</span> · {document.source}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-[var(--sp-ink-soft)]">{formatBytes(document.byte_size)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {TIPS.map((tip) => (
              <li key={tip.q}>
                <Link
                  to={`${STUDENT_PATHS.research}?q=${encodeURIComponent(tip.q)}`}
                  className="block rounded-xl bg-[var(--sp-bg)] px-3 py-2 text-sm font-medium text-[var(--sp-ink)] hover:bg-[var(--sp-action-soft)]"
                >
                  {tip.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default StudentDashboard;
