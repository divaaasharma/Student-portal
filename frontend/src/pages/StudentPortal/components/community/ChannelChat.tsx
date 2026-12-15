import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Copy, Ellipsis, Flag, Forward, HelpCircle, MoreVertical, Reply, Share2, Trash2, Upload, X } from "lucide-react";
import { useParams, useSearchParams } from "react-router-dom";
import { useTheme } from "../../../../contexts/ThemeContext";
import {
  deleteChannelMessage,
  fetchChannelMessages,
  fetchSavedStudentChat,
  joinStudentCommunityChannel,
  pinStudentChat,
  postChannelMessage,
  unpinStudentChat,
} from "../../../../api/student";
import { readModerationWarning, type CommunityModerationWarning } from "../../../../api/communityModeration";
import { STUDENT_PATHS } from "../../routes";
import type { StudentChatMessage, StudentCommunityChannel, StudentCommunityMessage } from "../../types";
import { useStudentSession } from "../../session";
import { clockTime, initials } from "../../ui/format";
import { card, portalThemeStyle } from "../../ui/tokens";
import StudentProfileCard from "../StudentProfileCard";
import { ChatDialog, ChatMenu } from "../personalChat/ChatControls";
import { ChatAttachmentView, ImageLightbox, type AttachmentItem } from "../personalChat/ChatMedia";
import { errorText, fileSize, iconButton, requestId, secondaryButton } from "../personalChat/chatUtils";
import ChannelComposer from "./ChannelComposer";
import ChannelForwardDialog from "./ChannelForwardDialog";
import { channelAttachments, loadChannelAttachment, stageCommunityFiles } from "./channelMedia";
import { ModerationWarningDialog, ReportMessageDialog } from "./CommunityModerationDialogs";
import { faqsForChannel } from "./specialtyFaqs";
import { useCommunityRoomEvents } from "./useCommunityRoomEvents";

const POLL_MS = 8000;
const SCROLL_THRESHOLD_PX = 80;
const attachmentKey = (item: AttachmentItem) => `${item.messageId}:${item.attachment.id}`;
const hasDraggedFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes("Files");
const quoteClassName = "mb-1 block w-full min-w-0 rounded-md border-l-2 border-[var(--sp-action)] bg-[var(--sp-bg)] px-2 py-1 text-left text-xs text-[var(--sp-ink)]";

function readClearedIds(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function sameChannelMessages(a: StudentCommunityMessage[], b: StudentCommunityMessage[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const old = a[i];
    const next = b[i];
    if (old.id !== next.id || old.saved !== next.saved || old.forwarded !== next.forwarded ||
      old.reply_to?.id !== next.reply_to?.id || old.reply_to?.author_name !== next.reply_to?.author_name ||
      old.reply_to?.preview !== next.reply_to?.preview) return false;
  }
  return true;
}

function mayDelete(message: StudentCommunityMessage, accountId?: string, role?: StudentCommunityChannel["my_role"]) {
  return accountId === message.author.id || role === "owner" || role === "moderator";
}

const ChannelChat: React.FC<{ moderationRevision?: number }> = ({ moderationRevision = 0 }) => {
  const { channelSlug } = useParams<{ channelSlug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const inviteParam = searchParams.get("invite");
  const { profile } = useStudentSession();
  const { theme } = useTheme();
  const portalStyle = useMemo(() => portalThemeStyle(theme === "dark"), [theme]);
  const [channel, setChannel] = useState<StudentCommunityChannel | null>(null);
  const [messages, setMessages] = useState<StudentCommunityMessage[]>([]);
  const [savedNotes, setSavedNotes] = useState<StudentChatMessage[]>([]);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [reply, setReply] = useState<NonNullable<StudentCommunityMessage["reply_to"]> | null>(null);
  const [forward, setForward] = useState<StudentCommunityMessage | null>(null);
  const [reportTarget, setReportTarget] = useState<{ messageId: string; authorId: string } | null>(null);
  const [moderationWarning, setModerationWarning] = useState<CommunityModerationWarning | null>(null);
  const [focusComposer, setFocusComposer] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendStatus, setSendStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  const [savedLoading, setSavedLoading] = useState(false);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [faqsOpen, setFaqsOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [imageKey, setImageKey] = useState<string | null>(null);
  const clearKey = `dkai:student:cleared-room-ids:${profile?.id ?? "default"}:${channelSlug ?? "general"}`;
  const [clearedIds, setClearedIds] = useState<string[]>(() => readClearedIds(clearKey));
  const [profileId, setProfileId] = useState<string | null>(null);
  const [newBelow, setNewBelow] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const listContentRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const faqCloseRef = useRef<HTMLButtonElement>(null);
  const faqReturnRef = useRef<HTMLElement | null>(null);
  const sendRequest = useRef<AbortController | null>(null);
  const deleteRequest = useRef<AbortController | null>(null);
  const forwardRequestKeys = useRef(new Map<string, string>());
  const roomReload = useRef<(() => void) | null>(null);
  const clientMessageId = useRef<string | null>(null);
  const currentRoom = useRef(false);
  const copyTimer = useRef<number | null>(null);
  const highlightTimer = useRef<number | undefined>(undefined);
  const dragDepth = useRef(0);
  const mutationRevision = useRef(0);
  const pinnedBottom = useRef(true);
  const prevCountRef = useRef(0);
  const prevTailRef = useRef<string | null>(null);

  const scrollToBottom = () => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  };

  const onListScroll = () => {
    const node = listRef.current;
    if (!node) return;
    const near =
      node.scrollHeight - node.scrollTop - node.clientHeight < SCROLL_THRESHOLD_PX;
    pinnedBottom.current = near;
    if (near) setNewBelow(false);
  };

  useLayoutEffect(() => {
    currentRoom.current = true;
    return () => {
      currentRoom.current = false;
      sendRequest.current?.abort();
      sendRequest.current = null;
      deleteRequest.current?.abort();
      deleteRequest.current = null;
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      window.clearTimeout(highlightTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!channelSlug) return;
    let cancelled = false;
    let request: AbortController | null = null;
    let reloadQueued = false;
    const load = (immediate = false) => {
      if (cancelled || (!immediate && document.hidden)) return;
      if (request) {
        reloadQueued ||= immediate;
        return;
      }
      const current = new AbortController();
      request = current;
      const revision = mutationRevision.current;
      fetchChannelMessages(channelSlug, current.signal)
        .then((data) => {
          if (cancelled) return;
          setChannel((prev) =>
            prev &&
            prev.id === data.channel.id &&
            prev.name === data.channel.name &&
            prev.subtitle === data.channel.subtitle &&
            prev.kind === data.channel.kind &&
            prev.specialty_tag === data.channel.specialty_tag &&
            prev.joined === data.channel.joined &&
            prev.my_role === data.channel.my_role &&
            prev.join_policy === data.channel.join_policy &&
            prev.invite_code === data.channel.invite_code
              ? prev
              : data.channel,
          );
          if (revision === mutationRevision.current) {
            setMessages((prev) => sameChannelMessages(prev, data.messages) ? prev : data.messages);
          } else {
            reloadQueued = true;
          }
          setLoadError(null);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          const status = (error as { response?: { status?: number } })?.response?.status;
          if (status === 401 || status === 403 || status === 404) {
            // Drop the stale room snapshot and resume the stream only after a
            // successful authorized refresh (e.g. after membership is restored).
            setChannel(null);
            setMessages([]);
            setReply(null);
            setForward(null);
            setReportTarget(null);
            setDeleteId(null);
            setImageKey(null);
            setSavedNotes((rows) => rows.filter((row) => row.channel_slug !== channelSlug));
          }
          setLoadError(errorText(error, "This room could not be loaded."));
        })
        .finally(() => {
          if (request !== current) return;
          request = null;
          if (reloadQueued) {
            reloadQueued = false;
            load(true);
          }
        });
    };
    if (inviteParam) {
      joinStudentCommunityChannel(channelSlug, inviteParam)
        .then(() => {
          if (cancelled) return;
          setSearchParams((previous) => {
            const next = new URLSearchParams(previous);
            next.delete("invite");
            return next;
          }, { replace: true });
          window.dispatchEvent(new Event("dkai:community-refresh"));
        })
        .catch(() => {
          if (!cancelled) setLoadError("This invite link is invalid or expired.");
        });
      return () => { cancelled = true; };
    }
    roomReload.current = () => load(true);
    load();
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    const timer = window.setInterval(() => load(), POLL_MS);
    return () => {
      cancelled = true;
      roomReload.current = null;
      request?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      window.clearInterval(timer);
    };
  }, [channelSlug, inviteParam, setSearchParams]);

  const reloadRoom = useCallback(() => roomReload.current?.(), []);
  useCommunityRoomEvents(channelSlug, Boolean(channel), reloadRoom);
  useEffect(() => {
    if (moderationRevision) reloadRoom();
  }, [moderationRevision, reloadRoom]);
  useEffect(() => {
    if (!focusComposer) return;
    textareaRef.current?.focus();
    setFocusComposer(false);
  }, [focusComposer]);

  useEffect(() => {
    setClearedIds(readClearedIds(clearKey));
  }, [clearKey]);

  const clearChatView = () => {
    const next = Array.from(new Set([...clearedIds, ...messages.map((m) => m.id)])).slice(-500);
    setClearedIds(next);
    if (reply && !sendRequest.current) {
      setReply(null);
      clientMessageId.current = null;
    }
    setClearOpen(false);
    setNewBelow(false);
    pinnedBottom.current = true;
    try {
      window.localStorage.setItem(clearKey, JSON.stringify(next));
      setSendStatus("Chat cleared on this device.");
    } catch {
      setSendStatus("Chat cleared for this session. This browser could not save the change.");
    }
  };

  const deleteTarget = deleteId ? messages.find((row) => row.id === deleteId) : undefined;
  const canConfirmDelete = deleteTarget && mayDelete(deleteTarget, profile?.id, channel?.my_role);
  const removeMessage = async () => {
    if (!channelSlug || !deleteId || !canConfirmDelete || deleteRequest.current) return;
    const request = new AbortController();
    deleteRequest.current = request;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteChannelMessage(channelSlug, deleteId, request.signal);
      if (request.signal.aborted) return;
      mutationRevision.current += 1;
      setMessages((current) => current.filter((row) => row.id !== deleteId)
        .map((row) => row.reply_to?.id === deleteId ? { ...row, reply_to: null } : row));
      setSavedNotes((current) => current.filter((row) => row.id !== deleteId));
      setDeleteId(null);
      setSendStatus("Message deleted.");
    } catch (err: unknown) {
      if (!request.signal.aborted) setDeleteError(errorText(err, "Could not delete this message. You can try again."));
    } finally {
      if (!request.signal.aborted) {
        deleteRequest.current = null;
        setDeleting(false);
      }
    }
  };

  const channelFaqs = useMemo(() => faqsForChannel(channel, channelSlug), [channel, channelSlug]);
  const clearedSet = useMemo(() => new Set(clearedIds), [clearedIds]);
  const visibleMessages = useMemo(
    () => (clearedSet.size > 0 ? messages.filter((m) => !clearedSet.has(m.id)) : messages),
    [messages, clearedSet],
  );
  const visibleMessageIds = useMemo(() => new Set(visibleMessages.map((message) => message.id)), [visibleMessages]);
  const images = useMemo(() => visibleMessages.flatMap(channelAttachments).filter((item) => item.attachment.kind === "image"), [visibleMessages]);
  const imageIndex = imageKey ? images.findIndex((item) => attachmentKey(item) === imageKey) : -1;

  useEffect(() => {
    if (!reply || sending || visibleMessageIds.has(reply.id)) return;
    setReply(null);
    clientMessageId.current = null;
    setSendStatus("The original message is no longer available.");
  }, [reply, sending, visibleMessageIds]);

  useEffect(() => {
    const tail = visibleMessages[visibleMessages.length - 1]?.id ?? null;
    const appended = tail !== prevTailRef.current && visibleMessages.some((message) => message.id === prevTailRef.current);
    if (visibleMessages.length > prevCountRef.current || appended) {
      if (pinnedBottom.current) scrollToBottom();
      else setNewBelow(true);
    }
    prevCountRef.current = visibleMessages.length;
    prevTailRef.current = tail;
  }, [visibleMessages]);

  useEffect(() => {
    const node = listContentRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (pinnedBottom.current) scrollToBottom(); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const shareLink = async () => {
    if (!channel || (channel.join_policy === "invite" && !channel.invite_code)) return;
    const slug = channel.slug;
    const base = `${window.location.origin}${STUDENT_PATHS.community}/${encodeURIComponent(slug)}`;
    const url = channel.invite_code ? `${base}?invite=${encodeURIComponent(channel.invite_code)}` : base;
    try {
      await navigator.clipboard.writeText(url);
      if (!currentRoom.current) return;
      setCopiedLink(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedLink(false), 2300);
    } catch {
      if (currentRoom.current) window.prompt("Copy channel link:", url);
    }
  };

  useEffect(() => {
    if (!savedOpen) return;
    const request = new AbortController();
    setSavedLoading(true);
    setSavedError(null);
    fetchSavedStudentChat(request.signal)
      .then((rows) => { if (!request.signal.aborted) setSavedNotes(rows); })
      .catch((error: unknown) => {
        if (!request.signal.aborted) setSavedError(errorText(error, "Saved study notes could not be loaded."));
      })
      .finally(() => { if (!request.signal.aborted) setSavedLoading(false); });
    return () => request.abort();
  }, [savedOpen]);

  useEffect(() => { if (faqsOpen) faqCloseRef.current?.focus(); }, [faqsOpen]);

  const closeFaqs = () => {
    setFaqsOpen(false);
    faqReturnRef.current?.focus();
  };

  const updateReply = (message: StudentCommunityMessage | null) => {
    if (sendRequest.current) return;
    if (reply?.id !== message?.id) clientMessageId.current = null;
    setReply(message ? {
      id: message.id,
      author_name: message.author.full_name,
      preview: message.body?.trim() || channelAttachments(message)[0]?.attachment.filename || "Message",
    } : null);
    setSendError(null);
    setSendStatus(null);
    textareaRef.current?.focus();
  };

  const messageDomId = (id: string) => `community-${channelSlug}-${id}`;
  const jumpToMessage = (id: string) => {
    const box = listRef.current;
    const target = document.getElementById(messageDomId(id));
    if (!box || !target || !box.contains(target)) {
      setSendStatus("That message is not available in this chat view.");
      return;
    }
    pinnedBottom.current = false;
    const viewport = box.getBoundingClientRect();
    const original = target.getBoundingClientRect();
    box.scrollTop += original.top - viewport.top - Math.max(0, (box.clientHeight - original.height) / 2);
    target.focus({ preventScroll: true });
    setHighlighted(id);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlighted(null), 2000);
  };

  const copyText = async (text: string) => {
    setSendError(null);
    setSendStatus(null);
    try {
      await navigator.clipboard.writeText(text);
      if (currentRoom.current) setSendStatus("Message copied.");
    } catch {
      if (currentRoom.current) setSendError("Could not copy this message. Select its text to copy it manually.");
    }
  };

  const updateBody = (text: string) => {
    if (sendRequest.current || body === text) return;
    clientMessageId.current = null;
    setBody(text);
    setSendError(null);
    setSendStatus(null);
  };

  const addFiles = (selected: File[]) => {
    if (!channel || sendRequest.current || selected.length === 0) return;
    const staged = stageCommunityFiles(files, selected);
    if (staged.files !== files) {
      clientMessageId.current = null;
      setFiles(staged.files);
      setSendError(null);
      setSendStatus(null);
    }
    setFileError(staged.error);
  };

  const removeFile = (index: number) => {
    if (sendRequest.current) return;
    clientMessageId.current = null;
    setFiles((current) => current.filter((_, i) => i !== index));
    setFileError(null);
    setSendError(null);
    setSendStatus(null);
  };

  const cancelSend = () => {
    sendRequest.current?.abort();
    sendRequest.current = null;
    setSending(false);
    setUploadProgress(null);
    setSendStatus("Upload canceled. Your draft is ready to retry.");
    textareaRef.current?.focus();
  };

  const editModeratedDraft = (rewrite?: string) => {
    clientMessageId.current = null;
    if (rewrite !== undefined) setBody(rewrite);
    setModerationWarning(null);
    setFocusComposer(true);
  };

  const send = async () => {
    if (sendRequest.current || moderationWarning || !channelSlug || !channel || (!body.trim() && !files.length)) return;
    const id = (clientMessageId.current ??= requestId());
    const request = new AbortController();
    sendRequest.current = request;
    setSending(true);
    setSendError(null);
    setSendStatus(null);
    setUploadProgress(null);
    try {
      const created = await postChannelMessage(channelSlug, {
        body,
        files,
        clientMessageId: id,
        replyToId: reply?.id,
        signal: request.signal,
        onProgress: (progress) => { if (sendRequest.current === request) setUploadProgress(progress); },
      });
      if (sendRequest.current !== request) return;
      mutationRevision.current += 1;
      pinnedBottom.current = true;
      setNewBelow(false);
      setMessages((current) =>
        current.some((row) => row.id === created.id) ? current : [...current, created],
      );
      scrollToBottom();
      setBody("");
      setFiles([]);
      setReply(null);
      setFileError(null);
      clientMessageId.current = null;
    } catch (err: unknown) {
      if (sendRequest.current === request) {
        const warning = readModerationWarning(err);
        if (warning) setModerationWarning(warning);
        else {
          setSendError(errorText(err, "The message could not be sent. Your draft was kept so you can retry."));
          if (reply) reloadRoom();
        }
      }
    } finally {
      if (sendRequest.current === request) {
        sendRequest.current = null;
        setSending(false);
        setUploadProgress(null);
      }
    }
  };

  const togglePin = async (message: StudentChatMessage) => {
    setSendError(null);
    try {
      const updated = message.saved ? await unpinStudentChat(message.id) : await pinStudentChat(message.id);
      if (!currentRoom.current) return;
      mutationRevision.current += 1;
      setMessages((current) => current.map((row) => (row.id === updated.id ? { ...row, saved: updated.saved } : row)));
      setSavedNotes((current) => {
        if (updated.saved) {
          return current.some((row) => row.id === updated.id) ? current : [updated, ...current];
        }
        return current.filter((row) => row.id !== updated.id);
      });
    } catch (err: unknown) {
      if (!currentRoom.current) return;
      const detail = errorText(err, "The bookmark could not be updated.");
      if (savedOpen) setSavedError(detail);
      else setSendError(detail);
    }
  };

  if (!channelSlug) {
    return <p className="p-4 text-sm text-[var(--sp-ink-soft)]">Choose a channel.</p>;
  }

  return (
    <section
      className={`${card} relative flex min-h-0 min-w-0 flex-1 flex-col`}
      onDragEnter={(event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        if (channel && !sending) setDragging(true);
      }}
      onDragOver={(event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = channel && !sending ? "copy" : "none";
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(event) => {
        if (!hasDraggedFiles(event) && !event.dataTransfer.files.length) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <header className="shrink-0 border-b border-[var(--sp-line)] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">
              {channel?.kind === "specialty"
                ? "Study specialty"
                : channel?.kind === "private_group"
                  ? "Study group"
                  : "General"}
            </p>
            <h2 className="mt-1 truncate text-xl font-semibold text-[var(--sp-ink)]">
              {channel?.name ?? channelSlug}
            </h2>
            {channel?.subtitle && (
              <p className="mt-0.5 text-sm text-[var(--sp-ink-soft)]">{channel.subtitle}</p>
            )}
            {channel?.invite_code && (channel.my_role === "owner" || channel.my_role === "moderator") && (
              <p className="mt-1 text-xs text-[var(--sp-ink-soft)]">
                Invite code: <span className="font-mono font-semibold text-[var(--sp-ink)]">{channel.invite_code}</span>
              </p>
            )}
          </div>
          <ChatMenu label="Channel options" icon={<MoreVertical size={21} aria-hidden="true" />} portalStyle={portalStyle}
            triggerClassName={`${iconButton} border border-[var(--sp-line)] bg-[var(--sp-bg)] p-2.5`}
            items={[
              { label: "Topic FAQs", icon: <HelpCircle size={17} aria-hidden="true" />, action: () => {
                faqReturnRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                setFaqsOpen((current) => !current);
              } },
              ...(channel && (channel.join_policy !== "invite" || channel.invite_code)
                ? [{ label: "Share link", icon: <Share2 size={17} aria-hidden="true" />, action: () => void shareLink() }]
                : []),
              { label: "Saved Study Notes", icon: <Bookmark size={17} aria-hidden="true" />, action: () => setSavedOpen(true) },
              { label: "Clear chat", icon: <Trash2 size={17} aria-hidden="true" />, action: () => setClearOpen(true),
                divider: true, destructive: true, disabled: visibleMessages.length === 0 },
            ]} />
        </div>
        <p role="status" className={copiedLink ? "mt-1 text-xs font-medium text-[var(--sp-ink-soft)]" : "sr-only"}>
          {copiedLink ? "Link copied" : ""}
        </p>
      </header>

      <div
        ref={listRef}
        aria-label="Community messages"
        className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5"
        onScroll={onListScroll}
      >
        {newBelow && (
          <button
            type="button"
            className="sticky top-2 z-10 mx-auto mb-2 block rounded-full bg-[var(--sp-action)] px-4 py-1.5 text-xs font-bold text-[var(--sp-action-ink)] shadow"
            onClick={() => {
              pinnedBottom.current = true;
              setNewBelow(false);
              scrollToBottom();
            }}
          >
            New messages
          </button>
        )}
        <div ref={listContentRef} className="space-y-4">
        {!channel && !loadError && <p role="status" className="text-sm text-[var(--sp-ink-soft)]">Loading room…</p>}
        {channel && visibleMessages.length === 0 && (
          <div className="rounded-2xl border border-dashed border-[var(--sp-line)] bg-[var(--sp-bg)] p-5">
            <p className="text-base font-semibold text-[var(--sp-ink)]">Start the discussion</p>
            <p className="mt-1 text-sm leading-6 text-[var(--sp-ink-soft)]">
              Messages here stay in <span className="font-semibold">{channel?.name ?? channelSlug}</span> only.
              Other rooms and specialties keep their own history.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              {channelFaqs.map((faq) => (
                <button
                  key={faq.question}
                  type="button"
                  className="rounded-xl bg-[var(--sp-surface)] px-3 py-2 text-left text-sm font-medium text-[var(--sp-ink)] ring-1 ring-[var(--sp-line)] hover:bg-[var(--sp-action-soft)]"
                  disabled={sending}
                  onClick={() => { updateBody(faq.question); textareaRef.current?.focus(); }}
                >
                  {faq.question}
                </button>
              ))}
            </div>
          </div>
        )}
        {visibleMessages.map((message) => {
          const mine = profile?.id === message.author.id;
          const canDelete = mayDelete(message, profile?.id, channel?.my_role);
          const attachments = channelAttachments(message);
          const quote = message.reply_to;
          const quoteContent = quote && <>
            <span className="block truncate font-semibold">{quote.author_name}</span>
            <span className="block truncate">{quote.preview}</span>
          </>;
          return (
            <article key={message.id} id={messageDomId(message.id)} data-channel-message={message.id} tabIndex={-1}
              className={`flex gap-3 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[var(--sp-action)] ${mine ? "flex-row-reverse" : ""} ${highlighted === message.id ? "ring-2 ring-[var(--sp-action)]" : ""}`}>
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
              <div className="min-w-0 max-w-[85%]">
                {!mine && (
                  <button type="button" className="text-left" onClick={() => setProfileId(message.author.id)}>
                    <span className="block text-sm font-semibold text-[var(--sp-ink)]">{message.author.full_name}</span>
                    <span className="text-xs text-[var(--sp-ink-soft)]">
                      {message.author.course_year}
                      {message.author.institution ? ` · ${message.author.institution}` : ""}
                    </span>
                  </button>
                )}
                <div className={`mt-1 flex items-center gap-0.5 ${mine ? "justify-end" : ""}`}>
                  <div className={`min-w-0 rounded-2xl px-3 py-2 text-sm ${
                    mine ? "bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]"
                      : "border border-[var(--sp-line)] bg-[var(--sp-surface)] text-[var(--sp-ink)]"
                  }`}>
                    {message.forwarded && <p className="mb-1 flex items-center gap-1 text-xs italic"><Forward size={14} aria-hidden="true" /> Forwarded</p>}
                    {quote && (visibleMessageIds.has(quote.id) ? (
                      <button type="button" onClick={() => jumpToMessage(quote.id)}
                        aria-label={`Jump to original message by ${quote.author_name}: ${quote.preview}`}
                        className={`${quoteClassName} hover:underline`}>
                        {quoteContent}
                      </button>
                    ) : (
                      <div className={quoteClassName}>
                        {quoteContent}
                        <span className="sr-only">Original message is not available in this chat view.</span>
                      </div>
                    ))}
                    {message.body && <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.body}</p>}
                    {attachments.map((item) => (
                      <ChatAttachmentView key={attachmentKey(item)} scopeId={channelSlug} item={item}
                        load={loadChannelAttachment} openImage={() => setImageKey(attachmentKey(item))} />
                    ))}
                  </div>
                  <ChatMenu label="Message actions" icon={<Ellipsis size={17} aria-hidden="true" />}
                    portalStyle={portalStyle} items={[
                      { label: "Reply", icon: <Reply size={15} aria-hidden="true" />, disabled: sending, action: () => updateReply(message) },
                      { label: "Forward", icon: <Forward size={15} aria-hidden="true" />, action: () => setForward(message) },
                      { label: "Copy text", icon: <Copy size={15} aria-hidden="true" />, disabled: !message.body?.trim(),
                        action: () => { if (message.body) void copyText(message.body); } },
                      { label: "Delete message", icon: <Trash2 size={15} aria-hidden="true" />, disabled: !canDelete || deleting,
                        action: () => { setDeleteError(null); setDeleteId(message.id); } },
                      ...(profile && !mine ? [{ label: "Report Message", icon: <Flag size={15} aria-hidden="true" />,
                        action: () => setReportTarget({ messageId: message.id, authorId: message.author.id }) }] : []),
                    ]} />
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
      </div>

      {loadError && <p role="alert" className="shrink-0 px-4 pb-2 text-sm text-red-700 dark:text-red-300">{loadError}</p>}
      {fileError && <p role="alert" className="shrink-0 break-words px-4 pb-2 text-sm text-red-700 dark:text-red-300">{fileError}</p>}
      {sendError && <p role="alert" className="shrink-0 break-words px-4 pb-2 text-sm text-red-700 dark:text-red-300">{sendError}</p>}
      {sendStatus && <p role="status" className="shrink-0 px-4 pb-2 text-sm text-[var(--sp-ink-soft)]">{sendStatus}</p>}

      <ChannelComposer
        body={body}
        reply={reply}
        onBody={updateBody}
        files={files}
        onAddFiles={addFiles}
        onRemoveFile={removeFile}
        placeholder={`Message #${channel?.name ?? channelSlug}`}
        disabled={!channel}
        sending={sending}
        uploadProgress={uploadProgress}
        onSend={() => void send()}
        onCancelSend={cancelSend}
        onCancelReply={() => updateReply(null)}
        textareaRef={textareaRef}
        portalStyle={portalStyle}
      />
      {dragging && channel && !sending && (
        <div className="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-xl border-2 border-dashed border-[var(--sp-action)] bg-[var(--sp-action-soft)]">
          <span className="inline-flex items-center gap-2 rounded-full bg-[var(--sp-surface)] px-4 py-2 text-sm font-semibold text-[var(--sp-ink)] shadow">
            <Upload size={19} aria-hidden="true" /> Drop files to attach
          </span>
        </div>
      )}
      {imageIndex >= 0 && (
        <ImageLightbox scopeId={channelSlug} load={loadChannelAttachment} items={images} index={imageIndex}
          select={(index) => setImageKey(attachmentKey(images[index]))} close={() => setImageKey(null)} />
      )}
      {forward && (
        <ChannelForwardDialog key={forward.id} channelSlug={channelSlug} message={forward} requestKeys={forwardRequestKeys.current}
          close={() => setForward(null)} sent={() => {
            setForward(null);
            setSendStatus("Message forwarded.");
            reloadRoom();
          }} />
      )}
      {reportTarget && (
        <ReportMessageDialog key={reportTarget.messageId} channelSlug={channelSlug} {...reportTarget}
          close={() => setReportTarget(null)} preferenceSaved={() => {
            mutationRevision.current += 1;
            reloadRoom();
          }} />
      )}
      {moderationWarning && (
        <ModerationWarningDialog key={moderationWarning.case_id} warning={moderationWarning}
          close={() => { setModerationWarning(null); setFocusComposer(true); }}
          onEdit={() => editModeratedDraft()} useSuggestion={editModeratedDraft} />
      )}
      {deleteId && (
        <ChatDialog title="Delete message" dismissible={!deleting}
          close={() => { if (!deleteRequest.current) setDeleteId(null); }}>
          <p className="text-sm leading-6 text-[var(--sp-ink-soft)]">
            Delete this message and any attachments for everyone in this room? This cannot be undone.
          </p>
          {deleteError && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{deleteError}</p>}
          {!deleting && !deleteError && !canConfirmDelete && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
            {deleteTarget ? "You no longer have permission to delete this message." : "This message is no longer available."}
          </p>}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className={secondaryButton} disabled={deleting} onClick={() => setDeleteId(null)}>Cancel</button>
            <button type="button" disabled={deleting || !canConfirmDelete}
              className="rounded-xl bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              onClick={() => void removeMessage()}>{deleting ? "Deleting…" : "Delete message"}</button>
          </div>
        </ChatDialog>
      )}
      {clearOpen && (
        <ChatDialog title="Clear chat" close={() => setClearOpen(false)}>
          <p className="text-sm leading-6 text-[var(--sp-ink-soft)]">
            Hide the current messages in this room on this device only? This does not delete messages for anyone or remove saved study notes. New messages will still appear.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className={secondaryButton} onClick={() => setClearOpen(false)}>Cancel</button>
            <button type="button" className="rounded-xl bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800" onClick={clearChatView}>Clear chat</button>
          </div>
        </ChatDialog>
      )}

      {profileId && <StudentProfileCard studentId={profileId} onClose={() => setProfileId(null)} />}
      {faqsOpen && (
        <aside aria-label="Topic FAQs"
          className="absolute inset-y-0 right-0 z-20 flex w-full max-w-sm flex-col rounded-r-2xl border-l border-[var(--sp-line)] bg-[var(--sp-surface)] shadow-xl"
          onKeyDown={(event) => {
            if (event.key === "Escape") { event.stopPropagation(); closeFaqs(); }
          }}>
          <div className="flex items-center justify-between border-b border-[var(--sp-line)] px-4 py-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--sp-action)]">
                Specialization FAQs
              </p>
              <h3 className="truncate text-base font-semibold text-[var(--sp-ink)]">
                {channel?.name ?? channelSlug}
              </h3>
            </div>
            <button
              ref={faqCloseRef}
              type="button"
              aria-label="Close topic FAQs"
              onClick={closeFaqs}
              className="rounded-lg p-1.5 text-[var(--sp-ink-soft)] hover:bg-[var(--sp-bg)]"
            >
              <X size={16} />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {channelFaqs.map((faq) => (
              <details
                key={faq.question}
                className="group rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] p-3"
              >
                <summary className="cursor-pointer list-none text-sm font-semibold text-[var(--sp-ink)]">
                  {faq.question}
                </summary>
                <p className="mt-2 text-xs leading-5 text-[var(--sp-ink-soft)]">{faq.answer}</p>
                <button
                  type="button"
                  disabled={!channel || sending}
                  onClick={() => {
                    updateBody(faq.question);
                    setFaqsOpen(false);
                    textareaRef.current?.focus();
                  }}
                  className="mt-2 text-xs font-semibold text-[var(--sp-action)] hover:underline disabled:opacity-50"
                >
                  Ask in room
                </button>
              </details>
            ))}
          </div>
        </aside>
      )}
      {savedOpen && (
        <ChatDialog title="Saved Study Notes" close={() => setSavedOpen(false)} drawer>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Private</p>
            {savedError && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{savedError}</p>}
            {savedLoading ? (
              <p role="status" className="mt-4 text-sm text-[var(--sp-ink-soft)]">Loading saved study notes…</p>
            ) : savedNotes.length === 0 ? (
              !savedError && <p className="mt-4 text-sm text-[var(--sp-ink-soft)]">Notes you bookmark stay on this list only for you.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {savedNotes.map((note) => (
                  <li key={note.id} className="rounded-2xl border border-[var(--sp-line)] p-3">
                    <p className="text-xs font-semibold text-[var(--sp-ink-soft)]">
                      {note.channel_slug ?? note.topic ?? "Room"} · {note.author.full_name}
                    </p>
                    {note.body && (
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--sp-ink)]">{note.body}</p>
                    )}
                    {channelAttachments(note).map((item) => (
                      <p key={attachmentKey(item)} className="mt-1 break-words text-xs text-[var(--sp-ink-soft)]">
                        Attachment: {item.attachment.filename} · {fileSize(item.attachment.byte_size)}
                      </p>
                    ))}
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
        </ChatDialog>
      )}
    </section>
  );
};

export default ChannelChat;