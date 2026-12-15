import { useLayoutEffect, useRef, type RefObject } from "react";
import { updateDirectReceipts } from "../../../../api/student";

type Bounds = Pick<DOMRect, "top" | "right" | "bottom" | "left" | "height">;

export function visibleReadPoint(
  box: Bounds, viewport: Bounds, width: number, height: number,
): { x: number; y: number } | null {
  const top = Math.max(box.top, viewport.top, 0);
  const bottom = Math.min(box.bottom, viewport.bottom, height);
  const left = Math.max(box.left, viewport.left, 0);
  const right = Math.min(box.right, viewport.right, width);
  // Tall media and long messages can be read without having to fit the entire bubble on screen.
  const required = Math.min(64, box.height * 0.6);
  return required > 0 && bottom - top >= required && right > left ? { x: (left + right) / 2, y: (top + bottom) / 2 } : null;
}

export function useVisibleReads(
  threadId: string, root: RefObject<HTMLDivElement>, unreadIds: string[], enabled: boolean,
  refresh: () => void, isCurrent: () => boolean,
) {
  const confirmed = useRef(new Set<string>());
  const ids = unreadIds.join(",");
  useLayoutEffect(() => {
    const scroll = root.current;
    if (!scroll || !enabled || !ids) return;
    const requested = new Set(ids.split(","));
    const controller = new AbortController();
    const candidates = Array.from(scroll.querySelectorAll<HTMLElement>("[data-direct-unread]"))
      .filter((node) => requested.has(node.dataset.directUnread ?? ""));
    let timer: number | undefined;
    let pending = false;
    const schedule = (delay = 180) => {
      if (controller.signal.aborted || pending || timer !== undefined) return;
      timer = window.setTimeout(() => void check(), delay);
    };
    async function check() {
      timer = undefined;
      if (controller.signal.aborted || !isCurrent() || !scroll?.isConnected || document.hidden || !document.hasFocus()) return;
      if (document.querySelector("dialog[open], [role='dialog'][aria-modal='true']")) return;
      const bounds = scroll.getBoundingClientRect();
      const idsToRead: string[] = [];
      for (const node of candidates) {
        const id = node.dataset.directUnread;
        if (!id || confirmed.current.has(id) || !scroll.contains(node)) continue;
        const point = visibleReadPoint(node.getBoundingClientRect(), bounds, window.innerWidth, window.innerHeight);
        if (!point) continue;
        const foreground = document.elementFromPoint(point.x, point.y);
        if (!foreground || !node.contains(foreground)) continue;
        idsToRead.push(id);
        if (idsToRead.length >= 100) break;
      }
      if (!idsToRead.length) return;
      pending = true;
      let success = false;
      try {
        await updateDirectReceipts(threadId, { read_ids: idsToRead }, controller.signal);
        if (!controller.signal.aborted) {
          idsToRead.forEach((id) => confirmed.current.add(id));
          success = true;
          refresh();
        }
      } catch {
        // Re-check the actual viewport before retrying, including focus and thread.
      } finally {
        pending = false;
        schedule(success ? 180 : 3000);
      }
    }

    const activity = () => schedule();
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(activity, {
      root: scroll, threshold: [0, 0.01, 0.1, 0.6, 1],
    });
    candidates.forEach((node) => observer?.observe(node));
    const layout = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(activity);
    layout?.observe(scroll);
    candidates.forEach((node) => layout?.observe(node));
    scroll.addEventListener("scroll", activity, { passive: true });
    document.addEventListener("visibilitychange", activity);
    window.addEventListener("focus", activity);
    window.addEventListener("resize", activity);
    // Also cover layouts changing without a scroll or intersection threshold crossing.
    const verify = window.setInterval(activity, 1200);
    schedule();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearInterval(verify);
      observer?.disconnect();
      layout?.disconnect();
      scroll.removeEventListener("scroll", activity);
      document.removeEventListener("visibilitychange", activity);
      window.removeEventListener("focus", activity);
      window.removeEventListener("resize", activity);
    };
  }, [threadId, root, ids, enabled, refresh, isCurrent]);
}
