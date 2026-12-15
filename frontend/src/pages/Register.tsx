import React, { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { registerStudent } from "../api/auth";
import AuthShell from "../components/AuthShell";
import PasswordField from "../components/PasswordField";
import { useAuth } from "../contexts/AuthContext";

const fieldClass =
  "mt-1.5 w-full rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-3 py-2.5 text-sm text-[var(--sp-ink)] outline-none transition placeholder:text-[var(--sp-ink-soft)]/60 focus:border-[var(--sp-action)] focus:ring-2 focus:ring-[var(--sp-action)]/25";

function errorDetail(err: unknown): string {
  if (err && typeof err === "object" && "response" in err) {
    const detail = (err as { response?: { data?: { detail?: unknown } } }).response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((item) => (typeof item === "object" && item && "msg" in item ? String((item as { msg: string }).msg) : String(item)))
        .join(" ");
    }
  }
  return err instanceof Error ? err.message : "Registration failed.";
}

export default function RegisterPage() {
  const { isAuthenticated, loading, login } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [institution, setInstitution] = useState("");
  const [courseYear, setCourseYear] = useState("");
  const [interests, setInterests] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!loading && isAuthenticated) {
    return <Navigate to="/student" replace />;
  }

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const interestList = interests
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

      await registerStudent({
        email: email.trim(),
        password,
        full_name: fullName.trim(),
        institution: institution.trim(),
        course_year: courseYear.trim(),
        interests: interestList.length ? interestList : undefined,
      });
      await login({ email: email.trim(), password });
      navigate("/student", { replace: true });
    } catch (err) {
      setError(errorDetail(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Join the academic workspace with your school details."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <label className="block text-sm font-medium text-[var(--sp-ink)]" htmlFor="reg-name">
          Full name
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className={fieldClass}
          />
        </label>

        <label className="block text-sm font-medium text-[var(--sp-ink)]" htmlFor="reg-email">
          Email
          <input
            id="reg-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={fieldClass}
          />
        </label>

        <label className="block text-sm font-medium text-[var(--sp-ink)]" htmlFor="reg-institution">
          Institution
          <input
            id="reg-institution"
            type="text"
            required
            placeholder="e.g. AIIMS New Delhi"
            value={institution}
            onChange={(e) => setInstitution(e.target.value)}
            className={fieldClass}
          />
        </label>

        <label className="block text-sm font-medium text-[var(--sp-ink)]" htmlFor="reg-course">
          Course / year
          <input
            id="reg-course"
            type="text"
            required
            placeholder="e.g. MBBS, Year 3"
            value={courseYear}
            onChange={(e) => setCourseYear(e.target.value)}
            className={fieldClass}
          />
        </label>

        <label className="block text-sm font-medium text-[var(--sp-ink)]" htmlFor="reg-interests">
          Interests <span className="font-normal text-[var(--sp-ink-soft)]">(optional)</span>
          <input
            id="reg-interests"
            type="text"
            placeholder="Cardiology, Anatomy"
            value={interests}
            onChange={(e) => setInterests(e.target.value)}
            className={fieldClass}
          />
        </label>

        <PasswordField
          id="reg-password"
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          minLength={12}
          hint="At least 12 characters."
        />

        <PasswordField
          id="reg-confirm"
          label="Confirm password"
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          minLength={12}
        />

        {error && (
          <p
            className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-200"
            role="alert"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] transition hover:brightness-110 disabled:opacity-60"
        >
          {submitting ? "Creating account…" : "Create account"}
        </button>

        <p className="text-center text-sm text-[var(--sp-ink-soft)]">
          Already have an account?{" "}
          <Link to="/login" className="font-semibold text-[var(--sp-action)] hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
