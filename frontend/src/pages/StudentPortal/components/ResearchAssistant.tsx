import React, { useEffect, useState } from "react";
import { BookOpen } from "lucide-react";
import {
  createResearchBrief,
  deleteResearchBrief,
  fetchResearchBrief,
  fetchResearchBriefs,
} from "../../../api/student";
import {
  RESEARCH_MODES,
  type ResearchBrief,
  type ResearchBriefSummary,
  type ResearchClaim,
  type ResearchMode,
} from "../types";
import { relativeTime } from "../ui/format";
import { card } from "../ui/tokens";
import EvidenceCore from "./EvidenceCore";
import MedicalSearch from "./MedicalSearch";
import ResearchCompanion from "./ResearchCompanion";

const field =
  "w-full min-w-0 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-base text-[var(--sp-ink)] outline-none";

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

const ClaimList: React.FC<{ title: string; claims: ResearchClaim[] }> = ({ title, claims }) => {
  if (claims.length === 0) return null;
  return (
    <div>
      <h3 className="text-sm font-semibold text-[var(--sp-ink)]">{title}</h3>
      <ul className="mt-2 space-y-2">
        {claims.map((claim) => (
          <li key={`${claim.source.url}-${claim.text}`} className="rounded-xl bg-[var(--sp-bg)] px-3 py-3">
            <p className="break-words text-base leading-6 text-[var(--sp-ink)]">{claim.text}</p>
            <a
              href={claim.source.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 block break-all text-sm font-semibold text-[var(--sp-action)]"
            >
              {claim.source.title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
};

const ResearchAssistant: React.FC = () => {
  const [mode, setMode] = useState<ResearchMode>("synthesis");
  const [query, setQuery] = useState("");
  const [briefs, setBriefs] = useState<ResearchBriefSummary[]>([]);
  const [active, setActive] = useState<ResearchBrief | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBriefs(await fetchResearchBriefs());
  };

  useEffect(() => {
    let cancelled = false;
    fetchResearchBriefs()
      .then((rows) => {
        if (!cancelled) setBriefs(rows);
      })
      .catch(() => {
        if (!cancelled) setError("Saved briefs could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const run = async () => {
    if (busy || !query.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await createResearchBrief(query.trim(), mode);
      setNotice(result.notice);
      setActive(result.brief);
      if (result.brief) await load();
    } catch (err) {
      setError(errorText(err, "The research brief could not be created."));
    } finally {
      setBusy(false);
    }
  };

  const open = async (briefId: string) => {
    setBusy(true);
    setError(null);
    try {
      setActive(await fetchResearchBrief(briefId));
      setNotice(null);
    } catch (err) {
      setError(errorText(err, "That brief could not be opened."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (briefId: string) => {
    setBusy(true);
    setError(null);
    try {
      await deleteResearchBrief(briefId);
      if (active?.id === briefId) setActive(null);
      await load();
    } catch (err) {
      setError(errorText(err, "That brief could not be deleted."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <EvidenceCore />
      <MedicalSearch />
      <ResearchCompanion />
      <section className={`${card} p-5 sm:p-6`}>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">AI Medical Research</p>
        <h2 className="mt-2 text-2xl font-semibold text-[var(--sp-ink)]">Cited research briefs</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--sp-ink-soft)]">
          Claims are kept only when their citation was retrieved from a medical source.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {RESEARCH_MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className={[
                "rounded-xl px-3 py-2 text-left text-sm font-semibold",
                mode === item.id
                  ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]"
                  : "bg-[var(--sp-bg)] text-[var(--sp-ink)]",
              ].join(" ")}
            >
              {item.label}
            </button>
          ))}
        </div>
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <label className="min-w-0 flex-1">
            <span className="sr-only">Research question</span>
            <input
              value={query}
              maxLength={1000}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ask a medical research question"
              className={field}
            />
          </label>
          <button
            type="submit"
            disabled={busy || !query.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
          >
            <BookOpen size={18} />
            {busy ? "Working…" : "Create brief"}
          </button>
        </form>
        {notice && <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">{notice}</p>}
        {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      </section>

      {active && (
        <section className={`${card} space-y-4 p-5 sm:p-6`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="min-w-0 break-words text-xl font-semibold text-[var(--sp-ink)]">{active.title}</h2>
            <button
              type="button"
              onClick={() => void remove(active.id)}
              className="text-sm font-semibold text-red-600"
            >
              Delete
            </button>
          </div>
          {active.body.synthesis && (
            <div className="space-y-4">
              <ClaimList title="Consensus" claims={active.body.synthesis.consensus} />
              <ClaimList title="Controversies" claims={active.body.synthesis.controversies} />
              <ClaimList title="Open gaps" claims={active.body.synthesis.gaps} />
            </div>
          )}
          {active.body.protocol && (
            <div className="space-y-4">
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Object.entries(active.body.protocol.pico).map(([key, value]) => (
                  <div key={key} className="rounded-xl bg-[var(--sp-bg)] px-3 py-2">
                    <dt className="text-xs font-semibold uppercase text-[var(--sp-ink-soft)]">{key}</dt>
                    <dd className="mt-1 break-words text-base text-[var(--sp-ink)]">{value}</dd>
                  </div>
                ))}
              </dl>
              {active.body.protocol.sections.map((section) => (
                <div key={section.heading}>
                  <h3 className="text-sm font-semibold text-[var(--sp-ink)]">{section.heading}</h3>
                  <p className="mt-1 break-words text-base leading-6 text-[var(--sp-ink)]">{section.text}</p>
                  <ul className="mt-2 space-y-1">
                    {section.sources.map((source) => (
                      <li key={source.url}>
                        <a href={source.url} target="_blank" rel="noreferrer" className="break-all text-sm font-semibold text-[var(--sp-action)]">
                          {source.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          <p className="text-sm leading-6 text-[var(--sp-ink-soft)]">{active.disclaimer}</p>
        </section>
      )}

      <section className={`${card} p-5 sm:p-6`}>
        <h2 className="text-sm font-semibold text-[var(--sp-ink)]">Saved briefs</h2>
        {briefs.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">No research briefs yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--sp-line)]">
            {briefs.map((brief) => (
              <li key={brief.id} className="flex items-start justify-between gap-3 py-3">
                <button type="button" onClick={() => void open(brief.id)} className="min-w-0 text-left">
                  <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">{brief.title}</span>
                  <span className="mt-1 block text-sm text-[var(--sp-ink-soft)]">
                    {brief.mode} · {relativeTime(brief.created_at)}
                  </span>
                </button>
                <button type="button" onClick={() => void remove(brief.id)} className="shrink-0 text-sm font-semibold text-red-600">
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default ResearchAssistant;
