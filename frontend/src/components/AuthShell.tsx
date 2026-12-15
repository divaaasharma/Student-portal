import React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "../contexts/ThemeContext";
import BrandMark from "../pages/StudentPortal/components/BrandMark";
import { portalThemeStyle } from "../pages/StudentPortal/ui/tokens";

type AuthShellProps = {
  title: string;
  subtitle: string;
  children: React.ReactNode;
};

export default function AuthShell({ title, subtitle, children }: AuthShellProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <div
      className="relative flex min-h-screen items-center justify-center px-4 py-10"
      style={{
        ...portalThemeStyle(isDark),
        background: isDark
          ? "radial-gradient(ellipse at 20% 0%, #12305A 0%, var(--sp-bg) 55%)"
          : "radial-gradient(ellipse at 20% 0%, #DBEAFE 0%, var(--sp-bg) 55%)",
      }}
    >
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
        className="absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-full border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--sp-ink)] shadow-sm transition hover:bg-[var(--sp-action-soft)]"
      >
        {isDark ? <Sun size={14} aria-hidden /> : <Moon size={14} aria-hidden />}
        {isDark ? "Light" : "Dark"}
      </button>

      <div className="w-full max-w-md rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-surface)] p-8 shadow-[0_16px_40px_rgba(11,30,63,0.12)]">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--sp-navy)]">
            <BrandMark className="h-8 w-8 bg-transparent" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--sp-action)]">
              DKAI Student
            </p>
            <h1 className="text-xl font-semibold text-[var(--sp-ink)]">{title}</h1>
          </div>
        </div>
        <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
