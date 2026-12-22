import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, Moon, Search, Sun, UserPlus, Users, X } from "lucide-react";
import { useTheme } from "../../../contexts/ThemeContext";
import {
  acceptFriendRequest,
  cancelFriendRequest,
  declineFriendRequest,
  fetchFriendRequests,
  fetchFriends,
  openDirectThread,
  searchClassmates,
} from "../../../api/student";
import type { StudentDirectThread, StudentFriendRequest, StudentPublicProfile } from "../types";
import { useStudentSession } from "../session";
import { initials, relativeTime } from "../ui/format";
import { card } from "../ui/tokens";
import StudentProfileCard from "./StudentProfileCard";
import DirectConversation from "./personalChat/DirectConversation";
import { ChatAvatar } from "./personalChat/ChatMedia";
import { errorText } from "./personalChat/chatUtils";
import { useDirectChat } from "./personalChat/useDirectChat";

const PersonalChats: React.FC = () => {
  const { profile } = useStudentSession();
  const { theme, toggleTheme } = useTheme();
  const [params, setParams] = useSearchParams();
  const withId = params.get("with");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [openedThread, setOpenedThread] = useState<StudentDirectThread | null>(null);
  const [query, setQuery] = useState("");
  const [universityFilter, setUniversityFilter] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [courseFilter, setCourseFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [matches, setMatches] = useState<StudentPublicProfile[]>([]);
  const [friends, setFriends] = useState<StudentPublicProfile[]>([]);
  const [incomingReqs, setIncomingReqs] = useState<StudentFriendRequest[]>([]);
  const [outgoingReqs, setOutgoingReqs] = useState<StudentFriendRequest[]>([]);
  const [reqBusyId, setReqBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profileOpenId, setProfileOpenId] = useState<string | null>(null);
  const opening = useRef(0);
  const activeRef = useRef<string | null>(null);
  const deepLinkHandled = useRef<string | null>(null);
  const chat = useDirectChat(profile?.id, activeId);
  const { threads, remember, forget, stopTyping, resetConversation, refresh: refreshChats } = chat;
  const select = useCallback((id: string | null) => {
    if (id === activeRef.current) return;
    opening.current += 1;
    activeRef.current = id;
    stopTyping();
    resetConversation();
    setActiveId(id);
    setError(null);
  }, [stopTyping, resetConversation]);
  const openStudent = useCallback(async (studentId: string) => {
    const request = ++opening.current;
    setError(null);
    try {
      const thread = await openDirectThread(studentId);
      if (opening.current !== request) return;
      remember(thread);
      setOpenedThread(thread);
      select(thread.id);
      return thread;
    } catch (reason) {
      if (opening.current === request) setError(errorText(reason, "That classmate could not be opened."));
      return null;
    }
  }, [remember, select]);

  useEffect(() => () => { opening.current += 1; }, []);

  const loadSocial = useCallback(() => {
    if (document.hidden) return;
    refreshChats();
    fetchFriends().then(setFriends).catch(() => {});
    fetchFriendRequests()
      .then((data) => {
        setIncomingReqs(data.incoming);
        setOutgoingReqs(data.outgoing);
      })
      .catch(() => {});
  }, [refreshChats]);

  useEffect(() => {
    loadSocial();
    window.addEventListener("dkai:social-refresh", loadSocial);
    const timer = window.setInterval(loadSocial, 15000);
    return () => {
      window.removeEventListener("dkai:social-refresh", loadSocial);
      window.clearInterval(timer);
    };
  }, [loadSocial]);

  const handleFriendDecision = async (
    reqId: string,
    action: "accept" | "decline" | "cancel",
  ) => {
    if (reqBusyId) return;
    setReqBusyId(reqId);
    try {
      if (action === "accept") await acceptFriendRequest(reqId);
      else if (action === "decline") await declineFriendRequest(reqId);
      else await cancelFriendRequest(reqId);
      loadSocial();
      window.dispatchEvent(new Event("dkai:social-refresh"));
    } finally {
      setReqBusyId(null);
    }
  };
  useEffect(() => {
    if (!withId || !profile?.id) return;
    if (deepLinkHandled.current === withId) {
      setParams((current) => {
        if (!current.get("with")) return current;
        const next = new URLSearchParams(current);
        next.delete("with");
        return next;
      }, { replace: true });
      return;
    }
    let cancelled = false;
    void (async () => {
      const thread = await openStudent(withId);
      if (cancelled) return;
      if (!thread) return;
      deepLinkHandled.current = withId;
      setParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("with");
        return next;
      }, { replace: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [openStudent, profile?.id, setParams, withId]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchClassmates({
        q: query,
        university: universityFilter,
        course: courseFilter,
        year: yearFilter,
        location: locationFilter,
        for_direct: true,
      })
        .then((rows) => {
          if (!cancelled) setMatches(rows);
        })
        .catch(() => {
          if (!cancelled) setMatches([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, universityFilter, courseFilter, yearFilter, locationFilter]);

  const hasFilters = Boolean(
    query.trim() ||
      universityFilter.trim() ||
      locationFilter.trim() ||
      courseFilter.trim() ||
      yearFilter.trim(),
  );
  const active = threads.find((thread) => thread.id === activeId) ?? (openedThread?.id === activeId ? openedThread : null);
  const chattedIds = new Set(threads.map((thread) => thread.classmate.id));
  const suggestions = hasFilters
    ? matches.filter((student) => student.id !== profile?.id)
    : matches
        .filter((student) => student.id !== profile?.id && !chattedIds.has(student.id))
        .slice(0, 5);
  const qNorm = query.trim().toLowerCase();
  const uniNorm = universityFilter.trim().toLowerCase();
  const locNorm = locationFilter.trim().toLowerCase();
  const courseNorm = courseFilter.trim().toLowerCase();
  const yearNorm = yearFilter.trim().toLowerCase();
  const visibleThreads = hasFilters
    ? threads.filter((thread) => {
        const person = thread.classmate;
        if (qNorm && !person.full_name.toLowerCase().includes(qNorm)) return false;
        if (uniNorm && !(person.institution || "").toLowerCase().includes(uniNorm)) return false;
        if (locNorm && !(person.institution || "").toLowerCase().includes(locNorm)) return false;
        if (courseNorm && !(person.course_year || "").toLowerCase().includes(courseNorm)) return false;
        if (yearNorm && !(person.course_year || "").toLowerCase().includes(yearNorm)) return false;
        return true;
      })
    : threads;

  const startWith = (student: StudentPublicProfile) => {
    setQuery("");
    void openStudent(student.id);
  };
  const isCurrent = useCallback(() => activeId !== null && activeRef.current === activeId, [activeId]);
  const presence = active && chat.presenceFor(active);
  const displayError = error || chat.loadError;

  return (
    <section data-direct-chat className={`${card} grid h-[calc(100dvh-6.25rem)] min-h-[24rem] grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden md:grid-cols-[18rem_minmax(0,1fr)]`}>
      <aside className={`flex min-h-0 flex-col border-[var(--sp-line)] md:border-r ${active ? "hidden md:flex" : "flex"}`}>
        <div className="border-b border-[var(--sp-line)] p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Personal Chats</p>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              className="inline-flex items-center justify-center rounded-full border border-[var(--sp-line)] bg-[var(--sp-bg)] p-1.5 text-[var(--sp-ink)] transition-colors hover:bg-[var(--sp-action-soft)]"
            >
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
          <label className="relative mt-3 block">
            <span className="sr-only">Search by user name</span>
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--sp-ink-soft)]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by user name…"
              className="w-full rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] py-2 pl-9 pr-3 text-sm text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
            />
          </label>
          <div className="mt-2.5 space-y-2">
            <input
              value={universityFilter}
              onChange={(event) => setUniversityFilter(event.target.value)}
              placeholder="University / college"
              aria-label="Filter by university"
              className="w-full rounded-lg border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2.5 py-1.5 text-xs text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
            />
            <input
              value={locationFilter}
              onChange={(event) => setLocationFilter(event.target.value)}
              placeholder="Location (e.g. Delhi, Mumbai)"
              aria-label="Filter by location"
              className="w-full rounded-lg border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2.5 py-1.5 text-xs text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                value={courseFilter}
                onChange={(event) => setCourseFilter(event.target.value)}
                placeholder="Course"
                aria-label="Filter by course"
                className="w-full rounded-lg border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2.5 py-1.5 text-xs text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
              />
              <input
                value={yearFilter}
                onChange={(event) => setYearFilter(event.target.value)}
                placeholder="Year"
                aria-label="Filter by year"
                className="w-full rounded-lg border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2.5 py-1.5 text-xs text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
              />
            </div>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setUniversityFilter("");
                  setLocationFilter("");
                  setCourseFilter("");
                  setYearFilter("");
                }}
                className="text-xs font-semibold text-[var(--sp-action)] hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
          {displayError && !active && <p role="status" className="mt-2 text-sm text-[var(--sp-ink-soft)]">{displayError}</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {(incomingReqs.length > 0 || outgoingReqs.length > 0) && (
            <div className="border-b border-[var(--sp-line)] px-2 py-2">
              <p className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-[var(--sp-action)]">
                <UserPlus size={12} />
                <span>Friend requests</span>
                {incomingReqs.length > 0 && (
                  <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    {incomingReqs.length}
                  </span>
                )}
              </p>
              {incomingReqs.map((req) => (
                <div key={req.id} className="flex items-center justify-between gap-2 rounded-xl px-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--sp-ink)]">{req.full_name}</p>
                    <p className="truncate text-xs text-[var(--sp-ink-soft)]">{req.course_year}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={reqBusyId === req.id}
                      aria-label={`Accept ${req.full_name}`}
                      onClick={() => void handleFriendDecision(req.id, "accept")}
                      className="rounded-lg bg-[var(--sp-action)] p-1.5 text-white disabled:opacity-50"
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={reqBusyId === req.id}
                      aria-label={`Decline ${req.full_name}`}
                      onClick={() => void handleFriendDecision(req.id, "decline")}
                      className="rounded-lg border border-[var(--sp-line)] bg-[var(--sp-surface)] p-1.5 text-[var(--sp-ink)] disabled:opacity-50"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
              {outgoingReqs.map((req) => (
                <div key={req.id} className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5">
                  <p className="min-w-0 truncate text-xs text-[var(--sp-ink-soft)]">
                    Pending: <span className="font-semibold text-[var(--sp-ink)]">{req.full_name}</span>
                  </p>
                  <button
                    type="button"
                    disabled={reqBusyId === req.id}
                    onClick={() => void handleFriendDecision(req.id, "cancel")}
                    className="shrink-0 text-[11px] font-semibold text-[var(--sp-ink-soft)] hover:text-red-600"
                  >
                    Cancel
                  </button>
                </div>
              ))}
            </div>
          )}
          {friends.length > 0 && (
            <div className="border-b border-[var(--sp-line)] px-2 py-2">
              <p className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-[var(--sp-ink-soft)]">
                <Users size={12} />
                <span>Friends ({friends.length})</span>
              </p>
              {friends
                .filter((f) => {
                  if (!hasFilters) return true;
                  if (qNorm && !f.full_name.toLowerCase().includes(qNorm)) return false;
                  if (uniNorm && !(f.institution || "").toLowerCase().includes(uniNorm)) return false;
                  if (locNorm && !(f.institution || "").toLowerCase().includes(locNorm)) return false;
                  if (courseNorm && !(f.course_year || "").toLowerCase().includes(courseNorm)) return false;
                  if (yearNorm && !(f.course_year || "").toLowerCase().includes(yearNorm)) return false;
                  return true;
                })
                .map((friend) => (
                  <button
                    key={friend.id}
                    type="button"
                    className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left hover:bg-[var(--sp-action-soft)]"
                    onClick={() => startWith(friend)}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--sp-action)] text-xs font-bold text-white">
                      {initials(friend.full_name)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">
                        {friend.full_name}
                      </span>
                      <span className="block truncate text-xs text-[var(--sp-ink-soft)]">
                        {friend.course_year}
                        {friend.institution ? ` · ${friend.institution}` : ""}
                      </span>
                    </span>
                  </button>
                ))}
            </div>
          )}
          {suggestions.length > 0 && (
            <div className="border-b border-[var(--sp-line)] px-2 py-2">
              <p className="px-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-[var(--sp-ink-soft)]">
                {hasFilters ? "Matches" : "Classmates"}
              </p>
              {suggestions.map((student) => (
                <button
                  key={student.id}
                  type="button"
                  className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left hover:bg-[var(--sp-action-soft)]"
                  onClick={() => startWith(student)}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--sp-action-soft)] text-xs font-bold text-[var(--sp-action-soft-ink)]">
                    {initials(student.full_name)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">{student.full_name}</span>
                    <span className="block truncate text-xs text-[var(--sp-ink-soft)]">
                      {student.course_year}
                      {student.institution ? ` · ${student.institution}` : ""}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {hasFilters && suggestions.length === 0 && (
            <p className="border-b border-[var(--sp-line)] px-4 py-3 text-xs text-[var(--sp-ink-soft)]">
              No matching users found.
            </p>
          )}
          {threads.length === 0 && (
            <p className="p-4 text-sm text-[var(--sp-ink-soft)]">No conversations yet. Choose a classmate to start one.</p>
          )}
          {visibleThreads.map((thread) => (
            <button
              key={thread.id}
              type="button"
              onClick={() => select(thread.id)}
              aria-current={thread.id === activeId ? "true" : undefined}
              className={`flex w-full items-center gap-2 border-b border-[var(--sp-line)] px-3 py-3 text-left ${
                thread.id === activeId ? "bg-[var(--sp-action-soft)]" : "hover:bg-[var(--sp-bg)]"
              }`}
            >
              <ChatAvatar threadId={thread.id} name={thread.classmate.full_name} hasAvatar={thread.has_avatar}
                online={chat.presenceFor(thread).online} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-[var(--sp-ink)]">{thread.classmate.full_name}</span>
                  {thread.last_message_at && <span className="shrink-0 text-[10px] text-[var(--sp-ink-soft)]">{relativeTime(thread.last_message_at)}</span>}
                </span>
                <span className="block truncate text-xs text-[var(--sp-ink-soft)]">
                  {thread.classmate.course_year}{thread.classmate.institution ? ` · ${thread.classmate.institution}` : ""}
                </span>
                <span className="mt-1 flex min-w-0 items-center gap-1">
                  <span className="min-w-0 flex-1 truncate text-sm text-[var(--sp-ink)]">
                    {chat.isTyping(thread.id, thread.classmate.id) ? "Typing…" : thread.preview || "No messages yet"}
                  </span>
                  {thread.unread_count > 0 && <span aria-label={`${thread.unread_count} unread messages`}
                    className="shrink-0 rounded-full bg-[var(--sp-action)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--sp-action-ink)]">
                    {thread.unread_count > 99 ? "99+" : thread.unread_count}
                  </span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      </aside>
      {active && profile ? (
        <DirectConversation key={`${profile.id}:${active.id}`} thread={active} accountId={profile.id}
          data={chat.conversation} loaded={chat.loaded} online={presence?.online ?? false} seen={presence?.seen}
          typing={chat.isTyping(active.id, active.classmate.id)} theme={theme} toggleTheme={toggleTheme}
          back={() => select(null)} onProfile={() => setProfileOpenId(active.classmate.id)}
          profileOpen={profileOpenId !== null} isCurrent={isCurrent} error={displayError}
          refresh={chat.refresh} onTyping={chat.typing} stopTyping={chat.stopTyping}
          onDeleted={(threadId) => {
            forget(threadId);
            setOpenedThread((current) => (current?.id === threadId ? null : current));
            select(null);
          }} />
      ) : (
        <div className="hidden min-h-0 flex-col p-4 md:flex">
          <h2 className="mb-3 text-base font-semibold text-[var(--sp-ink)]">Select a conversation</h2>
          <p className="rounded-2xl border border-dashed border-[var(--sp-line)] bg-[var(--sp-bg)] p-5 text-sm text-[var(--sp-ink-soft)]">
            Select a classmate on the left, or open a name in Global Chat, to study a concept one to one.
          </p>
        </div>
      )}
      {profileOpenId && (
        <StudentProfileCard
          studentId={profileOpenId}
          onClose={() => setProfileOpenId(null)}
        />
      )}
    </section>
  );
};

export default PersonalChats;
