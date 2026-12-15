import type { MouseEvent } from "react";

export function SidebarResizeHandle({
  label,
  active,
  edge,
  onMouseDown,
  onDoubleClick,
}: {
  label: string;
  active: boolean;
  edge: "left" | "right";
  onMouseDown: (event: MouseEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      onMouseDown={onMouseDown}
      onDoubleClick={(event) => {
        event.preventDefault();
        onDoubleClick();
      }}
      className={`group absolute inset-y-0 z-30 w-2 cursor-col-resize touch-none ${
        edge === "left" ? "left-0 -translate-x-1/2" : "right-0 translate-x-1/2"
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 transition-[width,background-color] duration-150 ${
          active ? "w-0.5 bg-[#2563EB]" : "w-px bg-[var(--sp-line)] group-hover:w-0.5 group-hover:bg-[#2563EB]"
        }`}
      />
    </div>
  );
}
