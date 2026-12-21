import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bookmark, BookmarkX } from "lucide-react";
import { fetchSavedStudentChat, STUDENT_WORKSPACE_CHANGED, unpinStudentChat } from "../../../api/student";
import { STUDENT_PATHS } from "../routes";
import type { StudentChatMessage } from "../types";
import { card } from "../ui/tokens";

function roomLink(note: StudentChatMessage): string | null {
  if (note.channel_slug) return `${STUDENT_PATHS.community}/${encodeURIComponent(note.channel_slug)}`;
  return null;
}

const SavedNoteRow: React.FC<{
  note: StudentChatMessage;
  onRemove: () => void;
}> = ({ note, onRemove }) => {
  const href = roomLink(note);
  const when = note.created_at
    ? new Date(note.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "";

  return (
    <li className="flex gap-3 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm leading-6 text-[var(--sp-ink)]">{note.body || "(attachment)"}</p>
        <p className="text-xs text-[var(--sp-ink-soft)]">
          {note.author?.full_name ? `${note.author.full_name} · ` : ""}
          {when}
          {note.channel_slug ? ` · #${note.channel_slug}` : ""}
        </p>
        {href && (
          <Link to={href} className="text-xs font-semibold text-[var(--sp-action)] hover:underline">
            Open in chat
          </Link>
        )}
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[var(--sp-line)] px-2 text-xs font-semibold text-[var(--sp-ink-soft)] hover:text-[var(--sp-ink)]"
        aria-label="Remove saved note"
      >
        <BookmarkX size={14} aria-hidden="true" />
        Remove
      </button>
    </li>
  );
};

const StudentSavedNotes: React.FC = () => {
  const [notes, setNotes] = useState<StudentChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setNotes(await fetchSavedStudentChat());
    } catch {
      setError("Saved notes could not be loaded.");
      setNotes([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(STUDENT_WORKSPACE_CHANGED, load);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(STUDENT_WORKSPACE_CHANGED, load);
    };
  }, [load]);

  const remove = async (note: StudentChatMessage) => {
    try {
      await unpinStudentChat(note.id);
      setNotes((rows) => rows.filter((row) => row.id !== note.id));
    } catch {
      setError("That note could not be removed.");
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--sp-ink-soft)]">
        <Link to={STUDENT_PATHS.dashboard} className="font-semibold text-[var(--sp-action)] hover:underline">
          ← Back to dashboard
        </Link>
      </p>
      <section className={`${card} p-5 sm:p-6`}>
        <div className="flex items-center gap-2">
          <Bookmark size={20} className="text-[var(--sp-action)]" aria-hidden="true" />
          <h2 className="text-xl font-semibold text-[var(--sp-ink)]">Saved notes</h2>
        </div>
        <p className="mt-2 text-sm text-[var(--sp-ink-soft)]">
          Everything you bookmark in Communities or personal chats appears here.
        </p>
        {loading && <p className="mt-4 text-sm text-[var(--sp-ink-soft)]">Loading…</p>}
        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
        {!loading && !error && notes.length === 0 && (
          <p className="mt-4 text-sm text-[var(--sp-ink-soft)]">
            No saved notes yet. Tap the bookmark on any chat message to save it.
          </p>
        )}
        <ul className="mt-4 divide-y divide-[var(--sp-line)]">
          {notes.map((note) => (
            <SavedNoteRow key={note.id} note={note} onRemove={() => void remove(note)} />
          ))}
        </ul>
      </section>
    </div>
  );
};

export default StudentSavedNotes;