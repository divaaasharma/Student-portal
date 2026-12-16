import React, { useEffect, useState } from "react";
import { ExternalLink, Search, ShieldCheck } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { postStudentMedicalSearch } from "../../../api/student";
import type { StudentSearchResponse } from "../types";
import { card } from "../ui/tokens";

const DISCLAIMER =
  "Study support for medical students. This is not a diagnosis, a prescription, or clinical advice.";

const SAMPLES = [
  "Pathophysiology of acute heart failure",
  "Mechanism of action of ACE inhibitors",
  "Differential diagnosis of microcytic anemia",
  "First-line management of acute asthma",
];

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

const MedicalSearch: React.FC = () => {
  const [params] = useSearchParams();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<StudentSearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const preset = params.get("q");
    if (preset) setQuery(preset);
  }, [params]);

  const submit = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setQuery(trimmed);
    setBusy(true);
    setError(null);
    try {
      setResult(await postStudentMedicalSearch(trimmed));
    } catch (err) {
      setResult(null);
      setError(errorText(err, "Medical search could not be completed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className={`${card} p-5 sm:p-8`}>
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">AI Medical Research</p>
          <h2 className="mt-2 text-2xl font-semibold text-[var(--sp-ink)]">Evidence-based study search</h2>
          <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-[var(--sp-action-soft)] px-3 py-1 text-xs font-semibold text-[var(--sp-action-soft-ink)]">
            <ShieldCheck size={14} />
            Grounded in PubMed, NIH, WHO, CDC, and peer-reviewed guidelines
          </p>
          <p className="mt-3 text-sm leading-6 text-[var(--sp-ink-soft)]">{DISCLAIMER}</p>
        </div>
        <form
          className="mx-auto mt-5 flex max-w-2xl flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(query);
          }}
        >
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Medical question</span>
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--sp-ink-soft)]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              maxLength={1000}
              placeholder="Ask a medical or healthcare question"
              className="w-full rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] py-2.5 pl-10 pr-3 text-base text-[var(--sp-ink)] outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !query.trim()}
            className="rounded-xl bg-[var(--sp-action)] px-5 py-2.5 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-50"
          >
            {busy ? "Searching…" : "Search"}
          </button>
        </form>
        <div className="mx-auto mt-4 flex max-w-2xl flex-col gap-2">
          {SAMPLES.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={busy}
              className="rounded-xl bg-[var(--sp-bg)] px-3 py-2 text-left text-sm font-medium text-[var(--sp-ink)] hover:bg-[var(--sp-action-soft)] disabled:opacity-50"
              onClick={() => void submit(sample)}
            >
              {sample}
            </button>
          ))}
        </div>
        {error && <p className="mx-auto mt-3 max-w-2xl text-sm text-[var(--sp-ink-soft)]">{error}</p>}
      </div>

      {result && !result.accepted && (
        <div
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"
        >
          <p className="font-semibold">Medical questions only</p>
          <p className="mt-1">{result.notice}</p>
        </div>
      )}

      {result?.accepted && result.notice && (
        <p className="rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-4 py-3 text-sm text-[var(--sp-ink-soft)]">
          {result.notice}
        </p>
      )}

      {result?.accepted && result.answers.length > 0 && (
        <ol className="space-y-3">
          {result.answers.map((answer, index) => {
            const isPubMed = /pubmed\.ncbi\.nlm\.nih\.gov/i.test(answer.source.url);
            const pmid = answer.source.url.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i)?.[1];
            return (
            <li key={`${answer.source.url}-${index}`} className={`${card} p-4 sm:p-5`}>
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--sp-action)] text-sm font-bold text-white">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-6 text-[var(--sp-ink)]">{answer.point}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {isPubMed && (
                      <span className="rounded-full bg-[var(--sp-action)] px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white">
                        PubMed{pmid ? ` ${pmid}` : ""}
                      </span>
                    )}
                    {answer.source.published && (
                      <span className="rounded-full bg-[var(--sp-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--sp-ink-soft)]">
                        {answer.source.published}
                      </span>
                    )}
                    <a
                      href={answer.source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--sp-action-soft)] px-3 py-1 text-sm font-semibold text-[var(--sp-action)]"
                    >
                      <span className="truncate">{answer.source.title}</span>
                      <ExternalLink size={14} className="shrink-0" />
                    </a>
                  </div>
                </div>
              </div>
            </li>
            );
          })}
        </ol>
      )}
    </section>
  );
};

export default MedicalSearch;
