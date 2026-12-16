import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchDirectMessages, fetchDirectThreads, openDirectRealtimeUrl, updateDirectReceipts,
} from "../../../../api/student";
import type { StudentDirectConversation, StudentDirectThread } from "../../types";

type Event = {
  event: "dm.ready" | "dm.changed" | "dm.presence" | "dm.typing";
  thread_id?: string;
  user_id?: string;
  active?: boolean;
  last_seen_at?: string | null;
  presence_expires_at?: string | null;
};

function useRefresh<T>(
  scope: string | null, load: (scope: string, signal: AbortSignal) => Promise<T>,
  accept: (scope: string, result: T) => void, fail: () => void,
) {
  const trigger = useRef<() => void>(() => {});
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    let timer: number | undefined;
    let inFlight = false;
    let pending = false;
    const run = async () => {
      timer = undefined;
      if (controller.signal.aborted || document.hidden) return;
      inFlight = true;
      pending = false;
      try {
        const result = await load(scope, controller.signal);
        if (!controller.signal.aborted) accept(scope, result);
      } catch {
        if (!controller.signal.aborted) fail();
      } finally {
        inFlight = false;
        if (pending) queue();
      }
    };
    function queue() {
      if (controller.signal.aborted) return;
      pending = true;
      if (inFlight || timer !== undefined) return;
      timer = window.setTimeout(() => void run(), 80);
    }
    trigger.current = queue;
    queue();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      trigger.current = () => {};
    };
  }, [scope, load, accept, fail]);
  return useCallback(() => trigger.current(), []);
}

const loadThreads = (_scope: string, signal: AbortSignal) => fetchDirectThreads(signal);
const empty: StudentDirectConversation = { messages: [], pins: [] };
const idleMs = 2600;
const typingKey = (thread: string, user: string) => `${thread}:${user}`;

export function useDirectChat(accountId: string | undefined, activeId: string | null) {
  const [threads, setThreads] = useState<StudentDirectThread[]>([]);
  const [snapshot, setSnapshot] = useState<{ id: string; data: StudentDirectConversation } | null>(null);
  const [threadError, setThreadError] = useState(false);
  const [conversationError, setConversationError] = useState(false);
  const [presence, setPresence] = useState<Record<string, Event>>({});
  const [typers, setTypers] = useState<Record<string, number>>({});
  const [now, setNow] = useState(Date.now);
  const socket = useRef<WebSocket | null>(null);
  const localTyping = useRef<{ id: string; last: number; timer: number } | null>(null);
  const delivered = useRef(new Map<string, string>());
  const deliveries = useRef(new Set<string>());
  const receiveThreads = useCallback((_scope: string, rows: StudentDirectThread[]) => {
    setThreads(rows);
    setThreadError(false);
  }, []);
  const receiveConversation = useCallback((id: string, data: StudentDirectConversation) => {
    setSnapshot({ id, data });
    setConversationError(false);
  }, []);
  const refreshThreads = useRefresh(accountId ?? null, loadThreads, receiveThreads,
    useCallback(() => setThreadError(true), []));
  const refreshConversation = useRefresh(activeId, fetchDirectMessages, receiveConversation,
    useCallback(() => setConversationError(true), []));
  const refresh = useCallback(() => {
    refreshThreads();
    refreshConversation();
  }, [refreshThreads, refreshConversation]);
  const resetConversation = useCallback(() => {
    setSnapshot(null);
    setConversationError(false);
  }, []);
  const remember = useCallback((thread: StudentDirectThread) => {
    setThreads((rows) => [thread, ...rows.filter((row) => row.id !== thread.id)]);
    refreshThreads();
  }, [refreshThreads]);
  const forget = useCallback((threadId: string) => {
    setThreads((rows) => rows.filter((row) => row.id !== threadId));
    setSnapshot((current) => (current?.id === threadId ? null : current));
    refreshThreads();
  }, [refreshThreads]);
  const emit = useCallback((id: string, active: boolean) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    try {
      socket.current.send(JSON.stringify({ event: "dm.typing", thread_id: id, active }));
      return true;
    } catch { return false; }
  }, []);
  const stopTyping = useCallback(() => {
    const draft = localTyping.current;
    if (!draft) return;
    window.clearTimeout(draft.timer);
    localTyping.current = null;
    emit(draft.id, false);
  }, [emit]);
  const typing = useCallback((id: string, value: string) => {
    if (!value.trim() || document.hidden || !document.hasFocus()) {
      stopTyping();
      return;
    }
    if (localTyping.current?.id !== id) stopTyping();
    const previous = localTyping.current;
    window.clearTimeout(previous?.timer);
    const time = Date.now();
    let last = previous?.last ?? 0;
    if (time - last >= 1000 && emit(id, true)) last = time;
    localTyping.current = { id, last, timer: window.setTimeout(stopTyping, idleMs) };
  }, [emit, stopTyping]);

  useEffect(() => stopTyping, [activeId, stopTyping]);
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    let delay = 1000;
    const reconnect = () => {
      if (controller.signal.aborted) return;
      retry = window.setTimeout(() => void connect(), delay);
      delay = Math.min(delay * 2, 30_000);
    };
    async function connect() {
      try {
        const url = await openDirectRealtimeUrl(controller.signal);
        if (controller.signal.aborted) return;
        const connection = new WebSocket(url);
        socket.current = connection;
        connection.onclose = () => {
          if (socket.current !== connection) return;
          socket.current = null;
          setTypers({});
          setPresence({});
          refresh();
          reconnect();
        };
        connection.onmessage = ({ data }) => {
          if (socket.current !== connection) return;
          let message: Event;
          try { message = JSON.parse(String(data)); } catch { return; }
          if (message?.event === "dm.ready") {
            delay = 1000;
            refresh();
          } else if (message?.event === "dm.changed") {
            refresh();
          } else if (message?.event === "dm.presence" && message.user_id) {
            setPresence((current) => ({ ...current, [message.user_id!]: message }));
            setNow(Date.now());
          } else if (message?.event === "dm.typing" && message.thread_id && message.user_id && message.user_id !== accountId) {
            const key = typingKey(message.thread_id, message.user_id);
            setTypers((current) => {
              const next = { ...current };
              if (message.active) next[key] = Date.now() + 5000;
              else delete next[key];
              return next;
            });
            setNow(Date.now());
          }
        };
      } catch { reconnect(); }
    }
    void connect();
    const availability = () => {
      if (document.hidden || !document.hasFocus()) stopTyping();
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", availability);
    window.addEventListener("focus", availability);
    window.addEventListener("blur", stopTyping);
    window.addEventListener("pagehide", stopTyping);
    const poll = window.setInterval(refresh, 25_000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stopTyping();
      controller.abort();
      if (socket.current) {
        socket.current.onclose = null;
        socket.current.close();
        socket.current = null;
      }
      window.clearTimeout(retry);
      window.clearInterval(poll);
      window.clearInterval(clock);
      document.removeEventListener("visibilitychange", availability);
      window.removeEventListener("focus", availability);
      window.removeEventListener("blur", stopTyping);
      window.removeEventListener("pagehide", stopTyping);
      setPresence({});
      setTypers({});
    };
  }, [accountId, refresh, stopTyping]);

  useEffect(() => {
    for (const { id, delivery_cursor: cursor } of threads) {
      if (!cursor || delivered.current.get(id) === cursor || deliveries.current.has(id)) continue;
      deliveries.current.add(id);
      void updateDirectReceipts(id, { delivered_through: cursor }).then(() => {
        delivered.current.set(id, cursor);
      }).catch(() => {
        // The fallback sync will retry the current cursor.
      }).finally(() => {
        deliveries.current.delete(id);
      });
    }
  }, [threads]);

  const presenceFor = (thread: StudentDirectThread) => {
    const realtime = presence[thread.classmate.id];
    const httpSeen = thread.last_seen_at;
    const eventSeen = realtime?.last_seen_at;
    const useEvent = Boolean(realtime && (!httpSeen || (eventSeen && Date.parse(eventSeen) >= Date.parse(httpSeen))));
    const seen = useEvent ? eventSeen ?? httpSeen : httpSeen;
    const expiry = useEvent ? realtime?.presence_expires_at : thread.presence_expires_at;
    return { online: !!expiry && Date.parse(expiry) > now, seen };
  };
  return {
    threads, remember, forget, refresh, resetConversation, typing, stopTyping, presenceFor,
    isTyping: (id: string, peerId: string) => (typers[typingKey(id, peerId)] ?? 0) > now,
    conversation: snapshot?.id === activeId ? snapshot?.data ?? empty : empty,
    loaded: snapshot?.id === activeId,
    loadError: threadError ? "Personal chats could not be loaded."
      : conversationError && activeId ? "This conversation could not be loaded." : null,
  };
}
