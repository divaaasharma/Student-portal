import React, { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

type PasswordFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
  hint?: string;
};

const inputClass =
  "mt-1.5 w-full rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2.5 pr-11 text-sm text-[var(--sp-ink)] outline-none transition placeholder:text-[var(--sp-ink-soft)]/60 focus:border-[var(--sp-action)] focus:ring-2 focus:ring-[var(--sp-action)]/25";

export default function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete = "current-password",
  required = true,
  minLength,
  hint,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <label className="block text-sm font-medium text-[var(--sp-ink)]" htmlFor={id}>
      {label}
      <span className="relative mt-1.5 block">
        <input
          id={id}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required={required}
          minLength={minLength}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={inputClass}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--sp-ink-soft)] transition hover:bg-[var(--sp-action-soft)] hover:text-[var(--sp-action-soft-ink)]"
        >
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </span>
      {hint ? <span className="mt-1 block text-xs font-normal text-[var(--sp-ink-soft)]">{hint}</span> : null}
    </label>
  );
}
