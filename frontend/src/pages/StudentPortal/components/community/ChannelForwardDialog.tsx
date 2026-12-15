import { useEffect, useRef, useState } from "react";
import { Forward, Search } from "lucide-react";
import { fetchChannelForwardTargets, forwardChannelMessage } from "../../../../api/student";
import { readModerationWarning, type CommunityModerationWarning } from "../../../../api/communityModeration";
import type { StudentCommunityForwardTargets, StudentCommunityMessage } from "../../types";
import { ChatDialog } from "../personalChat/ChatControls";
import { errorText, primaryButton, requestId } from "../personalChat/chatUtils";
import { channelAttachments } from "./channelMedia";
import { ModerationWarningDialog } from "./CommunityModerationDialogs";

const MAX_TARGETS = 20;
const roomLabels = { general: "General room", specialty: "Study specialty", private_group: "Study group" };

type Target = { type: "room" | "student"; id: string; name: string; detail?: string };
const targetKey = (target: Target) => `${target.type}:${target.id}`;

export default function ChannelForwardDialog({ channelSlug, message, requestKeys, close, sent }: {
  channelSlug: string;
  message: StudentCommunityMessage;
  requestKeys: Map<string, string>;
  close: () => void;
  sent: () => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; targets: StudentCommunityForwardTargets | null } | null>(null);
  const [selected, setSelected] = useState<Target[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<CommunityModerationWarning | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const operation = useRef<AbortController | null>(null);
  const search = query.trim();

  useEffect(() => () => operation.current?.abort(), []);

  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      fetchChannelForwardTargets(channelSlug, search, request.signal).then(
        (targets) => { if (!request.signal.aborted) setResult({ query: search, targets }); },
        () => { if (!request.signal.aborted) setResult({ query: search, targets: null }); },
      );
    }, 250);
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [channelSlug, search, attempt]);

  const toggle = (target: Target) => {
    if (operation.current) return;
    setError(null);
    setSelected((rows) => rows.some((row) => targetKey(row) === targetKey(target))
      ? rows.filter((row) => targetKey(row) !== targetKey(target))
      : rows.length < MAX_TARGETS ? [...rows, target] : rows);
  };

  const submit = async () => {
    if (!selected.length || operation.current) return;
    const request = new AbortController();
    operation.current = request;
    setError(null);
    setPending(true);
    try {
      const recipient_ids = selected.filter((target) => target.type === "student").map((target) => target.id).sort();
      const room_slugs = selected.filter((target) => target.type === "room").map((target) => target.id).sort();
      const fingerprint = JSON.stringify([message.id, recipient_ids, room_slugs]);
      const client_request_id = requestKeys.get(fingerprint) ?? requestId();
      requestKeys.set(fingerprint, client_request_id);
      await forwardChannelMessage(channelSlug, message.id, { recipient_ids, room_slugs, client_request_id }, request.signal);
      requestKeys.delete(fingerprint);
      if (!request.signal.aborted) sent();
    } catch (reason) {
      if (!request.signal.aborted) {
        const moderation = readModerationWarning(reason);
        if (moderation) setWarning(moderation);
        else setError(errorText(reason, "Forwarding failed. You can retry without duplicating this request."));
      }
    } finally {
      operation.current = null;
      if (!request.signal.aborted) setPending(false);
    }
  };

  const renderTarget = (target: Target) => {
    const key = targetKey(target);
    const checked = selected.some((row) => targetKey(row) === key);
    return (
      <label key={key} className="flex items-center gap-2 rounded-lg p-2 text-sm hover:bg-[var(--sp-bg)]">
        <input type="checkbox" checked={checked} disabled={pending || (!checked && selected.length >= MAX_TARGETS)}
          onChange={() => toggle(target)} />
        <span className="min-w-0 flex-1 break-words">{target.name}
          {target.detail && <span className="block text-xs text-[var(--sp-ink-soft)]">{target.detail}</span>}
        </span>
      </label>
    );
  };
  const targets = result?.targets;

  if (warning) return <ModerationWarningDialog warning={warning} forwarding
    close={close} onEdit={() => setWarning(null)} />;

  return (
    <ChatDialog title="Forward message" close={() => { if (!operation.current) close(); }} dismissible={!pending}>
      <div className="mb-3 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2 text-sm">
        <p className="font-semibold">{message.author.full_name}</p>
        {message.body && <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.body}</p>}
        {channelAttachments(message).map(({ attachment }) => (
          <p key={attachment.id} className="truncate text-xs" title={attachment.filename}>{attachment.filename}</p>
        ))}
      </div>
      <label className="flex items-center gap-2 rounded-xl border border-[var(--sp-line)] px-3 py-2 focus-within:border-[var(--sp-action)]">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Search rooms and students</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search rooms and students…"
          disabled={pending} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
      </label>
      {selected.length > 0 && (
        <div className="my-2 flex max-h-20 flex-wrap gap-1 overflow-auto" aria-label="Selected recipients">
          {selected.map((target) => <button key={targetKey(target)} type="button" disabled={pending}
            className="rounded-full bg-[var(--sp-action-soft)] px-2 py-1 text-xs text-[var(--sp-action-soft-ink)]"
            aria-label={`Remove ${target.name}`} onClick={() => toggle(target)}>{target.name} ×</button>)}
        </div>
      )}
      <div className="my-2 max-h-52 overflow-auto">
        {result?.query !== search ? <p role="status" className="p-2 text-xs">Searching…</p>
          : !targets ? <button type="button" className="p-2 text-sm underline" disabled={pending}
            onClick={() => { setResult(null); setAttempt((value) => value + 1); }}>Search failed. Retry</button>
            : !targets.rooms.length && !targets.students.length ? <p className="p-2 text-sm">No matching rooms or students.</p>
              : <>
                {targets.rooms.length > 0 && <fieldset>
                  <legend className="px-2 pt-1 text-xs font-semibold text-[var(--sp-ink-soft)]">Rooms</legend>
                  {targets.rooms.map((room) => renderTarget({ type: "room", id: room.slug, name: room.name, detail: roomLabels[room.kind] }))}
                </fieldset>}
                {targets.students.length > 0 && <fieldset>
                  <legend className="px-2 pt-1 text-xs font-semibold text-[var(--sp-ink-soft)]">Students</legend>
                  {targets.students.map((student) => renderTarget({ type: "student", id: student.id, name: student.full_name, detail: student.institution }))}
                </fieldset>}
              </>}
      </div>
      {selected.length === MAX_TARGETS && <p role="status" className="mb-2 text-xs">You can forward to up to 20 rooms and students at a time.</p>}
      {error && <p role="alert" className="mb-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <button type="button" className={`${primaryButton} ml-auto flex items-center gap-2`} disabled={pending || !selected.length}
        onClick={() => void submit()}><Forward size={16} aria-hidden="true" /> {pending ? "Forwarding…" : `Forward${selected.length ? ` to ${selected.length}` : ""}`}</button>
    </ChatDialog>
  );
}
