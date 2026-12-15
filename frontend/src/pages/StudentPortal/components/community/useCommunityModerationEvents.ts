import { useEffect, useRef } from "react";
import { COMMUNITY_MODERATION_WS_PATH } from "../../../../api/communityModeration";

/** The socket carries invalidations only. REST supplies all moderation data. */
export function useCommunityModerationEvents(onChange: () => void) {
  const callback = useRef(onChange);
  useEffect(() => { callback.current = onChange; }, [onChange]);

  useEffect(() => {
    if (typeof WebSocket === "undefined") return;
    const url = new URL(COMMUNITY_MODERATION_WS_PATH, window.location.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    let socket: WebSocket | undefined;
    let reconnect: number | undefined;
    let refresh: number | undefined;
    let delay = 1000;
    let stopped = false;

    const invalidate = () => {
      if (refresh !== undefined || stopped) return;
      refresh = window.setTimeout(() => {
        refresh = undefined;
        callback.current();
      }, 75);
    };

    const retry = () => {
      if (stopped || reconnect !== undefined) return;
      reconnect = window.setTimeout(() => {
        reconnect = undefined;
        connect();
      }, delay);
      delay = Math.min(delay * 2, 30000);
    };

    function connect() {
      if (stopped) return;
      try {
        socket = new WebSocket(url);
      } catch {
        retry();
        return;
      }
      socket.onopen = () => { delay = 1000; invalidate(); };
      socket.onmessage = ({ data }) => {
        if (typeof data !== "string") return;
        try {
          if (JSON.parse(data)?.type === "moderation.changed") invalidate();
        } catch { /* malformed frames have no effect */ }
      };
      socket.onclose = retry;
    }

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(reconnect);
      window.clearTimeout(refresh);
      if (socket) {
        socket.onopen = socket.onmessage = socket.onclose = null;
        socket.close();
      }
    };
  }, []);
}
