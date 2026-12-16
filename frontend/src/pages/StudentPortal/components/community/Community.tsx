import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BookOpen, ChevronDown, Flag, Hash, Moon, Search, Shield, Sun, Users, X } from "lucide-react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTheme } from "../../../../contexts/ThemeContext";
import { fetchCommunityNotifications } from "../../../../api/student";
import { STUDENT_PATHS } from "../../routes";
import { useStudentSession } from "../../session";
import type { CommunityNotificationItem } from "../../types";
import { clockTime } from "../../ui/format";
import ChannelChat from "./ChannelChat";
import ChannelSidebar from "./ChannelSidebar";
import {
  CommunityGuidelinesModal,
  CommunityGuidelinesView,
  hasAcceptedCommunityGuidelines,
  markCommunityGuidelinesAccepted,
} from "./CommunityGuidelines";
import CommunityModerationPanel from "./CommunityModerationPanel";
import { useCommunityModeration } from "./useCommunityModeration";

type CommunityTab = "communities" | "notifications" | "reports" | "violations" | "guidelines";

const ChannelChatPane: React.FC<{ moderationRevision: number }> = React.memo(({ moderationRevision }) => {
  const { channelSlug } = useParams<{ channelSlug: string }>();
  return <ChannelChat key={channelSlug ?? "none"} moderationRevision={moderationRevision} />;
});

const Community: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useStudentSession();
  const { theme, toggleTheme } = useTheme();
  const [tab, setTab] = useState<CommunityTab>("communities");
  const [showGuidelinesModal, setShowGuidelinesModal] = useState(false);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const roomsTrigger = useRef<HTMLButtonElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [notifications, setNotifications] = useState<CommunityNotificationItem[]>([]);
  const {
    history: moderationHistory,
    loading: moderationLoading,
    error: moderationError,
    refresh: refreshModeration,
    revision: moderationRevision,
  } = useCommunityModeration();

  useEffect(() => {
    if (!profile?.id || tab !== "communities") return;
    const isGeneral =
      location.pathname.endsWith("/general") ||
      location.pathname === STUDENT_PATHS.community ||
      location.pathname === `${STUDENT_PATHS.community}/`;
    if (isGeneral && !hasAcceptedCommunityGuidelines(profile.id)) {
      setShowGuidelinesModal(true);
    }
  }, [location.pathname, profile?.id, tab]);

  const loadAlerts = useCallback(() => {
    if (document.hidden) return;
    fetchCommunityNotifications()
      .then((rows) => {
        // General rooms are open — hide join-request noise from that space.
        const next = rows.filter(
          (note) => !(note.kind === "join_request" && note.channel_slug === "general"),
        );
        setNotifications((prev) =>
          prev.length === next.length && prev.every((p, i) => p.id === next[i].id) ? prev : next,
        );
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadAlerts();
    const timer = window.setInterval(loadAlerts, 15000);
    return () => window.clearInterval(timer);
  }, [loadAlerts]);

  const tabClass = (active: boolean) =>
    [
      "inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors",
      active
        ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
        : "border border-[var(--sp-line)] bg-[var(--sp-surface)] text-[var(--sp-ink)] hover:bg-[var(--sp-bg)]",
    ].join(" ");

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredNotifications = normalizedQuery
    ? notifications.filter(
        (note) =>
          note.title.toLowerCase().includes(normalizedQuery) ||
          note.subtitle.toLowerCase().includes(normalizedQuery) ||
          note.channel_name.toLowerCase().includes(normalizedQuery),
      )
    : notifications;

  return (
    <div className="flex h-[calc(100dvh-6.25rem)] min-h-[24rem] flex-col overflow-hidden rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-surface)] shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sp-line)] bg-[var(--sp-surface)] px-4 py-2.5">
        <button
          type="button"
          className={tabClass(tab === "communities")}
          onClick={() => setTab("communities")}
        >
          <Users size={15} />
          <span>Communities</span>
        </button>
        <button
          type="button"
          className={tabClass(tab === "notifications")}
          onClick={() => {
            setTab("notifications");
            setRoomsOpen(false);
            loadAlerts();
          }}
        >
          <Bell size={15} />
          <span>Notifications</span>
          {notifications.length > 0 && (
            <span className="rounded-full bg-[var(--sp-action-soft)] px-1.5 py-0.5 text-[11px] font-bold leading-none text-[var(--sp-action-soft-ink)]">
              {notifications.length}
            </span>
          )}
        </button>
        <button
          type="button"
          className={tabClass(tab === "reports")}
          onClick={() => {
            setTab("reports");
            setRoomsOpen(false);
            refreshModeration();
          }}
        >
          <Flag size={15} />
          <span>My Reports</span>
        </button>
        <button
          type="button"
          className={tabClass(tab === "violations")}
          onClick={() => {
            setTab("violations");
            setRoomsOpen(false);
            refreshModeration();
          }}
        >
          <Shield size={15} />
          <span>My Violations</span>
          {(moderationHistory?.active_points ?? 0) > 0 && (
            <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
              {moderationHistory?.active_points}
            </span>
          )}
        </button>
        <button
          type="button"
          className={tabClass(tab === "guidelines")}
          onClick={() => {
            setTab("guidelines");
            setRoomsOpen(false);
          }}
        >
          <BookOpen size={15} />
          <span>Guidelines</span>
        </button>
        <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--sp-ink-soft)]"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (tab === "communities") setRoomsOpen(Boolean(e.target.value));
              }}
              placeholder="Search rooms, specialties, alerts…"
              aria-label="Search communities"
              className="w-full rounded-full border border-[var(--sp-line)] bg-[var(--sp-bg)] py-1.5 pl-8 pr-8 text-sm text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[var(--sp-ink-soft)] hover:bg-[var(--sp-surface)]"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            className="inline-flex shrink-0 items-center justify-center rounded-full border border-[var(--sp-line)] bg-[var(--sp-bg)] p-2 text-[var(--sp-ink)] transition-colors hover:bg-[var(--sp-action-soft)]"
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </div>

      {tab === "communities" ? (
        <div className="relative flex min-h-0 flex-1 flex-col md:flex-row" onKeyDown={(event) => {
          if (event.key === "Escape" && roomsOpen && roomsTrigger.current?.offsetWidth) {
            setRoomsOpen(false);
            roomsTrigger.current.focus();
          }
        }}>
          <button
            ref={roomsTrigger}
            type="button"
            aria-expanded={roomsOpen}
            aria-controls="community-room-directory"
            onClick={() => setRoomsOpen((value) => !value)}
            className="flex h-10 shrink-0 items-center gap-2 border-b border-[var(--sp-line)] px-3 text-sm font-semibold text-[var(--sp-action)] hover:bg-[var(--sp-bg)] md:hidden"
          >
            <Hash size={16} aria-hidden="true" />
            Rooms &amp; specialties
            <ChevronDown size={16} aria-hidden="true" className={`ml-auto transition-transform ${roomsOpen ? "rotate-180" : ""}`} />
          </button>
          <div
            id="community-room-directory"
            className={`${roomsOpen ? "flex" : "hidden"} absolute inset-x-0 top-10 z-30 h-[min(55dvh,calc(100%_-_2.5rem))] flex-col border-b border-[var(--sp-line)] bg-[var(--sp-surface)] shadow-lg md:static md:z-auto md:flex md:h-auto md:w-48 md:shrink-0 md:border-b-0 md:shadow-none xl:w-60`}
          >
            <ChannelSidebar searchQuery={searchQuery} onNavigate={() => {
              if (!roomsOpen) return;
              setRoomsOpen(false);
              if (roomsTrigger.current?.offsetWidth) roomsTrigger.current.focus();
            }} />
          </div>
          <Routes>
            <Route index element={<Navigate to="general" replace />} />
            <Route path=":channelSlug" element={<ChannelChatPane moderationRevision={moderationRevision} />} />
          </Routes>
        </div>
      ) : tab === "reports" ? (
        <CommunityModerationPanel
          view="reports"
          history={moderationHistory}
          loading={moderationLoading}
          error={moderationError}
          onAppealSubmitted={refreshModeration}
        />
      ) : tab === "violations" ? (
        <CommunityModerationPanel
          view="violations"
          history={moderationHistory}
          loading={moderationLoading}
          error={moderationError}
          onAppealSubmitted={refreshModeration}
        />
      ) : tab === "guidelines" ? (
        <CommunityGuidelinesView />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
          <h2 className="text-base font-semibold text-[var(--sp-ink)]">Notifications</h2>
          <p className="mt-1 text-sm text-[var(--sp-ink-soft)]">
            Live alerts for recent messages in your communities.
          </p>
          {filteredNotifications.length === 0 ? (
            <p className="mt-4 rounded-xl border border-dashed border-[var(--sp-line)] bg-[var(--sp-bg)] p-4 text-sm text-[var(--sp-ink-soft)]">
              You are all caught up.
            </p>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {filteredNotifications.map((note) => (
                <li key={note.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("communities");
                      navigate(`${STUDENT_PATHS.community}/${note.channel_slug}`);
                    }}
                    className="flex w-full items-start justify-between gap-3 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-4 py-3 text-left transition-colors hover:bg-[var(--sp-surface)]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--sp-ink)]">{note.title}</p>
                      {note.subtitle && (
                        <p className="mt-0.5 truncate text-xs text-[var(--sp-ink-soft)]">{note.subtitle}</p>
                      )}
                    </div>
                    {note.created_at && (
                      <span className="shrink-0 text-xs text-[var(--sp-ink-soft)]">
                        {clockTime(note.created_at)}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {showGuidelinesModal && (
        <CommunityGuidelinesModal
          onAccept={() => {
            markCommunityGuidelinesAccepted(profile?.id);
            setShowGuidelinesModal(false);
          }}
          onViewAll={() => {
            markCommunityGuidelinesAccepted(profile?.id);
            setShowGuidelinesModal(false);
            setTab("guidelines");
          }}
        />
      )}
    </div>
  );
};

export default Community;
