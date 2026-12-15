import React, { useEffect, useRef, useState } from "react";
import { Bookmark, X } from "lucide-react";
import {
  fetchSavedStudentChat,
  fetchStudentAttachment,
  fetchStudentChat,
  pinStudentChat,
  postStudentChat,
  unpinStudentChat,
} from "../../../api/student";
import type { StudentChatMessage, StudyTopic } from "../types";
import { STUDY_TOPICS } from "../types";
import { useStudentSession } from "../session";
import { clockTime, initials } from "../ui/format";
import { card } from "../ui/tokens";
import AttachmentComposer from "./AttachmentComposer";
import ChatAttachment from "./ChatAttachment";
import StudentProfileCard from "./StudentProfileCard";

const POLL_MS = 4000;
const STARTERS = [
  "Walk through the staging of heart failure.",
  "Share a one-page note on asthma management.",
  "What should we look for on a normal ECG?",
];

const chipClass = (active: boolean) =>
  [
    "rounded-full px-3 py-1 text-xs font-semibold",
    active
      ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
      : "bg-[var(--sp-bg)] text-[var(--sp-ink)] ring-1 ring-[var(--sp-line)]",
  ].join(" ");

const GlobalChat: React.FC = () => {
  const { profile } = useStudentSession();
  const [messages, setMessages] = useState<StudentChatMessage[]>([]);
  const [savedNotes, setSavedNotes] = useState<StudentChatMessage[]>([]);
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [filter, setFilter] = useState<StudyTopic | "All">("All");
  const [postTopic, setPostTopic] = useState<StudyTopic | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchStudentChat(filter === "All" ? null : filter)
        .then((rows) => {
          if (!cancelled) {
            setMessages(rows);
            setLoadError(null);
          }
        })
        .catch(() => {
          if (!cancelled) setLoadError("The discussion could not be loaded.");
        });
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [filter]);

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages]);

  const openSaved = () => {
    setSavedOpen(true);
    fetchSavedStudentChat()
      .then(setSavedNotes)
      .catch(() => setSavedNotes([]));
  };

  const send = async () => {
    if (sending) return;
    if (!postTopic) {
      setSendError("Choose a study topic.");
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      const created = await postStudentChat(body, file, postTopic);
      setMessages((current) => {
        if (filter !== "All" && created.topic !== filter) return current;
        return current.some((row) => row.id === created.id) ? current : [...current, created];
      });
      setBody("");
      setFile(null);
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setSendError(typeof detail === "string" ? detail : "The message could not be sent.");
    } finally {
      setSending(false);
    }
  };

  const togglePin = async (message: StudentChatMessage) => {
    setSendError(null);
    try {
      const updated = message.saved ? await unpinStudentChat(message.id) : await pinStudentChat(message.id);
      setMessages((current) => current.map((row) => (row.id === updated.id ? { ...row, saved: updated.saved } : row)));
      setSavedNotes((current) => {
        if (updated.saved) {
          return current.some((row) => row.id === updated.id) ? current : [updated, ...current];
        }
        return current.filter((row) => row.id !== updated.id);
      });
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setSendError(typeof detail === "string" ? detail : "The bookmark could not be updated.");
    }
  };

  return (
    <section className={`${card} flex h-[calc(100vh-6.25rem)] min-h-[28rem] flex-col`}>
      <header className="border-b border-[var(--sp-line)] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Global Chat</p>
            <h2 className="mt-1 text-xl font-semibold text-[var(--sp-ink)]">Student discussion</h2>
          </div>
          <button
            type="button"
            className="rounded-full bg-[var(--sp-action-soft)] px-3 py-1.5 text-sm font-semibold text-[var(--sp-action-soft-ink)]"
            onClick={openSaved}
          >
            Saved Study Notes
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter by study topic">
          <button type="button" className={chipClass(filter === "All")} onClick={() => setFilter("All")}>
            All
          </button>
          {STUDY_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              className={chipClass(filter === topic)}
              onClick={() => setFilter(topic)}
            >
              {topic}
            </button>
          ))}
        </div>
      </header>
      <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
        {messages.length === 0 && filter === "All" && (
          <div className="rounded-2xl border border-dashed border-[var(--sp-line)] bg-[var(--sp-bg)] p-5">
            <p className="text-base font-semibold text-[var(--sp-ink)]">Start the class discussion</p>
            <p className="mt-1 text-sm leading-6 text-[var(--sp-ink-soft)]">
              Share a clinical concept, a study PDF, or a short clip.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              {STARTERS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="rounded-xl bg-[var(--sp-surface)] px-3 py-2 text-left text-sm font-medium text-[var(--sp-ink)] ring-1 ring-[var(--sp-line)] hover:bg-[var(--sp-action-soft)]"
                  onClick={() => setBody(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.length === 0 && filter !== "All" && (
          <p className="text-sm text-[var(--sp-ink-soft)]">No notes in {filter} yet. Untagged notes stay under All.</p>
        )}
        {messages.map((message) => {
          const mine = profile?.id === message.author.id;
          return (
            <article key={message.id} className={`flex gap-3 ${mine ? "flex-row-reverse" : ""}`}>
              {!mine && (
                <button
                  type="button"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--sp-action-soft)] text-sm font-bold text-[var(--sp-action-soft-ink)]"
                  aria-label={`View ${message.author.full_name}`}
                  onClick={() => setProfileId(message.author.id)}
                >
                  {initials(message.author.full_name)}
                </button>
              )}
              <div className={`min-w-0 max-w-[85%] ${mine ? "items-end" : ""}`}>
                {!mine && (
                  <button type="button" className="text-left" onClick={() => setProfileId(message.author.id)}>
                    <span className="block text-sm font-semibold text-[var(--sp-ink)]">{message.author.full_name}</span>
                    <span className="text-xs text-[var(--sp-ink-soft)]">
                      {message.author.course_year}
                      {message.author.institution ? ` · ${message.author.institution}` : ""}
                    </span>
                  </button>
                )}
                <div
                  className={`mt-1 rounded-2xl px-3 py-2 ${
                    mine
                      ? "bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]"
                      : "border border-[var(--sp-line)] bg-[var(--sp-surface)] text-[var(--sp-ink)]"
                  }`}
                >
                  {message.topic && (
                    <p className="mb-1 text-[11px] font-bold uppercase tracking-wide opacity-70">{message.topic}</p>
                  )}
                  {message.body && <p className="whitespace-pre-wrap text-sm">{message.body}</p>}
                  {message.attachment && (
                    <ChatAttachment
                      cacheKey={message.id}
                      attachment={message.attachment}
                      load={() => fetchStudentAttachment(message.id)}
                    />
                  )}
                </div>
                <div className={`mt-1 flex items-center gap-2 ${mine ? "justify-end" : ""}`}>
                  <p className="text-[11px] text-[var(--sp-ink-soft)]">{clockTime(message.created_at)}</p>
                  <button
                    type="button"
                    aria-pressed={message.saved}
                    aria-label={message.saved ? "Remove saved note" : "Save study note"}
                    className="text-[var(--sp-action)]"
                    onClick={() => void togglePin(message)}
                  >
                    <Bookmark size={14} className={message.saved ? "fill-current" : ""} />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      {(loadError || sendError) && (
        <p className="px-4 text-sm text-[var(--sp-ink-soft)]">{sendError || loadError}</p>
      )}
      <div className="flex flex-wrap gap-2 px-3 pt-3 sm:px-4" role="group" aria-label="Study topic for this post">
        {STUDY_TOPICS.map((topic) => (
          <button
            key={topic}
            type="button"
            className={chipClass(postTopic === topic)}
            onClick={() => setPostTopic(topic)}
          >
            {topic}
          </button>
        ))}
      </div>
      <AttachmentComposer
        body={body}
        onBody={setBody}
        file={file}
        onFile={setFile}
        placeholder="Share a concept, a note, or a short clip"
        sending={sending}
        onSubmit={() => void send()}
      />
      {profileId && <StudentProfileCard studentId={profileId} onClose={() => setProfileId(null)} />}
      {savedOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close saved notes"
            className="absolute inset-0 bg-black/40"
            onClick={() => setSavedOpen(false)}
          />
          <aside className="relative flex h-full w-full max-w-md flex-col overflow-y-auto bg-[var(--sp-surface)] p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Private</p>
                <h2 className="mt-1 text-lg font-semibold text-[var(--sp-ink)]">Saved Study Notes</h2>
              </div>
              <button type="button" aria-label="Close" className="rounded-lg p-1 text-[var(--sp-ink)]" onClick={() => setSavedOpen(false)}>
                <X size={18} />
              </button>
            </div>
            {savedNotes.length === 0 ? (
              <p className="mt-6 text-sm text-[var(--sp-ink-soft)]">Notes you bookmark stay on this list only for you.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {savedNotes.map((note) => (
                  <li key={note.id} className="rounded-2xl border border-[var(--sp-line)] p-3">
                    <p className="text-xs font-semibold text-[var(--sp-ink-soft)]">
                      {note.topic ?? "All"} · {note.author.full_name}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--sp-ink)]">{note.body}</p>
                    <button
                      type="button"
                      className="mt-2 text-xs font-semibold text-[var(--sp-action)]"
                      onClick={() => void togglePin({ ...note, saved: true })}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      )}
    </section>
  );
};

export default GlobalChat;
