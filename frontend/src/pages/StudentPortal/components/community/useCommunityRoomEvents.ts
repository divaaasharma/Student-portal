import { useEffect, useRef } from "react";
import apiClient from "../../../../api/client";

/** Reconcile the REST snapshot on room invalidations and after reconnects. */
export function useCommunityRoomEvents(slug: string | undefined, enabled: boolean, onChange: () => void) {
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!slug || !enabled || typeof EventSource === "undefined") return;
    const url = apiClient.getUri({ url: `/api/student/community/channels/${encodeURIComponent(slug)}/events` });
    const stream = new EventSource(url, { withCredentials: true });
    let timer: number | undefined;
    const refresh = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        callback.current();
      }, 75);
    };
    const unavailable = () => {
      stream.close();
      refresh();
    };
    stream.addEventListener("room.ready", refresh);
    stream.addEventListener("room.changed", refresh);
    stream.addEventListener("room.unavailable", unavailable);
    return () => {
      window.clearTimeout(timer);
      stream.close();
    };
  }, [slug, enabled]);
}
