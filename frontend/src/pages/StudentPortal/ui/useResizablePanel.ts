import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

export const LEFT_SIDEBAR_WIDTH_KEY = "dkai_left_sidebar_width";
export const RIGHT_SIDEBAR_WIDTH_KEY = "dkai_right_sidebar_width";

export const LEFT_SIDEBAR_LIMITS = { minWidth: 200, maxWidth: 360, defaultWidth: 256 };
export const RIGHT_SIDEBAR_LIMITS = { minWidth: 240, maxWidth: 440, defaultWidth: 320 };

type Options = {
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  /** Dragging left increases the width. Use this for a panel docked on the right. */
  invert?: boolean;
};

function clamp(value: number, minWidth: number, maxWidth: number): number {
  return Math.min(maxWidth, Math.max(minWidth, value));
}

function readStoredWidth(storageKey: string, minWidth: number, maxWidth: number, defaultWidth: number): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw == null ? Number.NaN : Number(raw);
    if (Number.isFinite(parsed)) return clamp(parsed, minWidth, maxWidth);
  } catch {
    /* private mode */
  }
  return defaultWidth;
}

export function useResizablePanel({ storageKey, defaultWidth, minWidth, maxWidth, invert = false }: Options) {
  const [width, setWidth] = useState(() => readStoredWidth(storageKey, minWidth, maxWidth, defaultWidth));
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(width);
  const cleanupRef = useRef<(() => void) | null>(null);
  widthRef.current = width;

  useEffect(() => () => cleanupRef.current?.(), []);

  const persist = useCallback((value: number) => {
    try {
      window.localStorage.setItem(storageKey, String(value));
    } catch {
      /* quota / private mode */
    }
  }, [storageKey]);

  const onMouseDown = useCallback((event: ReactMouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = widthRef.current;
    setDragging(true);
    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const move = (moveEvent: MouseEvent) => {
      const delta = invert ? startX - moveEvent.clientX : moveEvent.clientX - startX;
      const next = clamp(startWidth + delta, minWidth, maxWidth);
      widthRef.current = next;
      setWidth(next);
    };
    const stop = () => {
      setDragging(false);
      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      cleanupRef.current = null;
      persist(widthRef.current);
    };
    cleanupRef.current = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
  }, [invert, maxWidth, minWidth, persist]);

  const reset = useCallback(() => {
    widthRef.current = defaultWidth;
    setWidth(defaultWidth);
    persist(defaultWidth);
  }, [defaultWidth, persist]);

  return { width, dragging, onMouseDown, reset };
}
