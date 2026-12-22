import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Check, CheckCheck, Copy, Ellipsis, Forward, Moon, Pin, PinOff, Reply, Share2, Sun, Trash2, UserRound, Video,
} from "lucide-react";
import { deleteDirectMessage, deleteDirectThread, setDirectPin, startDirectVideoCall } from "../../../../api/student";
import type { StudentDirectConversation as Conversation, StudentDirectMessage, StudentDirectThread } from "../../types";
import { STUDENT_PATHS } from "../../routes";
import { relativeTime } from "../../ui/format";
import PersonalCallStage, { type PersonalCallPhase } from "../PersonalCallStage";
import { ChatDialog, ChatMenu } from "./ChatControls";
import { ChatAvatar, DirectAttachmentView, ImageLightbox } from "./ChatMedia";
import DirectComposer from "./DirectComposer";
import ForwardDialog from "./ForwardDialog";
import { errorText, iconButton, messageAttachments, messagePreview } from "./chatUtils";
import { useVisibleReads } from "./useVisibleReads";

type Props = {
  thread: StudentDirectThread;
  accountId: string;
  data: Conversation;
  loaded: boolean;
  online: boolean;
  seen?: string | null;
  typing: boolean;
  theme: string;
  toggleTheme: () => void;
  refresh: () => void;
  onTyping: (id: string, value: string) => void;
  stopTyping: () => void;
  back: () => void;
  onProfile: () => void;
  profileOpen: boolean;
  isCurrent: () => boolean;
  error?: string | null;
  onDeleted?: (threadId: string) => void;
};

function readCleared(key: string) {
  try {
    const data: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return new Set<string>(Array.isArray(data) ? data.filter((id): id is string => typeof id === "string") : []);
  } catch { return new Set<string>(); }
}

function Receipt({ message }: { message: StudentDirectMessage }) {
  const label = message.read_at ? "Read" : message.delivered_at ? "Delivered" : "Sent";
  const Mark = message.read_at || message.delivered_at ? CheckCheck : Check;
  return (
    <span role="img" aria-label={label} title={label} className={message.read_at ? "text-blue-600 dark:text-blue-400" : "text-[var(--sp-ink-soft)]"}>
      <Mark size={16} aria-hidden="true" />
    </span>
  );
}

export default function DirectConversation({
  thread, accountId, data, loaded, online, seen, typing, theme, toggleTheme, refresh, onTyping, stopTyping, back,
  onProfile, profileOpen, isCurrent, error: loadError, onDeleted,
}: Props) {
  const threadId = thread.id;
  const storageKey = `dkai:student:cleared-dm-ids:${accountId}:${threadId}`;
  const [cleared, setCleared] = useState(() => readCleared(storageKey));
  const [reply, setReply] = useState<StudentDirectMessage | null>(null);
  const [forward, setForward] = useState<StudentDirectMessage | null>(null);
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [callPhase, setCallPhase] = useState<PersonalCallPhase>("idle");
  const [callSession, setCallSession] = useState<{ token: string; livekitUrl: string } | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const callEpoch = useRef(0);
  const busyAction = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pinnedToBottom = useRef(true);
  const highlightTimer = useRef<number | undefined>(undefined);
  const { messages, pins } = data;
  const visible = useMemo(() => messages.filter((row) => !cleared.has(row.id)), [messages, cleared]);
  const byId = useMemo(() => new Map(visible.map((row) => [row.id, row])), [visible]);
  const visiblePins = pins.filter((pin) => byId.has(pin.message_id));
  const pinned = new Set(visiblePins.map((pin) => pin.message_id));
  const images = useMemo(() => visible.flatMap((message) => messageAttachments(message)
    .filter((attachment) => attachment.kind === "image").map((attachment) => ({ messageId: message.id, attachment }))), [visible]);
  const keyOf = (item: (typeof images)[number]) => `${item.messageId}:${item.attachment.id}`;
  const imageIndex = imageKey ? images.findIndex((item) => keyOf(item) === imageKey) : -1;
  const unreadIds = visible.filter((message) => message.author.id !== accountId && !message.read_at).map((message) => message.id);
  useVisibleReads(threadId, scroller, unreadIds, loaded && !profileOpen && !forward && imageIndex < 0, refresh, isCurrent);

  const lastMessageId = visible[visible.length - 1]?.id;
  useEffect(() => {
    if (loaded && reply && !byId.has(reply.id)) {
      setReply(null);
      setNotice("The original message is no longer available.");
    }
  }, [byId, loaded, reply]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (loaded && box && pinnedToBottom.current) box.scrollTop = box.scrollHeight;
  }, [loaded, lastMessageId]);
  useEffect(() => () => {
    callEpoch.current += 1;
    window.clearTimeout(highlightTimer.current);
  }, []);

  const clear = () => {
    const next = new Set([...cleared, ...messages.map((row) => row.id)].slice(-500));
    setCleared(next);
    setReply(null);
    setImageKey(null);
    setNotice("Chat cleared on this device.");
    setActionError(null);
    try { window.localStorage.setItem(storageKey, JSON.stringify([...next])); } catch {}
  };
  const deleteChat = async () => {
    if (busyAction.current) return;
    busyAction.current = true;
    setBusy("delete-thread");
    setActionError(null);
    setNotice(null);
    try {
      await deleteDirectThread(threadId);
      try { window.localStorage.removeItem(storageKey); } catch {}
      if (isCurrent()) {
        setConfirmDelete(false);
        onDeleted?.(threadId);
        back();
      }
    } catch (reason) {
      if (isCurrent()) {
        setConfirmDelete(false);
        setActionError(errorText(reason, "Could not delete this chat."));
      }
    } finally {
      busyAction.current = false;
      if (isCurrent()) setBusy(null);
    }
  };
  const jump = (id: string) => {
    const box = scroller.current;
    const target = document.getElementById(`direct-${threadId}-${id}`);
    if (!box || !target || !box.contains(target)) {
      setActionError("That message is not available in this chat view.");
      return;
    }
    setActionError(null);
    pinnedToBottom.current = false;
    const viewport = box.getBoundingClientRect();
    const message = target.getBoundingClientRect();
    box.scrollTop += message.top - viewport.top - Math.max(0, (box.clientHeight - message.height) / 2);
    target.focus({ preventScroll: true });
    setHighlighted(id);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlighted(null), 2000);
  };
  const mutate = async (id: string, operation: () => Promise<void>, fallback: string) => {
    if (busyAction.current) return;
    busyAction.current = true;
    setBusy(id);
    setActionError(null);
    setNotice(null);
    try {
      await operation();
      refresh();
    } catch (reason) {
      if (isCurrent()) setActionError(errorText(reason, fallback));
    } finally {
      busyAction.current = false;
      if (isCurrent()) setBusy(null);
    }
  };
  const copyText = async (text: string) => {
    setActionError(null);
    setNotice(null);
    try {
      await navigator.clipboard.writeText(text);
      if (isCurrent()) setNotice("Message copied.");
    } catch {
      if (isCurrent()) setActionError("Could not copy this message. Select its text to copy it manually.");
    }
  };
  const shareProfile = async () => {
    const person = thread.classmate;
    const url = `${window.location.origin}${STUDENT_PATHS.messages}?with=${encodeURIComponent(person.id)}`;
    const details = [person.full_name, person.course_year, person.institution].filter(Boolean).join(" · ");
    const text = `${details}\n${url}`;
    setActionError(null);
    setNotice(null);
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: person.full_name, text: details, url });
        if (isCurrent()) setNotice("Profile shared.");
        return;
      }
      await navigator.clipboard.writeText(text);
      if (isCurrent()) setNotice("Profile link copied.");
    } catch (reason) {
      if ((reason as Error)?.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(text);
        if (isCurrent()) setNotice("Profile link copied.");
      } catch {
        if (isCurrent()) setActionError("Could not share this profile. Copy the name from the chat header instead.");
      }
    }
  };
  const callBusy = callPhase === "connecting" || callPhase === "connected" || callPhase === "reconnecting";
  const startVideo = async () => {
    if (callBusy) return;
    const epoch = ++callEpoch.current;
    setCallPhase("connecting");
    setCallError(null);
    try {
      const session = await startDirectVideoCall(threadId);
      if (epoch !== callEpoch.current || !isCurrent()) return;
      setCallSession(session);
      refresh();
    } catch (reason) {
      if (epoch !== callEpoch.current || !isCurrent()) return;
      setCallPhase("ended");
      setCallError(errorText(reason, "The video call could not be started."));
    }
  };
  const hangup = useCallback(() => {
    callEpoch.current += 1;
    setCallSession(null);
    setCallPhase("ended");
  }, []);
  const reportCallError = useCallback((message: string | null) => {
    setCallError((current) => !message ? null : !current || current.includes(message) ? current ?? message : `${current} ${message}`);
  }, []);
  const seenLabel = seen && Number.isFinite(Date.parse(seen))
    ? `Last seen ${relativeTime(seen).replace(/^Just now$/, "just now")}` : "Offline";

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <header className="relative z-30 flex shrink-0 items-center gap-1 border-b border-[var(--sp-line)] bg-[var(--sp-surface)] px-2 py-2 sm:gap-2 sm:px-4">
        <button type="button" className={`${iconButton} md:hidden`} aria-label="Back to personal chats" onClick={back}><ArrowLeft size={20} /></button>
        <button type="button" onClick={onProfile} aria-label={`View ${thread.classmate.full_name} profile`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-1 text-left hover:bg-[var(--sp-bg)]">
          <ChatAvatar key={threadId} threadId={threadId} name={thread.classmate.full_name} hasAvatar={thread.has_avatar} online={online} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-[var(--sp-ink)] sm:text-base">{thread.classmate.full_name}</span>
            <span className={`block truncate text-xs ${online || typing ? "text-[var(--sp-action)]" : "text-[var(--sp-ink-soft)]"}`}
              title={typing ? `${thread.classmate.full_name} is typing…` : seen && !online ? new Date(seen).toLocaleString() : undefined}
              aria-live="polite">
              {typing ? <><span className="sr-only">{thread.classmate.full_name} is typing…</span><span aria-hidden="true">Typing…</span></>
                : online ? "Online" : seenLabel}
            </span>
          </span>
        </button>
        <button type="button" onClick={() => void startVideo()} disabled={callBusy || thread.classmate.can_message === false} aria-label="Start video call"
          title="Start video call" className={`${iconButton} text-[var(--sp-action)]`}>
          <Video size={18} />
          <span className="ml-1 hidden text-xs font-semibold lg:inline">
            {callPhase === "connecting" ? "Connecting…" : callPhase === "reconnecting" ? "Reconnecting…" : callPhase === "connected" ? "In call" : "Video"}
          </span>
        </button>
        <button type="button" className={iconButton} onClick={toggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
          {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <ChatMenu label="Chat options" icon={<Ellipsis size={19} />} items={[
          {
            label: "Share profile",
            icon: <Share2 size={16} />,
            action: () => void shareProfile(),
          },
          {
            label: "View profile",
            icon: <UserRound size={16} />,
            action: onProfile,
            divider: true,
          },
          { label: "Clear chat on this device", icon: <Trash2 size={16} />, action: clear, disabled: !visible.length },
          {
            label: `Delete chat with ${thread.classmate.full_name.split(" ")[0] || "this person"}`,
            icon: <Trash2 size={16} />,
            action: () => setConfirmDelete(true),
            disabled: Boolean(busy),
            destructive: true,
            divider: true,
          },
        ]} />
      </header>
      {confirmDelete && (
        <ChatDialog title="Delete personal chat?" close={() => !busy && setConfirmDelete(false)} dismissible={!busy}>
          <p className="text-sm text-[var(--sp-ink-soft)]">
            Remove your chat with <span className="font-semibold text-[var(--sp-ink)]">{thread.classmate.full_name}</span> from
            Personal Chats? This hides the conversation for you. They keep their copy unless they delete it too.
          </p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="rounded-xl border border-[var(--sp-line)] px-3 py-2 text-sm font-semibold text-[var(--sp-ink)] hover:bg-[var(--sp-bg)] disabled:opacity-40"
              disabled={Boolean(busy)}
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40"
              disabled={Boolean(busy)}
              onClick={() => void deleteChat()}
            >
              {busy === "delete-thread" ? "Deleting…" : "Delete chat"}
            </button>
          </div>
        </ChatDialog>
      )}
      {callSession && callBusy && <PersonalCallStage token={callSession.token} serverUrl={callSession.livekitUrl}
        onPhase={setCallPhase} onError={reportCallError} onHangup={hangup} />}
      {(callError || callPhase === "ended") && <p role="status" className="border-b border-[var(--sp-line)] px-3 py-1 text-sm text-[var(--sp-ink-soft)]">{callError ?? "Call ended."}</p>}
      {visiblePins.length > 0 && (
        <section aria-label="Pinned messages" className="flex max-h-24 shrink-0 flex-col overflow-auto border-b border-[var(--sp-line)] bg-[var(--sp-bg)]">
          {visiblePins.map((pin) => <button key={pin.message_id} type="button" onClick={() => jump(pin.message_id)}
            className="flex min-w-0 items-center gap-2 px-3 py-1 text-left text-xs text-[var(--sp-ink)] hover:bg-[var(--sp-action-soft)]">
            <Pin size={15} className="shrink-0 text-[var(--sp-action)]" />
            <span className="min-w-0 break-words"><span className="font-semibold">Pinned by {pin.pinned_by.full_name}</span>
              <span className="block truncate">{messagePreview(byId.get(pin.message_id)!)}</span></span>
          </button>)}
        </section>
      )}
      <div ref={scroller} aria-label="Conversation messages" className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 py-3 sm:px-4"
        onScroll={(event) => {
          const box = event.currentTarget;
          pinnedToBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 72;
        }}>
        {!loaded ? <p role="status" className="text-sm text-[var(--sp-ink-soft)]">{loadError || "Loading conversation…"}</p>
          : !visible.length && <p className="text-sm text-[var(--sp-ink-soft)]">No messages in this chat view.</p>}
        {visible.map((message) => {
          const mine = accountId === message.author.id;
          const isPinned = pinned.has(message.id);
          const when = message.created_at ? new Date(message.created_at) : null;
          return (
            <article key={message.id} id={`direct-${threadId}-${message.id}`} tabIndex={-1}
              className={`flex items-center gap-0.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[var(--sp-action)] ${mine ? "justify-end" : ""} ${highlighted === message.id ? "ring-2 ring-[var(--sp-action)]" : ""}`}>
              <div data-direct-unread={!mine && !message.read_at ? message.id : undefined}
                className={`min-w-0 max-w-[calc(100%-2.5rem)] rounded-2xl px-3 py-2 text-sm sm:max-w-[80%] ${mine
                  ? "bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]"
                  : "border border-[var(--sp-line)] bg-[var(--sp-surface)] text-[var(--sp-ink)]"}`}>
                {!mine && <p className="mb-1 text-xs font-semibold">{message.author.full_name}</p>}
                {message.forwarded && <p className="mb-1 flex items-center gap-1 text-xs italic"><Forward size={14} /> Forwarded</p>}
                {message.reply_to && <button type="button" onClick={() => jump(message.reply_to!.id)}
                  className="mb-1 block w-full min-w-0 rounded-md border-l-2 border-[var(--sp-action)] bg-[var(--sp-bg)] px-2 py-1 text-left text-xs text-[var(--sp-ink)] hover:underline">
                  <span className="block truncate font-semibold">{message.reply_to.author_name}</span>
                  <span className="block truncate">{message.reply_to.preview}</span>
                </button>}
                {message.body && <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.body}</p>}
                {messageAttachments(message).map((attachment) => <DirectAttachmentView key={`${message.id}:${attachment.id}`}
                  threadId={threadId} item={{ messageId: message.id, attachment }}
                  openImage={() => setImageKey(`${message.id}:${attachment.id}`)} />)}
                <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[var(--sp-ink-soft)]">
                  {isPinned && <span title="Pinned"><Pin size={12} aria-label="Pinned" /></span>}
                  {when && Number.isFinite(when.valueOf()) && <time dateTime={message.created_at!} title={when.toLocaleString()}>
                    {when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time>}
                  {mine && <Receipt message={message} />}
                </div>
              </div>
              <ChatMenu label="Message actions" icon={<Ellipsis size={17} />}
                items={[
                  { label: "Reply", icon: <Reply size={15} />, action: () => { setReply(message); input.current?.focus(); } },
                  { label: "Forward", icon: <Forward size={15} />, action: () => setForward(message) },
                  { label: isPinned ? "Unpin message" : "Pin message", icon: isPinned ? <PinOff size={15} /> : <Pin size={15} />,
                    disabled: Boolean(busy), action: () => void mutate(message.id, () => setDirectPin(threadId, message.id, !isPinned), "Could not update the pin.") },
                  ...(message.body ? [{ label: "Copy text", icon: <Copy size={15} />, action: () => void copyText(message.body!) }] : []),
                  ...(mine ? [{ label: "Delete message", icon: <Trash2 size={15} />, disabled: Boolean(busy),
                    action: () => void mutate(message.id, () => deleteDirectMessage(threadId, message.id), "Could not delete the message.") }] : []),
                ]} />
            </article>
          );
        })}
      </div>
      {(actionError || notice || (loaded && loadError)) && <p role={actionError ? "alert" : "status"} className="px-3 py-1 text-xs text-[var(--sp-ink-soft)]">
        {actionError || notice || loadError}
      </p>}
      {thread.classmate.can_message === false ? (
        <p role="status" className="shrink-0 border-t border-[var(--sp-line)] bg-[var(--sp-bg)] px-4 py-3 text-center text-sm font-medium text-[var(--sp-ink-soft)]">
          Messaging is unavailable because one of you has blocked the other or disabled direct messages.
        </p>
      ) : (
        <DirectComposer threadId={threadId} reply={reply} cancelReply={() => setReply(null)} onTyping={(text) => onTyping(threadId, text)}
          stopTyping={stopTyping} isCurrent={isCurrent} bodyRef={input}
          onSent={() => { pinnedToBottom.current = true; setNotice(null); setActionError(null); refresh(); }} />
      )}
      {forward && <ForwardDialog threadId={threadId} message={forward} accountId={accountId} close={() => setForward(null)}
        sent={() => { setForward(null); setNotice("Message forwarded."); refresh(); }} />}
      {imageIndex >= 0 && <ImageLightbox threadId={threadId} items={images} index={imageIndex} close={() => setImageKey(null)}
        select={(index) => setImageKey(keyOf(images[index]))} />}
    </div>
  );
}
