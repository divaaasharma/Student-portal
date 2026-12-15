import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchCommunityModeration,
  type CommunityModerationHistory,
} from "../../../../api/communityModeration";
import { errorText } from "../personalChat/chatUtils";
import { useCommunityModerationEvents } from "./useCommunityModerationEvents";

const POLL_MS = 15000;

export function useCommunityModeration() {
  const [history, setHistory] = useState<CommunityModerationHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const request = useRef<AbortController | null>(null);
  const hasLoaded = useRef(false);

  const refresh = useCallback(() => {
    if (request.current) request.current.abort();
    const current = new AbortController();
    request.current = current;
    setLoading(!hasLoaded.current);
    setError(null);
    void fetchCommunityModeration(current.signal)
      .then((data) => {
        if (current.signal.aborted) return;
        hasLoaded.current = true;
        setHistory(data);
        setRevision((value) => value + 1);
      })
      .catch((reason: unknown) => {
        if (current.signal.aborted) return;
        setError(errorText(reason, "Could not load moderation history."));
      })
      .finally(() => {
        if (!current.signal.aborted) {
          request.current = null;
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    refresh();
    return () => request.current?.abort();
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      refresh();
    }, POLL_MS);
    const onVisible = () => { if (!document.hidden) refresh(); };
    window.addEventListener("online", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  useCommunityModerationEvents(refresh);

  return { history, loading, error, refresh, revision };
}