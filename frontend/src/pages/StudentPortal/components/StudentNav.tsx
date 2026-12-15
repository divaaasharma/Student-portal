import React from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  Bone,
  BookOpen,
  FileSearch,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sparkles,
  Stethoscope,
  UserRound,
} from "lucide-react";
import { useAuth } from "../../../contexts/AuthContext";
import { STUDENT_PATHS } from "../routes";
import { STUDENT_WORKSPACE_TITLE } from "../types";
import BrandMark from "./BrandMark";

const ITEMS: Array<{
  id: keyof typeof STUDENT_PATHS;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}> = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard size={16} />, end: true },
  { id: "assistant", label: "AI Voice Assistant", icon: <Sparkles size={16} /> },
  { id: "community", label: "Communities", icon: <MessagesSquare size={16} /> },
  { id: "messages", label: "Personal Chats", icon: <UserRound size={16} /> },
  { id: "analyser", label: "AI Document Analyser", icon: <FileSearch size={16} /> },
  { id: "search", label: "AI Medical Search", icon: <Search size={16} /> },
  { id: "cases", label: "Clinical Cases", icon: <Stethoscope size={16} /> },
  { id: "research", label: "Research", icon: <BookOpen size={16} /> },
  { id: "study", label: "Study", icon: <GraduationCap size={16} /> },
  { id: "anatomy", label: "Anatomy", icon: <Bone size={16} /> },
  { id: "settings", label: "Settings", icon: <Settings size={16} /> },
];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  [
    "flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-[13px] font-semibold leading-4",
    isActive
      ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
      : "text-[var(--sp-navy-ink)] hover:bg-white/10",
  ].join(" ");

const StudentNav: React.FC<{
  onNavigate?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}> = ({ onNavigate, collapsed = false, onToggleCollapse }) => {
  const { logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`flex items-start gap-2 ${collapsed ? "justify-center px-2 pb-3 pt-4" : "px-3 pb-3 pt-4"}`}>
        <BrandMark />
        {!collapsed && (
          <p className="min-w-0 flex-1 break-words text-[11px] font-semibold leading-snug text-[var(--sp-navy-ink)]">
            {STUDENT_WORKSPACE_TITLE}
          </p>
        )}
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2" aria-label="Student portal">
        {ITEMS.map((item) => (
          <NavLink
            key={item.id}
            to={STUDENT_PATHS[item.id]}
            end={item.end}
            className={(state) => `${linkClass(state)}${collapsed ? " justify-center px-0" : ""}`}
            title={item.label}
            aria-label={item.label}
            onClick={onNavigate}
          >
            <span className="shrink-0">{item.icon}</span>
            {!collapsed && <span className="min-w-0 flex-1 break-words">{item.label}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="space-y-0.5 p-2">
        {onToggleCollapse && (
          <button
            type="button"
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-[13px] font-semibold leading-4 text-[var(--sp-navy-ink)] hover:bg-white/10 ${collapsed ? "justify-center" : ""}`}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={onToggleCollapse}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            {!collapsed && <span>Collapse</span>}
          </button>
        )}
        <button
          type="button"
          className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-[13px] font-semibold leading-4 text-[var(--sp-navy-ink)] hover:bg-white/10 ${collapsed ? "justify-center" : ""}`}
          aria-label="Log out"
          title="Log out"
          onClick={() => {
            logout();
            navigate("/login", { replace: true });
          }}
        >
          <LogOut size={16} />
          {!collapsed && <span>Log out</span>}
        </button>
      </div>
    </div>
  );
};

export default StudentNav;
