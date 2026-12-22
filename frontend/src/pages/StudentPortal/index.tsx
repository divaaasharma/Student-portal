import React, { useEffect, useState } from "react";
import { Menu, Moon, Sun, X } from "lucide-react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useTheme } from "../../contexts/ThemeContext";
import AnatomyExplorer from "./components/AnatomyExplorer";
import ClinicalCases from "./components/ClinicalCases";
import CalendarReminderNotifier from "./components/CalendarReminderNotifier";
import DocumentAnalyser from "./components/DocumentAnalyser";
import Community from "./components/community/Community";
import PersonalChats from "./components/PersonalChats";
import ResearchAssistant from "./components/ResearchAssistant";
import StudyAssistant from "./components/StudyAssistant";
import StudentAva from "./components/StudentAva";
import StudentCalendar from "./components/StudentCalendar";
import StudentDashboard from "./components/StudentDashboard";
import StudentDocuments from "./components/StudentDocuments";
import StudentSavedNotes from "./components/StudentSavedNotes";
import StudentNav from "./components/StudentNav";
import StudentSettings from "./components/StudentSettings";
import { STUDENT_PATHS } from "./routes";
import { StudentSessionProvider, useStudentSession } from "./session";
import { STUDENT_WORKSPACE_TITLE } from "./types";
import { initials } from "./ui/format";
import { SidebarResizeHandle } from "./ui/SidebarResizeHandle";
import { portalThemeStyle } from "./ui/tokens";
import { LEFT_SIDEBAR_LIMITS, LEFT_SIDEBAR_WIDTH_KEY, useResizablePanel } from "./ui/useResizablePanel";

const SearchToResearch: React.FC = () => {
  const { search } = useLocation();
  return <Navigate to={{ pathname: STUDENT_PATHS.research, search }} replace />;
};

const SECTION_TITLES: Record<string, string> = {
  [STUDENT_PATHS.dashboard]: "Dashboard",
  [STUDENT_PATHS.documents]: "Documents",
  [STUDENT_PATHS.community]: "Community",
  [STUDENT_PATHS.messages]: "Personal Chats",
  [STUDENT_PATHS.analyser]: "AI Document Analyser",
  [STUDENT_PATHS.search]: "AI Medical Research",
  [STUDENT_PATHS.cases]: "Clinical Case Simulator",
  [STUDENT_PATHS.research]: "AI Medical Research",
  [STUDENT_PATHS.calendar]: "Calendar",
  [STUDENT_PATHS.savedNotes]: "Saved notes",
  [STUDENT_PATHS.study]: "Personal Study Assistant",
  [STUDENT_PATHS.anatomy]: "Interactive 3D Anatomy",
  [STUDENT_PATHS.assistant]: "AI Voice Assistant",
  [STUDENT_PATHS.settings]: "Settings",
};

const StudentHeader: React.FC<{ open: boolean; onOpen: () => void }> = ({ open, onOpen }) => {
  const { pathname } = useLocation();
  const { profile } = useStudentSession();
  const { theme, toggleTheme } = useTheme();
  const title =
    pathname.startsWith(STUDENT_PATHS.community) || pathname.startsWith("/student/communities")
      ? "Communities"
      : SECTION_TITLES[pathname] ?? "Student workspace";

  return (
    <header className="flex items-center gap-3 bg-[var(--sp-navy)] px-4 py-3 text-[var(--sp-navy-ink)]">
      <button
        type="button"
        className="rounded-lg p-2 hover:bg-white/10 md:hidden"
        aria-label="Open menu"
        onClick={onOpen}
      >
        {open ? <X size={18} /> : <Menu size={18} />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold leading-4 text-[var(--sp-navy-muted)]">
          {STUDENT_WORKSPACE_TITLE}
        </p>
        <h1 className="truncate text-base font-semibold">{title}</h1>
      </div>
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={theme === "dark" ? "Switch to white mode" : "Switch to dark mode"}
        title={theme === "dark" ? "Switch to white mode" : "Switch to dark mode"}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-[var(--sp-navy-ink)] transition-colors hover:bg-white/20"
      >
        {theme === "dark" ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
        <span className="hidden sm:inline">{theme === "dark" ? "White" : "Dark"}</span>
      </button>
      {profile && (
        <Link
          to={STUDENT_PATHS.settings}
          aria-label="Open student profile settings"
          className="flex min-w-0 cursor-pointer items-center gap-2 rounded-full bg-white/10 py-1 pl-1 pr-3 text-[var(--sp-navy-ink)] no-underline transition-colors hover:bg-white/20 hover:text-[var(--sp-navy-ink)]"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--sp-action)] text-xs font-bold text-[var(--sp-action-ink)]">
            {initials(profile.full_name)}
          </span>
          <span className="min-w-0">
            <span className="block max-w-[9rem] truncate text-sm font-semibold text-[var(--sp-navy-ink)] sm:max-w-[14rem]">
              {profile.full_name}
            </span>
            <span className="hidden max-w-[14rem] truncate text-[11px] text-[var(--sp-navy-muted)] sm:block">
              {profile.institution}
            </span>
          </span>
        </Link>
      )}
    </header>
  );
};

const StudentPortalFrame: React.FC = () => {
  const { theme } = useTheme();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const isDark = theme === "dark";
  const leftSidebar = useResizablePanel({ storageKey: LEFT_SIDEBAR_WIDTH_KEY, ...LEFT_SIDEBAR_LIMITS });
  const navWidth = collapsed ? 68 : leftSidebar.width;
  const voiceAssistant = pathname === STUDENT_PATHS.assistant;

  return (
    <div
      className="min-h-screen overflow-x-hidden bg-[var(--sp-bg)] text-[var(--sp-ink)]"
      style={{ ...portalThemeStyle(isDark), ["--student-nav-width" as string]: `${navWidth}px` }}
    >
      <aside
        className={`fixed inset-y-0 left-0 z-30 hidden bg-[var(--sp-navy)] md:flex md:flex-col ${leftSidebar.dragging ? "" : "transition-[width] duration-200"}`}
        style={{ width: navWidth }}
      >
        <div className="min-h-0 flex-1 overflow-hidden">
          <StudentNav collapsed={collapsed} onToggleCollapse={() => setCollapsed((value) => !value)} />
        </div>
        {!collapsed && (
          <SidebarResizeHandle
            label="Resize navigation"
            active={leftSidebar.dragging}
            edge="right"
            onMouseDown={leftSidebar.onMouseDown}
            onDoubleClick={leftSidebar.reset}
          />
        )}
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
          />
          <aside className="relative h-full w-[min(17.5rem,calc(100vw-2.5rem))] bg-[var(--sp-navy)]">
            <StudentNav onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className={`md:pl-[var(--student-nav-width)] ${leftSidebar.dragging ? "" : "transition-[padding] duration-200"} ${voiceAssistant ? "flex h-dvh min-h-0 flex-col" : ""}`}>
        <CalendarReminderNotifier />
        <StudentHeader open={open} onOpen={() => setOpen(true)} />
        <main className={voiceAssistant ? "flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden" : "mx-auto w-full min-w-0 max-w-none px-4 py-4"}>
          <Routes>
            <Route index element={<StudentDashboard />} />
            <Route path="documents" element={<StudentDocuments />} />
            <Route path="community/*" element={<Community />} />
            <Route path="communities/*" element={<Navigate to={STUDENT_PATHS.community} replace />} />
            <Route path="chat" element={<Navigate to={STUDENT_PATHS.community} replace />} />
            <Route path="messages" element={<PersonalChats />} />
            <Route path="analyser" element={<DocumentAnalyser />} />
            <Route path="search" element={<SearchToResearch />} />
            <Route path="cases" element={<ClinicalCases />} />
            <Route path="research" element={<ResearchAssistant />} />
            <Route path="calendar" element={<StudentCalendar />} />
            <Route path="saved-notes" element={<StudentSavedNotes />} />
            <Route path="study" element={<StudyAssistant />} />
            <Route path="anatomy" element={<AnatomyExplorer />} />
            <Route path="voice-assistant" element={<StudentAva />} />
            <Route path="ava" element={<Navigate to={STUDENT_PATHS.assistant} replace />} />
            <Route path="settings" element={<StudentSettings />} />
          </Routes>
        </main>
      </div>
    </div>
  );
};

const StudentPortalPage: React.FC = () => {
  useEffect(() => {
    const previous = document.title;
    document.title = STUDENT_WORKSPACE_TITLE;
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <StudentSessionProvider>
      <StudentPortalFrame />
    </StudentSessionProvider>
  );
};

export default StudentPortalPage;
