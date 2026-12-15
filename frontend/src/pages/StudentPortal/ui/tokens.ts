import type { CSSProperties } from "react";

/**
 * DKAI Student visual system.
 * Deep navy sidebar and headers, white cards, medical royal-blue actions.
 * Isolated from the patient portal stone/teal tokens.
 */

export const cssVars = {
  light: {
    "--sp-bg": "#F3F6FB",
    "--sp-surface": "#FFFFFF",
    "--sp-navy": "#0B1E3F",
    "--sp-navy-ink": "#F8FAFC",
    "--sp-navy-muted": "#93A4BE",
    "--sp-ink": "#0F172A",
    "--sp-ink-soft": "#475569",
    "--sp-line": "#E2E8F0",
    "--sp-action": "#1D63ED",
    "--sp-action-ink": "#FFFFFF",
    "--sp-action-soft": "#DBEAFE",
    "--sp-action-soft-ink": "#1E3A8A",
  },
  dark: {
    "--sp-bg": "#071422",
    "--sp-surface": "#10243F",
    "--sp-navy": "#06101F",
    "--sp-navy-ink": "#F8FAFC",
    "--sp-navy-muted": "#93A4BE",
    "--sp-ink": "#F8FAFC",
    "--sp-ink-soft": "#CBD5E1",
    "--sp-line": "rgba(255,255,255,0.08)",
    "--sp-action": "#1D63ED",
    "--sp-action-ink": "#FFFFFF",
    "--sp-action-soft": "rgba(59,130,246,0.18)",
    "--sp-action-soft-ink": "#DBEAFE",
  },
} as const;

export const fontStack =
  '"Source Sans 3", "Noto Sans Devanagari", ui-sans-serif, system-ui, sans-serif';

export const card =
  "rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-surface)] shadow-[0_8px_24px_rgba(11,30,63,0.06)]";

export function portalThemeStyle(isDark: boolean): CSSProperties {
  return {
    ...cssVars[isDark ? "dark" : "light"],
    fontFamily: fontStack,
  } as CSSProperties;
}
