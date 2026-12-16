import React, { useEffect, useState } from "react";
import {
  askEvidenceByVoice,
  askEvidenceSession,
  attachEvidencePapers,
  createEvidenceSession,
  fetchEvidenceProfile,
  searchEvidencePapers,
  uploadEvidencePdf,
  type EvidenceClaim,
  type EvidenceProfile,
  type EvidenceSession,
  type EvidenceWork,
} from "../../../api/student";
import { card } from "../ui/tokens";

const field =
  "w-full min-w-0 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-base text-[var(--sp-ink)] outline-none";

const LABELS: Record<EvidenceClaim["label"], string> = {
  published_finding: "Published finding",
  author_interpretation: "Author interpretation",
  ai_idea: "AI-generated idea",
  unsupported: "Not in the paper",
};

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

const ClaimBlock: React.FC<{ claim: EvidenceClaim }> = ({ claim }) => (
  <li className="rounded-xl bg-[var(--sp-bg)] px-3 py-3">
    <p className="text-xs font-bold uppercase tracking-wide text-[var(--sp-action)]">{LABELS[claim.label]}</p>
    <p className="mt-1 break-words text-base leading-6 text-[var(--sp-ink)]">{claim.text}</p>
    {claim.quote && (
      <blockquote className="mt-2 break-words border-l-2 border-[var(--sp-line)] pl-3 text-sm leading-6 text-[var(--sp-ink-soft)]">
        {claim.quote}
      </blockquote>
    )}
    {claim.reason && <p className="mt-2 text-sm text-[var(--sp-ink-soft)]">{claim.reason}</p>}
    {claim.openalex_id && (
      <a
        href={
          /^PMID:\d+$/i.test(claim.openalex_id)
            ? `https://pubmed.ncbi.nlm.nih.gov/${claim.openalex_id.replace(/^PMID:/i, "")}/`
            : `https://openalex.org/${claim.openalex_id}`
        }
        target="_blank"
        rel="noreferrer"
        className="mt-1 block text-sm font-semibold text-[var(--sp-action)]"
      >
        {claim.openalex_id}
      </a>
    )}
  </li>
);

const EvidenceCore: React.FC = () => {
  const [profile, setProfile] = useState<EvidenceProfile | null>(null);
  const [question, setQuestion] = useState("");
  const [session, setSession] = useState<EvidenceSession | null>(null);
  const [results, setResults] = useState<EvidenceWork[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [ask, setAsk] = useState("");
  const [pdfFor, setPdfFor] = useState("");
  const [language, setLanguage] = useState<"en" | "hi">("en");
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchEvidenceProfile()
      .then((row) => {
        if (!cancelled) setProfile(row);
      })
      .catch(() => {
        if (!cancelled) setError("Your research profile could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err, "The evidence check could not be completed."));
    } finally {
      setBusy(false);
    }
  };

  const claims = session?.appraisal
    ? [...session.appraisal.supported, ...session.appraisal.ideas, ...session.appraisal.unsupported]
    : session?.claims ?? [];

  return (
    <section className={`${card} space-y-4 p-5 sm:p-6`}>
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Evidence core</p>
      <h2 className="text-2xl font-semibold text-[var(--sp-ink)]">Check a claim against a paper</h2>
      <p className="max-w-2xl text-sm leading-6 text-[var(--sp-ink-soft)]">
        Education and research appraisal only. It does not diagnose, read ECGs, or interpret images. A sentence is shown as a finding only when a verified paper contains that passage. Ideas are labeled separately and are not results.
      </p>
      {profile && (
        <p className="text-sm text-[var(--sp-ink)]">
          {[profile.full_name, profile.course_year, profile.institution].filter(Boolean).join(" · ") || "Add your course year in Settings so questions stay in context."}
          {profile.interests.length > 0 ? ` · ${profile.interests.join(", ")}` : ""}
        </p>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const created = await createEvidenceSession(question.trim());
            setSession(created);
            setResults([]);
            setPicked([]);
          });
        }}
      >
        <label>
          <span className="text-sm font-semibold text-[var(--sp-ink)]">Research question</span>
          <textarea
            value={question}
            maxLength={1000}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Example: In adults with heart failure, does SGLT2 inhibition reduce hospitalisation compared with placebo?"
            className={`${field} mt-1 min-h-24`}
          />
        </label>
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className="self-start rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
        >
          Start evidence session
        </button>
      </form>

      {session && (
        <div className="space-y-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(async () => setResults(await searchEvidencePapers(session.id)))}
            className="rounded-xl bg-[var(--sp-bg)] px-4 py-2 text-sm font-semibold text-[var(--sp-ink)]"
          >
            Search OpenAlex
          </button>
          {results.length > 0 && (
            <ul className="space-y-2">
              {results.map((work) => (
                <li key={work.openalex_id} className="rounded-xl bg-[var(--sp-bg)] px-3 py-3">
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={picked.includes(work.openalex_id)}
                      onChange={() => {
                        setPicked((current) =>
                          current.includes(work.openalex_id)
                            ? current.filter((id) => id !== work.openalex_id)
                            : [...current, work.openalex_id].slice(0, 5),
                        );
                      }}
                    />
                    <span>
                      <span className="block text-sm font-semibold text-[var(--sp-ink)]">{work.title}</span>
                      <span className="mt-1 block text-sm text-[var(--sp-ink-soft)]">
                        {work.openalex_id}
                        {work.year ? ` · ${work.year}` : ""}
                        {work.is_preprint ? " · Preprint" : ""}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            disabled={busy || picked.length === 0}
            onClick={() => void run(async () => setSession(await attachEvidencePapers(session.id, picked)))}
            className="rounded-xl bg-[var(--sp-action)] px-4 py-2 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
          >
            Use selected papers
          </button>
          {session.works.length > 0 && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  setSession(await askEvidenceSession(session.id, ask.trim(), session.works.map((work) => work.openalex_id)));
                  setAsk("");
                });
              }}
            >
              <label>
                <span className="text-sm font-semibold text-[var(--sp-ink)]">Question about the selected papers</span>
                <textarea
                  value={ask}
                  maxLength={1000}
                  onChange={(event) => setAsk(event.target.value)}
                  className={`${field} mt-1 min-h-20`}
                />
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <select value={pdfFor} onChange={(event) => setPdfFor(event.target.value)} className={field}>
                  <option value="">PDF belongs to…</option>
                  {session.works.map((work) => (
                    <option key={work.openalex_id} value={work.openalex_id}>
                      {work.openalex_id}
                    </option>
                  ))}
                </select>
                <input
                  type="file"
                  accept="application/pdf"
                  aria-label="Paper PDF"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file || !pdfFor) {
                      setError("Choose which verified paper the PDF belongs to.");
                      return;
                    }
                    void run(async () => setSession(await uploadEvidencePdf(session.id, pdfFor, file)));
                  }}
                />
              </div>
              <button
                type="submit"
                disabled={busy || !ask.trim()}
                className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
              >
                Check against the papers
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <select value={language} onChange={(event) => setLanguage(event.target.value as "en" | "hi")} className={field} aria-label="Voice language">
                  <option value="en">English</option>
                  <option value="hi">Hindi or Hinglish</option>
                </select>
                <button
                  type="button"
                  disabled={busy || listening}
                  onClick={() => {
                    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
                      setError("This browser cannot record audio.");
                      return;
                    }
                    void run(async () => {
                      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                      const recorder = new MediaRecorder(stream);
                      const chunks: Blob[] = [];
                      const clip = new Promise<Blob>((resolve) => {
                        recorder.ondataavailable = (event) => {
                          if (event.data.size > 0) chunks.push(event.data);
                        };
                        recorder.onstop = () => {
                          stream.getTracks().forEach((track) => track.stop());
                          resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
                        };
                      });
                      setListening(true);
                      recorder.start();
                      window.setTimeout(() => {
                        if (recorder.state !== "inactive") recorder.stop();
                      }, 8000);
                      const audio = await clip;
                      setListening(false);
                      const result = await askEvidenceByVoice(
                        session.id,
                        audio,
                        session.works.map((work) => work.openalex_id),
                        language,
                      );
                      setSession(result.session);
                      if (result.spoken_text && window.speechSynthesis) {
                        window.speechSynthesis.cancel();
                        window.speechSynthesis.speak(new SpeechSynthesisUtterance(result.spoken_text));
                      }
                    });
                  }}
                  className="rounded-xl bg-[var(--sp-bg)] px-4 py-2 text-sm font-semibold text-[var(--sp-ink)] disabled:opacity-60"
                >
                  {listening ? "Listening…" : "Ask by voice"}
                </button>
              </div>
            </form>
          )}
          {claims.length > 0 && (
            <ul className="space-y-2">
              {claims.map((claim, index) => (
                <ClaimBlock key={claim.id || `${claim.label}-${index}`} claim={claim} />
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </section>
  );
};

export default EvidenceCore;
