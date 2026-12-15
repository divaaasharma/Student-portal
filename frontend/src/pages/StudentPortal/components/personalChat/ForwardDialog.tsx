import { useEffect, useRef, useState } from "react";
import { Forward, Search } from "lucide-react";
import { forwardDirectMessage, searchClassmates } from "../../../../api/student";
import type { StudentDirectMessage, StudentPublicProfile } from "../../types";
import { ChatDialog } from "./ChatControls";
import { errorText, messageAttachments, primaryButton, requestId } from "./chatUtils";

const maxRecipients = 20;

export default function ForwardDialog({ threadId, message, accountId, close, sent }: {
  threadId: string; message: StudentDirectMessage; accountId: string; close: () => void; sent: () => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; students: StudentPublicProfile[]; error: boolean } | null>(null);
  const [selected, setSelected] = useState<StudentPublicProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const operation = useRef<{ ids: string; id: string } | null>(null);
  const alive = useRef(true);
  const busy = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const search = query.trim();
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      searchClassmates({ q: search, for_direct: true }).then((students) => {
        if (active) setResult({ query: search, students: students.filter((entry) => entry.id !== accountId), error: false });
      }).catch(() => {
        if (active) setResult({ query: search, students: [], error: true });
      });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, accountId, attempt]);
  const toggle = (student: StudentPublicProfile) => {
    setError(null);
    setSelected((rows) => rows.some((row) => row.id === student.id)
      ? rows.filter((row) => row.id !== student.id) : rows.length < maxRecipients ? [...rows, student] : rows);
  };
  const submit = async () => {
    if (!selected.length || busy.current) return;
    const ids = selected.map((student) => student.id).sort();
    const fingerprint = ids.join(",");
    setError(null);
    setPending(true);
    busy.current = true;
    try {
      const id = operation.current?.ids === fingerprint ? operation.current.id : requestId();
      operation.current = { ids: fingerprint, id };
      await forwardDirectMessage(threadId, message.id, ids, id);
      if (alive.current) sent();
    } catch (reason) {
      if (alive.current) setError(errorText(reason, "Forwarding failed. You can retry without duplicating this request."));
    } finally {
      busy.current = false;
      if (alive.current) setPending(false);
    }
  };
  return (
    <ChatDialog title="Forward message" close={() => { if (!busy.current) close(); }} dismissible={!pending}>
      <div className="mb-3 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2 text-sm">
        <p className="font-semibold">{message.author.full_name}</p>
        {message.body && <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words">{message.body}</p>}
        {messageAttachments(message).map((file) => <p key={file.id} className="truncate text-xs" title={file.filename}>{file.filename}</p>)}
      </div>
      <label className="flex items-center gap-2 rounded-xl border border-[var(--sp-line)] px-3 py-2 focus-within:border-[var(--sp-action)]">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Search for students to forward to</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search students…"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
      </label>
      {selected.length > 0 && (
        <div className="my-2 flex max-h-20 flex-wrap gap-1 overflow-auto" aria-label="Selected recipients">
          {selected.map((student) => <button key={student.id} type="button" disabled={pending}
            className="rounded-full bg-[var(--sp-action-soft)] px-2 py-1 text-xs text-[var(--sp-action-soft-ink)]"
            aria-label={`Remove ${student.full_name}`} onClick={() => toggle(student)}>{student.full_name} ×</button>)}
        </div>
      )}
      <div className="my-2 max-h-52 overflow-auto">
        {result?.query !== search ? <p role="status" className="p-2 text-xs">Searching…</p>
          : result.error ? <button type="button" className="p-2 text-sm underline"
            onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>Search failed. Retry</button>
            : result.students.length === 0 ? <p className="p-2 text-sm">No matching students.</p>
              : result.students.map((student) => {
                const checked = selected.some((row) => row.id === student.id);
                return <label key={student.id} className="flex items-center gap-2 rounded-lg p-2 text-sm hover:bg-[var(--sp-bg)]">
                  <input type="checkbox" checked={checked} disabled={pending || (!checked && selected.length >= maxRecipients)}
                    onChange={() => toggle(student)} />
                  <span className="min-w-0 flex-1 break-words">{student.full_name}
                    {student.institution && <span className="block text-xs text-[var(--sp-ink-soft)]">{student.institution}</span>}
                  </span>
                </label>;
              })}
      </div>
      {error && <p role="alert" className="mb-2 text-sm">{error}</p>}
      <button type="button" className={`${primaryButton} ml-auto flex items-center gap-2`} disabled={pending || !selected.length}
        onClick={() => void submit()}><Forward size={16} /> {pending ? "Forwarding…" : `Forward${selected.length ? ` to ${selected.length}` : ""}`}</button>
    </ChatDialog>
  );
}
