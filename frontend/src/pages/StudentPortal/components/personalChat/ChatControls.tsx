import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { iconButton } from "./chatUtils";

type MenuItem = { label: string; icon: ReactNode; action: () => void; disabled?: boolean; destructive?: boolean; divider?: boolean };

export function ChatMenu({
  label, icon, items, up = false, left = false, disabled, triggerClassName = iconButton, portalStyle,
}: {
  label: string; icon: ReactNode; items: MenuItem[]; up?: boolean; left?: boolean;
  disabled?: boolean; triggerClassName?: string; portalStyle?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const startAtEnd = useRef(false);
  const useBodyPortal = Boolean(portalStyle);
  const id = useId();
  const close = (restore = false) => {
    setOpen(false);
    if (restore) trigger.current?.focus();
  };
  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const viewport = window.visualViewport;
    const position = () => {
      if (!trigger.current || !menu.current) return;
      const anchor = trigger.current.getBoundingClientRect();
      const element = menu.current;
      const viewportWidth = viewport?.width ?? (document.documentElement.clientWidth || window.innerWidth);
      const viewportHeight = viewport?.height ?? (document.documentElement.clientHeight || window.innerHeight);
      const edgeX = Math.min(8, viewportWidth / 4);
      const edgeY = Math.min(8, viewportHeight / 4);
      const minX = (viewport?.offsetLeft ?? 0) + edgeX;
      const minY = (viewport?.offsetTop ?? 0) + edgeY;
      const maxWidth = viewportWidth - 2 * edgeX;
      const maxHeight = viewportHeight - 2 * edgeY;
      const maxY = minY + maxHeight;
      const gap = 4;
      element.style.maxWidth = `${maxWidth}px`;
      if (useBodyPortal) element.style.minWidth = `min(12rem, ${maxWidth}px)`;
      element.style.maxHeight = "none";
      const { height } = element.getBoundingClientRect();
      const above = Math.max(0, anchor.top - gap - minY);
      const below = Math.max(0, maxY - anchor.bottom - gap);
      const raise = up ? above >= height || above > below : below < height && above > below;
      const available = Math.min(maxHeight, raise ? above : below);
      // On very short viewports, overlap the trigger if neither side can show an option.
      const limit = available < Math.min(40, height) ? maxHeight : available;
      element.style.maxHeight = `${limit}px`;
      const { width, height: displayedHeight } = element.getBoundingClientRect();
      const x = left ? anchor.left : anchor.right - width;
      const y = raise ? anchor.top - gap - displayedHeight : anchor.bottom + gap;
      element.style.left = `${Math.max(minX, Math.min(minX + maxWidth - width, x))}px`;
      element.style.top = `${Math.max(minY, Math.min(maxY - displayedHeight, y))}px`;
      return raise;
    };
    const raise = position();
    const options = menu.current.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    options[startAtEnd.current ? options.length - 1 : 0]?.focus({ preventScroll: true });
    if (useBodyPortal && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      menu.current.animate?.(
        [{ opacity: 0, transform: `translateY(${raise ? "4px" : "-4px"}) scale(0.98)` }, { opacity: 1, transform: "none" }],
        { duration: 130, easing: "ease-out" },
      );
    }
    const closeOutside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) close();
    };
    const moved = (event: Event) => {
      if (event.type === "scroll" && menu.current?.contains(event.target as Node)) return;
      close();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("scroll", moved, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  }, [open, left, up, useBodyPortal]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const root = open ? (useBodyPortal ? document.body : trigger.current?.closest("[data-direct-chat]")) : null;
  return (
    <>
      <button type="button" ref={trigger} aria-label={label} title={label} aria-expanded={open}
        aria-haspopup={useBodyPortal ? "menu" : undefined} aria-controls={open ? id : undefined} disabled={disabled}
        className={triggerClassName} onClick={() => { startAtEnd.current = false; setOpen((value) => !value); }} onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            startAtEnd.current = event.key === "ArrowUp";
            setOpen(true);
          } else if (event.key === "Escape" && open) {
            event.preventDefault(); close(true);
          }
        }}>
        {icon}
      </button>
      {root && createPortal(
        <div ref={menu} id={id} role={useBodyPortal ? "menu" : "group"} aria-label={label} style={portalStyle}
          className={`fixed w-max max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] p-1.5 shadow-lg ${useBodyPortal ? "z-[60] min-w-[12rem]" : "z-40"}`}
          onBlur={(event) => {
            if (event.relatedTarget && event.relatedTarget !== trigger.current && !event.currentTarget.contains(event.relatedTarget)) close();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault(); event.stopPropagation(); close(true); return;
            }
            if (event.key === "Tab") { close(true); return; }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
            if (!options.length) return;
            event.preventDefault();
            const index = options.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
              : event.key === "ArrowDown" ? (index + 1) % options.length
                : index < 0 ? options.length - 1 : (index - 1 + options.length) % options.length;
            options[next]?.focus();
          }}>
          {items.map((item) => (
            <Fragment key={item.label}>
              {item.divider && <div role="separator" className="my-1 border-t border-[var(--sp-line)]" />}
              <button type="button" role={useBodyPortal ? "menuitem" : undefined} tabIndex={useBodyPortal ? -1 : undefined} disabled={item.disabled}
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--sp-action)] disabled:opacity-40 ${
                  item.destructive ? "text-red-700 hover:bg-red-500/10 dark:text-red-300" : "text-[var(--sp-ink)] hover:bg-[var(--sp-action-soft)] focus-visible:bg-[var(--sp-action-soft)]"
                }`}
                onClick={() => { close(true); item.action(); }}>
                {item.icon} {item.label}
              </button>
            </Fragment>
          ))}
        </div>,
        root,
      )}
    </>
  );
}

export function ChatDialog({ title, children, close, onKeyDown, fullscreen = false, drawer = false, dismissible = true }: {
  title: string; children: ReactNode; close: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDialogElement>) => void; fullscreen?: boolean; drawer?: boolean; dismissible?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={dialog} aria-label={title} aria-modal="true" onKeyDown={onKeyDown}
      onCancel={(event) => { event.preventDefault(); if (dismissible) close(); }}
      onClick={drawer && dismissible ? (event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      } : undefined}
      className={`overflow-auto bg-[var(--sp-surface)] p-4 text-[var(--sp-ink)] backdrop:bg-black/65 ${
        fullscreen ? "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none border-none open:flex open:flex-col"
          : drawer ? "fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-md border-l border-[var(--sp-line)] p-5 shadow-xl"
            : "m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg rounded-2xl border border-[var(--sp-line)] shadow-xl"
      }`}>
      <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <button type="button" className={iconButton} disabled={!dismissible} onClick={close} aria-label={`Close ${title}`}><X size={20} /></button>
      </div>
      {children}
    </dialog>
  );
}
