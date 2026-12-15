import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, FileText, Pencil, Stethoscope, Trash2, Upload } from "lucide-react";
import {
  createStudentCase,
  deleteStudentCaseDocument,
  fetchStudentCase,
  fetchStudentCases,
  postStudentCaseHistory,
  postStudentCaseWorkup,
  replaceStudentCaseDocument,
  submitStudentCase,
  updateStudentCaseDocument,
  uploadStudentCaseDocument,
} from "../../../api/student";
import {
  CASE_DIFFICULTIES,
  CASE_SPECIALTIES,
  type CaseDifficulty,
  type CaseSpecialty,
  type StudentCaseDetail,
  type StudentCaseDocument,
  type StudentCaseSummary,
  type StudentCaseTurn,
} from "../types";
import { relativeTime } from "../ui/format";
import { card } from "../ui/tokens";

const STEPS = ["Opening & Vitals", "History & Exam", "Diagnostic Workup", "Differential & Management Debrief"];

const field =
  "w-full rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-base text-[var(--sp-ink)] outline-none";

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

function vitalLabel(key: string): string {
  return key.replace(/_/g, " ");
}

const ClinicalCases: React.FC = () => {
  const [cases, setCases] = useState<StudentCaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [specialty, setSpecialty] = useState<CaseSpecialty>("Cardiology");
  const [difficulty, setDifficulty] = useState<CaseDifficulty>("Clinical Clerkship");
  const [active, setActive] = useState<StudentCaseDetail | null>(null);
  const [step, setStep] = useState(0);
  const [historyPrompt, setHistoryPrompt] = useState("");
  const [workupPrompt, setWorkupPrompt] = useState("");
  const [primary, setPrimary] = useState("");
  const [differentials, setDifferentials] = useState<string[]>([""]);
  const [management, setManagement] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLibrary = async () => {
    const rows = await fetchStudentCases();
    setCases(rows);
  };

  useEffect(() => {
    let cancelled = false;
    fetchStudentCases()
      .then((rows) => {
        if (!cancelled) setCases(rows);
      })
      .catch(() => {
        if (!cancelled) setError("Saved cases could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openCase = async (caseId: string) => {
    setBusy(true);
    setError(null);
    try {
      const detail = await fetchStudentCase(caseId);
      setActive(detail);
      setStep(detail.status === "submitted" ? 3 : 0);
      setPrimary(detail.submission?.primary_diagnosis ?? "");
      setDifferentials(detail.submission?.differentials.length ? detail.submission.differentials : [""]);
      setManagement(detail.submission?.management_plan ?? "");
      setHistoryPrompt("");
      setWorkupPrompt("");
    } catch (err) {
      setError(errorText(err, "That case could not be opened."));
    } finally {
      setBusy(false);
    }
  };

  const startCase = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const opening = await createStudentCase(specialty, difficulty);
      setActive({ ...opening, turns: [], submission: null, debrief: null, documents: [] });
      setStep(0);
      setPrimary("");
      setDifferentials([""]);
      setManagement("");
      await loadLibrary();
    } catch (err) {
      setError(errorText(err, "A case could not be started."));
    } finally {
      setBusy(false);
    }
  };

  const ask = async (kind: "history" | "workup") => {
    if (!active || active.status === "submitted" || busy) return;
    const prompt = (kind === "history" ? historyPrompt : workupPrompt).trim();
    if (!prompt) return;
    setBusy(true);
    setError(null);
    try {
      const turn =
        kind === "history"
          ? await postStudentCaseHistory(active.id, prompt)
          : await postStudentCaseWorkup(active.id, prompt);
      setActive((current) =>
        current && current.id === active.id ? { ...current, turns: [...current.turns, turn] } : current,
      );
      if (kind === "history") setHistoryPrompt("");
      else setWorkupPrompt("");
    } catch (err) {
      setError(errorText(err, "That question could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!active || active.status === "submitted" || busy) return;
    const diffs = differentials.map((item) => item.trim()).filter(Boolean);
    setBusy(true);
    setError(null);
    try {
      const detail = await submitStudentCase(active.id, primary.trim(), diffs, management.trim());
      setActive(detail);
      setStep(3);
      await loadLibrary();
    } catch (err) {
      setError(errorText(err, "The assessment could not be submitted."));
    } finally {
      setBusy(false);
    }
  };

  if (active) {
    return (
      <Encounter
        caseDetail={active}
        step={step}
        busy={busy}
        error={error}
        historyPrompt={historyPrompt}
        workupPrompt={workupPrompt}
        primary={primary}
        differentials={differentials}
        management={management}
        onStep={setStep}
        onHistory={setHistoryPrompt}
        onWorkup={setWorkupPrompt}
        onPrimary={setPrimary}
        onDifferentials={setDifferentials}
        onManagement={setManagement}
        onAsk={ask}
        onSubmit={submit}
        onDocuments={(documents) => setActive((current) => (current ? { ...current, documents } : current))}
        onBack={() => {
          setActive(null);
          setError(null);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <section className={`${card} p-5 sm:p-6`}>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Clinical Case Simulator</p>
        <h2 className="mt-2 text-2xl font-semibold text-[var(--sp-ink)]">Start a practice case</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--sp-ink-soft)]">
          Choose a specialty and a difficulty. The diagnosis stays hidden until you submit your assessment.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold text-[var(--sp-ink)]">
            Specialty
            <select
              value={specialty}
              onChange={(event) => setSpecialty(event.target.value as CaseSpecialty)}
              className={`${field} mt-1`}
            >
              {CASE_SPECIALTIES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-[var(--sp-ink)]">
            Difficulty
            <select
              value={difficulty}
              onChange={(event) => setDifficulty(event.target.value as CaseDifficulty)}
              className={`${field} mt-1`}
            >
              {CASE_DIFFICULTIES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.id} · {item.hint}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void startCase()}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
        >
          <Stethoscope size={18} />
          {busy ? "Starting…" : "Start case"}
        </button>
        {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      </section>

      <section className={`${card} p-5 sm:p-6`}>
        <h2 className="text-sm font-semibold text-[var(--sp-ink)]">Saved cases</h2>
        {loading ? (
          <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">Loading your cases…</p>
        ) : cases.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">No practice cases yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--sp-line)]">
            {cases.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => void openCase(item.id)}
                  className="flex w-full items-start justify-between gap-3 py-3 text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">{item.title}</span>
                    <span className="mt-1 block text-sm text-[var(--sp-ink-soft)]">
                      {item.specialty} · {item.difficulty}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-xs font-semibold uppercase text-[var(--sp-action)]">{item.status}</span>
                    <span className="mt-1 block text-xs text-[var(--sp-ink-soft)]">{relativeTime(item.updated_at)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

const Encounter: React.FC<{
  caseDetail: StudentCaseDetail;
  step: number;
  busy: boolean;
  error: string | null;
  historyPrompt: string;
  workupPrompt: string;
  primary: string;
  differentials: string[];
  management: string;
  onStep: (step: number) => void;
  onHistory: (value: string) => void;
  onWorkup: (value: string) => void;
  onPrimary: (value: string) => void;
  onDifferentials: (value: string[]) => void;
  onManagement: (value: string) => void;
  onAsk: (kind: "history" | "workup") => void;
  onSubmit: () => void;
  onDocuments: (documents: StudentCaseDocument[]) => void;
  onBack: () => void;
}> = ({
  caseDetail,
  step,
  busy,
  error,
  historyPrompt,
  workupPrompt,
  primary,
  differentials,
  management,
  onStep,
  onHistory,
  onWorkup,
  onPrimary,
  onDifferentials,
  onManagement,
  onAsk,
  onSubmit,
  onDocuments,
  onBack,
}) => {
  const history = caseDetail.turns.filter((turn) => turn.kind === "history");
  const workup = caseDetail.turns.filter((turn) => turn.kind === "workup");
  const locked = caseDetail.status === "submitted";

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--sp-action)]"
      >
        <ChevronLeft size={16} />
        Saved cases
      </button>
      <section className={`${card} p-5 sm:p-6`}>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">
          {caseDetail.specialty} · {caseDetail.difficulty}
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-[var(--sp-ink)]">{caseDetail.title}</h2>
        <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STEPS.map((label, index) => (
            <li key={label}>
              <button
                type="button"
                aria-current={step === index ? "step" : undefined}
                onClick={() => onStep(index)}
                className={[
                  "h-full w-full rounded-xl px-3 py-2 text-left text-sm font-semibold",
                  step === index
                    ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
                    : "bg-[var(--sp-bg)] text-[var(--sp-ink)]",
                ].join(" ")}
              >
                <span className="block text-[11px] font-bold uppercase tracking-wide opacity-80">{index + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>
      </section>

      <CaseDocuments caseId={caseDetail.id} documents={caseDetail.documents ?? []} onChange={onDocuments} />

      {step === 0 && (
        <section className={`${card} space-y-4 p-5 sm:p-6`}>
          <div>
            <h3 className="text-sm font-semibold text-[var(--sp-ink)]">Chief complaint</h3>
            <p className="mt-2 text-base leading-6 text-[var(--sp-ink)]">{caseDetail.chief_complaint}</p>
          </div>
          <blockquote className="rounded-xl bg-[var(--sp-bg)] px-4 py-3 text-base leading-6 text-[var(--sp-ink)]">
            “{caseDetail.opening}”
          </blockquote>
          <div>
            <h3 className="text-sm font-semibold text-[var(--sp-ink)]">Vitals</h3>
            <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Object.entries(caseDetail.vitals).map(([key, value]) => (
                <div key={key} className="rounded-xl bg-[var(--sp-bg)] px-3 py-2">
                  <dt className="text-xs font-semibold uppercase text-[var(--sp-ink-soft)]">{vitalLabel(key)}</dt>
                  <dd className="mt-1 text-base font-semibold text-[var(--sp-ink)]">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <button
            type="button"
            onClick={() => onStep(1)}
            className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)]"
          >
            Continue to history
          </button>
        </section>
      )}

      {step === 1 && (
        <TurnStep
          title="History and physical exam"
          placeholder="Ask about onset, radiation, and risk factors, or perform an exam"
          prompt={historyPrompt}
          turns={history}
          locked={locked}
          busy={busy}
          onPrompt={onHistory}
          onAsk={() => onAsk("history")}
        />
      )}

      {step === 2 && (
        <TurnStep
          title="Labs and imaging"
          placeholder="Request a test, such as ECG, troponin, or a chest X-ray"
          prompt={workupPrompt}
          turns={workup}
          locked={locked}
          busy={busy}
          onPrompt={onWorkup}
          onAsk={() => onAsk("workup")}
        />
      )}

      {step === 3 && (
        <section className={`${card} space-y-4 p-5 sm:p-6`}>
          <h3 className="text-sm font-semibold text-[var(--sp-ink)]">Your assessment</h3>
          <label className="block text-sm font-semibold text-[var(--sp-ink)]">
            Primary diagnosis
            <input
              value={primary}
              maxLength={1000}
              disabled={locked}
              onChange={(event) => onPrimary(event.target.value)}
              className={`${field} mt-1 disabled:opacity-70`}
            />
          </label>
          <div>
            <p className="text-sm font-semibold text-[var(--sp-ink)]">Differentials</p>
            <div className="mt-1 space-y-2">
              {differentials.map((item, index) => (
                <input
                  key={index}
                  value={item}
                  maxLength={300}
                  disabled={locked}
                  aria-label={`Differential ${index + 1}`}
                  onChange={(event) => {
                    const next = [...differentials];
                    next[index] = event.target.value;
                    onDifferentials(next);
                  }}
                  className={`${field} disabled:opacity-70`}
                />
              ))}
            </div>
            {!locked && differentials.length < 5 && (
              <button
                type="button"
                onClick={() => onDifferentials([...differentials, ""])}
                className="mt-2 text-sm font-semibold text-[var(--sp-action)]"
              >
                Add a differential
              </button>
            )}
          </div>
          <label className="block text-sm font-semibold text-[var(--sp-ink)]">
            Management plan
            <textarea
              value={management}
              maxLength={4000}
              rows={4}
              disabled={locked}
              onChange={(event) => onManagement(event.target.value)}
              className={`${field} mt-1 disabled:opacity-70`}
            />
          </label>
          {!locked && (
            <button
              type="button"
              disabled={busy || !primary.trim() || !management.trim()}
              onClick={onSubmit}
              className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
            >
              {busy ? "Scoring…" : "Submit assessment"}
            </button>
          )}
          {caseDetail.debrief && (
            <div className="space-y-3 rounded-xl bg-[var(--sp-bg)] p-4">
              <h3 className="text-sm font-semibold text-[var(--sp-ink)]">Debrief</h3>
              <p className="text-base leading-6 text-[var(--sp-ink)]">
                <span className="font-semibold">Diagnosis. </span>
                {caseDetail.debrief.diagnosis}
              </p>
              <p className="text-base leading-6 text-[var(--sp-ink)]">{caseDetail.debrief.correct}</p>
              {caseDetail.debrief.missed_red_flags.length > 0 && (
                <div>
                  <p className="text-sm font-semibold text-[var(--sp-ink)]">Missed red flags</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-base text-[var(--sp-ink)]">
                    {caseDetail.debrief.missed_red_flags.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {caseDetail.debrief.learning_points.length > 0 && (
                <div>
                  <p className="text-sm font-semibold text-[var(--sp-ink)]">Learning points</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-base text-[var(--sp-ink)]">
                    {caseDetail.debrief.learning_points.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-sm leading-6 text-[var(--sp-ink-soft)]">{caseDetail.debrief.disclaimer}</p>
            </div>
          )}
        </section>
      )}
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </div>
  );
};

const TurnStep: React.FC<{
  title: string;
  placeholder: string;
  prompt: string;
  turns: StudentCaseTurn[];
  locked: boolean;
  busy: boolean;
  onPrompt: (value: string) => void;
  onAsk: () => void;
}> = ({ title, placeholder, prompt, turns, locked, busy, onPrompt, onAsk }) => (
  <section className={`${card} p-5 sm:p-6`}>
    <h3 className="text-sm font-semibold text-[var(--sp-ink)]">{title}</h3>
    {turns.length === 0 ? (
      <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">No questions yet.</p>
    ) : (
      <ul className="mt-3 space-y-3">
        {turns.map((turn) => (
          <li key={turn.id} className="rounded-xl bg-[var(--sp-bg)] px-3 py-3">
            <p className="text-base font-semibold text-[var(--sp-ink)]">{turn.prompt}</p>
            <p className="mt-1 text-base leading-6 text-[var(--sp-ink-soft)]">{turn.response}</p>
          </li>
        ))}
      </ul>
    )}
    {!locked && (
      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          onAsk();
        }}
      >
        <label className="min-w-0 flex-1">
          <span className="sr-only">{title}</span>
          <input
            value={prompt}
            maxLength={1000}
            placeholder={placeholder}
            onChange={(event) => onPrompt(event.target.value)}
            className={field}
          />
        </label>
        <button
          type="submit"
          disabled={busy || !prompt.trim()}
          className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
        >
          Ask
        </button>
      </form>
    )}
  </section>
);

const CaseDocuments: React.FC<{
  caseId: string;
  documents: StudentCaseDocument[];
  onChange: (documents: StudentCaseDocument[]) => void;
}> = ({ caseId, documents, onChange }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filename, setFilename] = useState("");
  const [body, setBody] = useState("");
  const [replacement, setReplacement] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const replace = (next: StudentCaseDocument) => {
    onChange(documents.map((row) => (row.id === next.id ? next : row)));
  };

  const upload = async (file: File | null) => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await uploadStudentCaseDocument(caseId, file);
      onChange([created, ...documents.filter((row) => row.id !== created.id)]);
      beginEdit(created);
    } catch (err) {
      setError(errorText(err, "That document could not be uploaded."));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const writeNote = async () => {
    if (busy) return;
    const file = new File(["Write your note here."], "case-note.txt", { type: "text/plain" });
    await upload(file);
  };

  const beginEdit = (document: StudentCaseDocument) => {
    setEditingId(document.id);
    setFilename(document.filename);
    setBody(document.body ?? "");
    setReplacement(null);
    setError(null);
  };

  const save = async (document: StudentCaseDocument) => {
    setBusy(true);
    setError(null);
    try {
      let current = document;
      if (replacement) {
        current = await replaceStudentCaseDocument(caseId, document.id, replacement);
      }
      const nextName = filename.trim();
      const nameChanged = Boolean(nextName) && nextName !== current.filename;
      const bodyChanged = !replacement && current.kind === "note" && body !== (current.body ?? "");
      if (nameChanged || bodyChanged) {
        current = await updateStudentCaseDocument(caseId, current.id, {
          ...(nameChanged ? { filename: nextName } : {}),
          ...(bodyChanged ? { body } : {}),
        });
      }
      replace(current);
      setEditingId(null);
      setReplacement(null);
    } catch (err) {
      setError(errorText(err, "That document could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (documentId: string) => {
    setBusy(true);
    setError(null);
    try {
      await deleteStudentCaseDocument(caseId, documentId);
      onChange(documents.filter((row) => row.id !== documentId));
      if (editingId === documentId) setEditingId(null);
    } catch (err) {
      setError(errorText(err, "That document could not be removed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${card} p-5 sm:p-6`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--sp-ink)]">Case documents</h3>
          <p className="mt-1 text-sm text-[var(--sp-ink-soft)]">
            Upload a PDF, image, or text file, then edit the name and the note. A PDF or image can be replaced with a new file.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void writeNote()}
            className="rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2 text-sm font-semibold text-[var(--sp-ink)] disabled:opacity-60"
          >
            New note
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--sp-action)] px-3 py-2 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
          >
            <Upload size={16} />
            {busy ? "Working…" : "Upload"}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.txt,.png,.jpg,.jpeg,.webp,application/pdf,text/plain,image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(event) => void upload(event.target.files?.[0] ?? null)}
        />
      </div>
      {documents.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--sp-ink-soft)]">No documents on this case yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {documents.map((document) => {
            const open = editingId === document.id;
            return (
              <li key={document.id} className="rounded-xl bg-[var(--sp-bg)] px-3 py-3">
                {open ? (
                  <div className="space-y-2">
                    <label className="block text-sm font-semibold text-[var(--sp-ink)]">
                      Filename
                      <input value={filename} onChange={(event) => setFilename(event.target.value)} className={`${field} mt-1`} />
                    </label>
                    {document.kind === "note" ? (
                      <label className="block text-sm font-semibold text-[var(--sp-ink)]">
                        Document
                        <textarea
                          value={body}
                          rows={8}
                          onChange={(event) => setBody(event.target.value)}
                          className={`${field} mt-1`}
                        />
                      </label>
                    ) : (
                      <p className="text-sm text-[var(--sp-ink-soft)]">
                        This {document.kind} stays as a file. Replace it to change the contents.
                      </p>
                    )}
                    <label className="block text-sm font-semibold text-[var(--sp-ink)]">
                      Replace file
                      <input
                        type="file"
                        accept=".pdf,.txt,.png,.jpg,.jpeg,.webp,application/pdf,text/plain,image/png,image/jpeg,image/webp"
                        onChange={(event) => setReplacement(event.target.files?.[0] ?? null)}
                        className="mt-1 block w-full text-sm text-[var(--sp-ink)]"
                      />
                    </label>
                    {replacement && (
                      <p className="text-xs text-[var(--sp-ink-soft)]">Ready to replace with {replacement.name}</p>
                    )}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void save(document)}
                        className="rounded-xl bg-[var(--sp-action)] px-3 py-2 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-xl px-3 py-2 text-sm font-semibold text-[var(--sp-ink-soft)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <FileText size={16} className="shrink-0 text-[var(--sp-action)]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">{document.filename}</span>
                      <span className="text-xs text-[var(--sp-ink-soft)]">{document.kind}</span>
                      {document.kind === "note" && document.body && (
                        <span className="mt-1 block line-clamp-2 text-sm text-[var(--sp-ink)]">{document.body}</span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => beginEdit(document)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-semibold text-[var(--sp-action)] hover:bg-white"
                    >
                      <Pencil size={14} />
                      Edit
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${document.filename}`}
                      disabled={busy}
                      onClick={() => void remove(document.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-semibold text-[var(--sp-ink-soft)] hover:bg-white"
                    >
                      <Trash2 size={14} />
                      Delete
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
    </section>
  );
};

export default ClinicalCases;
