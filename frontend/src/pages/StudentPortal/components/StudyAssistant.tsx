import React, { useEffect, useState } from "react";
import { GraduationCap } from "lucide-react";
import { fetchAnalyserDocuments, createStudyDeck, deleteStudyDeck, fetchStudyDeck, fetchStudyDecks, submitStudyAttempt } from "../../../api/student";
import {
  STUDY_EXAMS,
  type FlashCard,
  type QuizCard,
  type StudentAnalyserDocument,
  type StudyDeck,
  type StudyDeckSummary,
  type StudyExam,
  type StudyKind,
} from "../types";
import { relativeTime } from "../ui/format";
import { card } from "../ui/tokens";

const field =
  "w-full min-w-0 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-base text-[var(--sp-ink)] outline-none";

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

function isQuiz(deck: StudyDeck): deck is StudyDeck & { cards: QuizCard[] } {
  return deck.kind === "quiz";
}

const StudyAssistant: React.FC = () => {
  const [kind, setKind] = useState<StudyKind>("flashcards");
  const [exam, setExam] = useState<StudyExam>("MBBS");
  const [topic, setTopic] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [documents, setDocuments] = useState<StudentAnalyserDocument[]>([]);
  const [decks, setDecks] = useState<StudyDeckSummary[]>([]);
  const [active, setActive] = useState<StudyDeck | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [marks, setMarks] = useState<Array<{ index: number; known: boolean }>>([]);
  const [answers, setAnswers] = useState<number[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => setDecks(await fetchStudyDecks());

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchStudyDecks(), fetchAnalyserDocuments()])
      .then(([deckRows, docs]) => {
        if (cancelled) return;
        setDecks(deckRows);
        setDocuments(docs);
      })
      .catch(() => {
        if (!cancelled) setError("Study decks could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openDeck = (deck: StudyDeck) => {
    setActive(deck);
    setCardIndex(0);
    setRevealed(false);
    setMarks([]);
    setAnswers(deck.kind === "quiz" ? deck.cards.map(() => -1) : []);
    setNotice(null);
  };

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = documentId
        ? { kind, document_id: documentId, ...(kind === "quiz" ? { exam } : {}) }
        : { kind, topic: topic.trim(), ...(kind === "quiz" ? { exam } : {}) };
      const result = await createStudyDeck(payload);
      setNotice(result.notice);
      if (result.deck) {
        openDeck(result.deck);
        await load();
      }
    } catch (err) {
      setError(errorText(err, "The study deck could not be created."));
    } finally {
      setBusy(false);
    }
  };

  const resume = async (deckId: string) => {
    setBusy(true);
    setError(null);
    try {
      openDeck(await fetchStudyDeck(deckId));
    } catch (err) {
      setError(errorText(err, "That deck could not be opened."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (deckId: string) => {
    setBusy(true);
    setError(null);
    try {
      await deleteStudyDeck(deckId);
      if (active?.id === deckId) setActive(null);
      await load();
    } catch (err) {
      setError(errorText(err, "That deck could not be deleted."));
    } finally {
      setBusy(false);
    }
  };

  const finishCards = async (known: boolean) => {
    if (!active || active.kind !== "flashcards") return;
    const next = [...marks, { index: cardIndex, known }];
    if (cardIndex + 1 < active.cards.length) {
      setMarks(next);
      setCardIndex(cardIndex + 1);
      setRevealed(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      openDeck(await submitStudyAttempt(active.id, { marks: next }));
      await load();
    } catch (err) {
      setError(errorText(err, "The card review could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const submitQuiz = async () => {
    if (!active || !isQuiz(active) || answers.some((answer) => answer < 0)) return;
    setBusy(true);
    setError(null);
    try {
      openDeck(await submitStudyAttempt(active.id, { answers }));
      await load();
    } catch (err) {
      setError(errorText(err, "The quiz could not be scored."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className={`${card} p-5 sm:p-6`}>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Personal Study Assistant</p>
        <h2 className="mt-2 text-2xl font-semibold text-[var(--sp-ink)]">Flashcards and vignette quizzes</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--sp-ink-soft)]">
          Use a medical topic or one of your uploaded documents. This is study support, not a course substitute.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {(["flashcards", "quiz"] as StudyKind[]).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setKind(item)}
              className={[
                "rounded-xl px-3 py-2 text-sm font-semibold capitalize",
                kind === item ? "bg-[var(--sp-action)] text-[var(--sp-action-ink)]" : "bg-[var(--sp-bg)] text-[var(--sp-ink)]",
              ].join(" ")}
            >
              {item}
            </button>
          ))}
        </div>
        {kind === "quiz" && (
          <label className="mt-3 block text-sm font-semibold text-[var(--sp-ink)]">
            Exam style
            <select value={exam} onChange={(event) => setExam(event.target.value as StudyExam)} className={`${field} mt-1`}>
              {STUDY_EXAMS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="mt-3 block text-sm font-semibold text-[var(--sp-ink)]">
          Topic
          <input
            value={topic}
            maxLength={1000}
            disabled={Boolean(documentId)}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="Pathophysiology of heart failure"
            className={`${field} mt-1 disabled:opacity-60`}
          />
        </label>
        <label className="mt-3 block text-sm font-semibold text-[var(--sp-ink)]">
          Or one of your documents
          <select
            value={documentId}
            onChange={(event) => setDocumentId(event.target.value)}
            className={`${field} mt-1`}
          >
            <option value="">No document</option>
            {documents.map((document) => (
              <option key={document.id} value={document.id}>
                {document.filename}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={busy || (!topic.trim() && !documentId)}
          onClick={() => void generate()}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
        >
          <GraduationCap size={18} />
          {busy ? "Working…" : kind === "quiz" ? "Create quiz" : "Create deck"}
        </button>
        {notice && <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">{notice}</p>}
        {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      </section>

      {active && (
        <section className={`${card} space-y-4 p-5 sm:p-6`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words text-xl font-semibold text-[var(--sp-ink)]">{active.title}</h2>
              {active.latest_score && (
                <p className="mt-1 text-sm font-semibold text-[var(--sp-action)]">
                  Latest score {active.latest_score.correct}/{active.latest_score.total}
                </p>
              )}
            </div>
            <button type="button" onClick={() => void remove(active.id)} className="text-sm font-semibold text-red-600">
              Delete
            </button>
          </div>

          {active.kind === "flashcards" && active.latest_score === null && (
            <FlashReview
              card={active.cards[cardIndex] as FlashCard}
              index={cardIndex}
              total={active.cards.length}
              revealed={revealed}
              busy={busy}
              onReveal={() => setRevealed(true)}
              onKnown={(known) => void finishCards(known)}
            />
          )}

          {isQuiz(active) && active.latest_score === null && (
            <div className="space-y-4">
              {active.cards.map((card, index) => (
                <fieldset key={card.stem} className="min-w-0">
                  <legend className="break-words text-base font-semibold text-[var(--sp-ink)]">
                    {index + 1}. {card.stem}
                  </legend>
                  <div className="mt-2 space-y-2">
                    {card.options.map((option, optionIndex) => (
                      <label key={option} className="flex min-w-0 items-start gap-2 text-base text-[var(--sp-ink)]">
                        <input
                          type="radio"
                          name={`question-${index}`}
                          checked={answers[index] === optionIndex}
                          onChange={() => {
                            const next = [...answers];
                            next[index] = optionIndex;
                            setAnswers(next);
                          }}
                          className="mt-1"
                        />
                        <span className="min-w-0 break-words">{option}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
              <button
                type="button"
                disabled={busy || answers.some((answer) => answer < 0)}
                onClick={() => void submitQuiz()}
                className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-60"
              >
                Score quiz
              </button>
            </div>
          )}

          {active.missed.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-[var(--sp-ink)]">Review what you missed</h3>
              <ul className="space-y-2">
                {active.missed.map((item) => (
                  <li key={String(item.index)} className="rounded-xl bg-[var(--sp-bg)] px-3 py-3">
                    <p className="break-words text-base font-semibold text-[var(--sp-ink)]">
                      {String(item.stem || item.front || "")}
                    </p>
                    <p className="mt-1 break-words text-base leading-6 text-[var(--sp-ink-soft)]">
                      {String(item.rationale || item.explanation || item.back || "")}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-sm leading-6 text-[var(--sp-ink-soft)]">{active.disclaimer}</p>
        </section>
      )}

      <section className={`${card} p-5 sm:p-6`}>
        <h2 className="text-sm font-semibold text-[var(--sp-ink)]">Saved decks</h2>
        {decks.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">No study decks yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--sp-line)]">
            {decks.map((deck) => (
              <li key={deck.id} className="flex items-start justify-between gap-3 py-3">
                <button type="button" onClick={() => void resume(deck.id)} className="min-w-0 text-left">
                  <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">{deck.title}</span>
                  <span className="mt-1 block text-sm text-[var(--sp-ink-soft)]">
                    {deck.kind}
                    {deck.latest_score ? ` · ${deck.latest_score.correct}/${deck.latest_score.total}` : ""} ·{" "}
                    {relativeTime(deck.updated_at)}
                  </span>
                </button>
                <button type="button" onClick={() => void remove(deck.id)} className="shrink-0 text-sm font-semibold text-red-600">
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

const FlashReview: React.FC<{
  card: FlashCard;
  index: number;
  total: number;
  revealed: boolean;
  busy: boolean;
  onReveal: () => void;
  onKnown: (known: boolean) => void;
}> = ({ card, index, total, revealed, busy, onReveal, onKnown }) => (
  <div className="rounded-xl bg-[var(--sp-bg)] p-4">
    <p className="text-xs font-semibold uppercase text-[var(--sp-ink-soft)]">
      Card {index + 1} of {total}
    </p>
    <p className="mt-2 break-words text-base font-semibold leading-6 text-[var(--sp-ink)]">{card.front}</p>
    {revealed && (
      <>
        <p className="mt-3 break-words text-base leading-6 text-[var(--sp-ink)]">{card.back}</p>
        <p className="mt-2 break-words text-sm leading-6 text-[var(--sp-ink-soft)]">{card.explanation}</p>
      </>
    )}
    <div className="mt-4 flex flex-col gap-2 sm:flex-row">
      {!revealed ? (
        <button type="button" onClick={onReveal} className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)]">
          Show answer
        </button>
      ) : (
        <>
          <button type="button" disabled={busy} onClick={() => onKnown(false)} className="rounded-xl bg-[var(--sp-bg)] px-4 py-2.5 text-base font-semibold text-[var(--sp-ink)] ring-1 ring-[var(--sp-line)]">
            Still learning
          </button>
          <button type="button" disabled={busy} onClick={() => onKnown(true)} className="rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-base font-semibold text-[var(--sp-action-ink)]">
            Knew it
          </button>
        </>
      )}
    </div>
  </div>
);

export default StudyAssistant;
