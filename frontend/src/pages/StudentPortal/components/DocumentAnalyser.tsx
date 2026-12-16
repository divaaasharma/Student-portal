import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  FileText,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  askAnalyserDocument,
  deleteAnalyserDocument,
  fetchAnalyserDocument,
  fetchAnalyserDocuments,
  fetchAnalyserFile,
  uploadAnalyserDocument,
  uploadAnalyserUrl,
} from "../../../api/student";
import type { StudentAnalyserDocument, StudentAnalyserMessage } from "../types";
import { formatBytes } from "../ui/format";

const ACCEPT = ".pdf,.txt,.png,.jpg,.jpeg,.webp,application/pdf,text/plain,image/png,image/jpeg,image/webp";

const OVERVIEW_QUESTION =
  "Provide a document overview in markdown with exactly these headings and nothing before them:\n## Summary\n## Key findings\n## Important concepts";

const SUGGESTIONS = ["Summarize the selected sources", "What are the key findings?", "Explain the important concepts"];

type SourceKind = "upload" | "web" | "drive" | "textbook" | "text";
type PreviewZoom = "fit" | 100 | 125 | 150;

type ChatTurn = StudentAnalyserMessage & { sourceName?: string };

type OverviewParts = {
  summary: string;
  findings: string;
  concepts: string;
  raw: string;
};

function errorText(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

function readableComparisons(body: string): string {
  return body.replace(/<=/g, "≤").replace(/>=/g, "≥");
}

function isOverviewQuestion(body: string): boolean {
  return body.trim().startsWith("Provide a document overview");
}

function section(markdown: string, title: string): string {
  const match = new RegExp(`##\\s*${title}\\s*([\\s\\S]*?)(?=\\n##\\s+|$)`, "i").exec(markdown);
  return match?.[1]?.trim() ?? "";
}

function parseOverview(markdown: string): OverviewParts {
  const summary = section(markdown, "Summary");
  const findings = section(markdown, "Key findings");
  const concepts = section(markdown, "Important concepts");
  if (!summary && !findings && !concepts) {
    return { summary: markdown.trim(), findings: "", concepts: "", raw: markdown };
  }
  return { summary, findings, concepts, raw: markdown };
}

function pdfSrc(url: string, page: number, zoom: PreviewZoom): string {
  const zoomParam = zoom === "fit" ? "page-width" : String(zoom);
  return `${url}#toolbar=0&navpanes=0&page=${page}&zoom=${zoomParam}`;
}

function AnswerBody({ body }: { body: string }) {
  return (
    <div className="min-w-0 break-words text-sm leading-6 text-[var(--sp-ink)] [&_ol]:mb-2 [&_p]:mb-2 [&_ul]:mb-2 [&>*:last-child]:mb-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }: { children?: React.ReactNode }) => <h3 className="mb-2 mt-1 text-base font-semibold">{children}</h3>,
          h2: ({ children }: { children?: React.ReactNode }) => <h3 className="mb-2 mt-3 text-base font-semibold">{children}</h3>,
          h3: ({ children }: { children?: React.ReactNode }) => <h4 className="mb-1.5 mt-3 text-sm font-semibold">{children}</h4>,
          p: ({ children }: { children?: React.ReactNode }) => <p className="mb-2">{children}</p>,
          ul: ({ children }: { children?: React.ReactNode }) => <ul className="mb-2 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }: { children?: React.ReactNode }) => <ol className="mb-2 list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }: { children?: React.ReactNode }) => <li className="min-w-0 break-words">{children}</li>,
          strong: ({ children }: { children?: React.ReactNode }) => <strong className="font-semibold">{children}</strong>,
          pre: ({ children }: { children?: React.ReactNode }) => (
            <pre className="mb-2 max-w-full overflow-x-auto rounded-lg bg-black/5 p-2 text-xs">{children}</pre>
          ),
          code: ({ children }: { children?: React.ReactNode }) => <code className="break-words">{children}</code>,
          a: ({ children }: { children?: React.ReactNode }) => <span className="break-words underline">{children}</span>,
        }}
      >
        {readableComparisons(body)}
      </ReactMarkdown>
    </div>
  );
}

const SOURCE_OPTIONS: { id: SourceKind; label: string; icon: React.ReactNode }[] = [
  { id: "upload", label: "Upload files", icon: <Upload size={16} /> },
  { id: "web", label: "Websites", icon: <Globe size={16} /> },
  { id: "drive", label: "Google Drive", icon: <HardDrive size={16} /> },
  { id: "textbook", label: "Textbooks", icon: <BookOpen size={16} /> },
  { id: "text", label: "Copied text", icon: <ClipboardPaste size={16} /> },
];

const DocumentAnalyser: React.FC = () => {
  const [documents, setDocuments] = useState<StudentAnalyserDocument[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [sourceKind, setSourceKind] = useState<SourceKind>("upload");
  const [dragOver, setDragOver] = useState(false);
  const [pastedTitle, setPastedTitle] = useState("");
  const [pastedBody, setPastedBody] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [lastWebsiteUrl, setLastWebsiteUrl] = useState("");
  const [copiedWebsiteLink, setCopiedWebsiteLink] = useState(false);
  const [overviewId, setOverviewId] = useState<string | null>(null);
  const [overview, setOverview] = useState<OverviewParts | null>(null);
  const [overviewBusy, setOverviewBusy] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [viewerPage, setViewerPage] = useState(1);
  const [viewerZoom, setViewerZoom] = useState<PreviewZoom>("fit");
  const fileRef = useRef<HTMLInputElement>(null);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const seeded = useRef(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const overviewDoc = documents.find((document) => document.id === overviewId) ?? null;
  const selectedDocs = useMemo(
    () => documents.filter((document) => selected.has(document.id)),
    [documents, selected],
  );
  const allSelected = documents.length > 0 && selectedDocs.length === documents.length;

  const loadList = () => {
    fetchAnalyserDocuments()
      .then((rows) => {
        setDocuments(rows);
        if (!seeded.current) {
          seeded.current = true;
          setSelected(new Set(rows.map((row) => row.id)));
        }
      })
      .catch(() => setError("Documents could not be loaded."));
  };

  useEffect(() => {
    loadList();
  }, []);

  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [turns, busy]);

  useEffect(() => {
    if (selectedDocs.length !== 1) return;
    const id = selectedDocs[0].id;
    let active = true;
    fetchAnalyserDocument(id)
      .then((detail) => {
        if (!active) return;
        const cleaned: ChatTurn[] = [];
        for (let index = 0; index < detail.messages.length; index += 1) {
          const message = detail.messages[index];
          if (message.role === "user" && isOverviewQuestion(message.body)) {
            index += 1;
            continue;
          }
          cleaned.push(message);
        }
        setTurns(cleaned);
      })
      .catch(() => {
        if (active) setError("Saved answers for this source could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, [selectedDocs]);

  useEffect(() => {
    if (!overviewId) {
      setOverview(null);
      setOverviewError(null);
      setPreviewUrl(null);
      setNote(null);
      setViewerPage(1);
      setViewerZoom("fit");
      return;
    }
    let active = true;
    let objectUrl = "";
    setOverview(null);
    setOverviewError(null);
    setOverviewBusy(true);
    setViewerPage(1);
    setViewerZoom("fit");

    fetchAnalyserFile(overviewId)
      .then(async (blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
        if (blob.type.startsWith("text/")) setNote(await blob.text());
        else setNote(null);
      })
      .catch(() => {
        if (active) setPreviewUrl(null);
      });

    const loadOverview = async () => {
      try {
        const detail = await fetchAnalyserDocument(overviewId);
        const prior = [...detail.messages].reverse().find((message, index, list) => {
          if (message.role !== "assistant") return false;
          const previous = list[index + 1];
          return previous?.role === "user" && isOverviewQuestion(previous.body);
        });
        const answer = prior?.body ?? (await askAnalyserDocument(overviewId, OVERVIEW_QUESTION)).find((row) => row.role === "assistant")?.body;
        if (!active) return;
        if (!answer) {
          setOverviewError("A summary could not be generated for this document.");
          return;
        }
        setOverview(parseOverview(answer));
      } catch (err) {
        if (active) setOverviewError(errorText(err, "A summary could not be generated for this document."));
      } finally {
        if (active) setOverviewBusy(false);
      }
    };
    void loadOverview();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [overviewId]);

  useEffect(() => {
    if (!addOpen && !overviewId) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (overviewId) setOverviewId(null);
      else setAddOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen, overviewId]);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(documents.map((document) => document.id)));
  };

  const rememberUpload = (created: StudentAnalyserDocument) => {
    seeded.current = true;
    setDocuments((current) => [created, ...current.filter((row) => row.id !== created.id)]);
    setSelected((current) => new Set(current).add(created.id));
  };

  const uploadFiles = async (files: File[]) => {
    const accepted = files.filter(Boolean);
    if (accepted.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of accepted) {
        setUploadingName(file.name);
        const created = await uploadAnalyserDocument(file);
        rememberUpload(created);
      }
      setAddOpen(false);
    } catch (err) {
      setError(errorText(err, "That file could not be uploaded."));
    } finally {
      setUploadingName(null);
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const uploadPasted = async () => {
    const body = pastedBody.trim();
    if (!body) return;
    const title = (pastedTitle.trim() || "Copied text").replace(/[^\w\s.-]/g, "").trim() || "Copied text";
    const file = new File([body], `${title}.txt`, { type: "text/plain" });
    setBusy(true);
    setError(null);
    setUploadingName(file.name);
    try {
      const created = await uploadAnalyserDocument(file);
      rememberUpload(created);
      setPastedTitle("");
      setPastedBody("");
      setAddOpen(false);
    } catch (err) {
      setError(errorText(err, "That text could not be saved."));
    } finally {
      setUploadingName(null);
      setBusy(false);
    }
  };

  const uploadWebsite = async () => {
    const trimmed = websiteUrl.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setUploadingName(trimmed);
    try {
      const created = await uploadAnalyserUrl(trimmed);
      rememberUpload(created);
      setLastWebsiteUrl(trimmed);
      setWebsiteUrl("");
      setAddOpen(false);
    } catch (err) {
      setError(errorText(err, "That website link could not be added."));
    } finally {
      setUploadingName(null);
      setBusy(false);
    }
  };

  const copyWebsiteLink = async () => {
    const target = websiteUrl.trim() || lastWebsiteUrl.trim();
    if (!target) {
      setError("Insert a website link first to copy it.");
      return;
    }
    try {
      await navigator.clipboard.writeText(target);
      setCopiedWebsiteLink(true);
      window.setTimeout(() => setCopiedWebsiteLink(false), 2000);
    } catch {
      window.prompt("Copy website link:", target);
    }
  };

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (selectedDocs.length === 0) {
      setError("Select at least one source.");
      return;
    }
    const emptyDocs = selectedDocs.filter((document) => !document.byte_size);
    if (emptyDocs.length > 0) {
      setError(
        `Re-upload ${emptyDocs.map((document) => document.filename).join(", ")} — these sources are empty (0 B) from before analyser uploads were enabled.`,
      );
      return;
    }
    setBusy(true);
    setError(null);
    const userTurn: ChatTurn = {
      id: `local-${Date.now()}`,
      role: "user",
      body: trimmed,
      created_at: new Date().toISOString(),
    };
    setTurns((current) => [...current, userTurn]);
    setQuestion("");
    try {
      const replies = await Promise.all(
        selectedDocs.map(async (document) => {
          const created = await askAnalyserDocument(document.id, trimmed);
          const answer = created.find((message) => message.role === "assistant");
          return { document, answer };
        }),
      );
      const assistantTurns: ChatTurn[] = replies
        .filter((row) => row.answer)
        .map((row) => ({
          ...row.answer!,
          sourceName: selectedDocs.length > 1 ? row.document.filename : undefined,
        }));
      if (assistantTurns.length === 0) {
        setError("The document assistant returned an empty answer.");
      }
      setTurns((current) => [...current, ...assistantTurns]);
    } catch (err) {
      setError(errorText(err, "The question could not be answered."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await deleteAnalyserDocument(id);
      setDocuments((current) => current.filter((row) => row.id !== id));
      setSelected((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      if (overviewId === id) setOverviewId(null);
    } catch (err) {
      setError(errorText(err, "The document could not be deleted."));
    } finally {
      setBusy(false);
    }
  };

  const askFromOverview = () => {
    if (!overviewDoc) return;
    setSelected(new Set([overviewDoc.id]));
    setOverviewId(null);
    window.setTimeout(() => askRef.current?.focus(), 0);
  };

  return (
    <section className="flex h-[calc(100vh-6.25rem)] min-h-[32rem] overflow-hidden rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-surface)] shadow-sm">
      <aside className="flex w-[18.75rem] shrink-0 flex-col border-r border-[var(--sp-line)] bg-[var(--sp-surface)] max-md:w-[42%] max-md:min-w-[12.5rem]">
        <div className="px-4 pb-2 pt-4">
          <h2 className="text-[15px] font-semibold text-[var(--sp-ink)]">Sources</h2>
        </div>
        <div className="px-3 pb-3">
          <button
            type="button"
            className="flex w-full items-center justify-center gap-2 rounded-full border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-sm font-semibold text-[var(--sp-ink)] shadow-sm hover:bg-[var(--sp-bg)]"
            onClick={() => {
              setSourceKind("upload");
              setAddOpen(true);
            }}
          >
            <Plus size={16} />
            Add sources
          </button>
        </div>
        {documents.length > 0 && (
          <label className="mx-3 mb-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-[var(--sp-ink-soft)]">
            <input type="checkbox" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-[var(--sp-action)]" />
            Select all sources
          </label>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {documents.length === 0 && !uploadingName && (
            <p className="px-3 py-6 text-center text-sm leading-6 text-[var(--sp-ink-soft)]">
              Saved sources show up here. Add a PDF, image, or note to start.
            </p>
          )}
          {uploadingName && (
            <div className="mb-1 flex items-center gap-2 rounded-xl px-2 py-2.5">
              <Loader2 size={16} className="shrink-0 animate-spin text-[var(--sp-action)]" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-[var(--sp-ink)]">{uploadingName}</span>
                <span className="text-xs text-[var(--sp-ink-soft)]">Uploading…</span>
              </span>
            </div>
          )}
          {documents.map((document) => {
            const checked = selected.has(document.id);
            return (
              <div
                key={document.id}
                className={`group mb-0.5 flex items-center gap-2 rounded-xl px-2 py-2 ${
                  overviewId === document.id ? "bg-[var(--sp-action-soft)]" : "hover:bg-[var(--sp-bg)]"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={`Use ${document.filename} when asking`}
                  onChange={() => toggle(document.id)}
                  className="h-4 w-4 shrink-0 accent-[var(--sp-action)]"
                />
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => setOverviewId(document.id)}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--sp-action-soft)] text-[var(--sp-action)]">
                    <FileText size={16} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-[var(--sp-ink)]">{document.filename}</span>
                    <span className="flex items-center gap-1 text-xs text-[var(--sp-ink-soft)]">
                      {document.byte_size ? (
                        <Check size={12} className="text-emerald-600" />
                      ) : null}
                      {document.byte_size ? "Ready" : "Re-upload needed"}
                      {document.page_count ? ` · ${document.page_count} pages` : ""}
                      {` · ${formatBytes(document.byte_size)}`}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${document.filename}`}
                  disabled={busy}
                  className="rounded-lg p-1.5 text-[var(--sp-ink-soft)] opacity-0 hover:bg-white hover:text-[var(--sp-ink)] group-hover:opacity-100"
                  onClick={() => void remove(document.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
          {error && documents.length === 0 && <p className="px-3 text-sm text-[var(--sp-ink-soft)]">{error}</p>}
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col bg-[var(--sp-bg)]">
        <div ref={threadRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-10">
          {turns.length === 0 && (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
              <p className="text-2xl font-semibold tracking-tight text-[var(--sp-ink)]">Ask about your sources</p>
              <p className="mt-2 max-w-md text-sm leading-6 text-[var(--sp-ink-soft)]">
                Answers use only the sources you check on the left. Open a filename to preview it and read the generated overview.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={busy || selectedDocs.length === 0}
                    className="rounded-full border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2 text-sm font-medium text-[var(--sp-ink)] shadow-sm hover:bg-white disabled:opacity-50"
                    onClick={() => void ask(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.length > 0 && (
            <div className="mx-auto flex max-w-3xl flex-col gap-4">
              {turns.map((turn) => (
                <article
                  key={turn.id}
                  className={`min-w-0 rounded-2xl px-4 py-3 ${
                    turn.role === "user"
                      ? "ml-auto max-w-[85%] bg-[var(--sp-surface)] text-[var(--sp-ink)] shadow-sm ring-1 ring-[var(--sp-line)]"
                      : "bg-transparent"
                  }`}
                >
                  <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-[var(--sp-ink-soft)]">
                    {turn.role === "user" ? "You" : turn.sourceName ? turn.sourceName : "Answer"}
                  </p>
                  {turn.role === "assistant" ? (
                    <AnswerBody body={turn.body} />
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-sm leading-6">{turn.body}</p>
                  )}
                </article>
              ))}
              {busy && <p className="text-sm text-[var(--sp-ink-soft)]">Reading the selected sources…</p>}
            </div>
          )}
        </div>
        <form
          className="px-4 pb-5 sm:px-10"
          onSubmit={(event) => {
            event.preventDefault();
            void ask(question);
          }}
        >
          {error && documents.length > 0 && (
            <p className="mx-auto mb-2 max-w-3xl text-sm text-[var(--sp-ink-soft)]">{error}</p>
          )}
          <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-3xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-4 py-2 shadow-sm">
            <textarea
              ref={askRef}
              value={question}
              rows={1}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void ask(question);
                }
              }}
              placeholder={
                selectedDocs.length === 0 ? "Select sources to ask a question" : "Ask about the selected sources"
              }
              className="max-h-36 min-h-10 w-full resize-none bg-transparent py-2 text-sm text-[var(--sp-ink)] outline-none"
            />
            <button
              type="submit"
              aria-label="Ask"
              disabled={busy || !question.trim() || selectedDocs.length === 0}
              className="mb-1 shrink-0 rounded-full bg-[var(--sp-action)] p-2.5 text-[var(--sp-action-ink)] disabled:opacity-40"
            >
              <Send size={16} />
            </button>
          </div>
          <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-[var(--sp-ink-soft)]">
            {selectedDocs.length === 0
              ? "No sources selected"
              : `${selectedDocs.length} source${selectedDocs.length === 1 ? "" : "s"} selected`}
          </p>
        </form>
      </main>

      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" role="presentation" onClick={() => setAddOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-sources-title"
            className="flex max-h-[min(40rem,calc(100vh-2rem))] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-[var(--sp-surface)] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 pb-2 pt-5">
              <h2 id="add-sources-title" className="text-lg font-semibold text-[var(--sp-ink)]">
                Add sources
              </h2>
              <button type="button" aria-label="Close" className="rounded-full p-2 text-[var(--sp-ink-soft)] hover:bg-[var(--sp-bg)]" onClick={() => setAddOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="flex gap-2 overflow-x-auto px-6 pb-4">
              {SOURCE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-2 text-sm font-semibold ${
                    sourceKind === option.id
                      ? "border-[var(--sp-action)] bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]"
                      : "border-[var(--sp-line)] text-[var(--sp-ink)] hover:bg-[var(--sp-bg)]"
                  }`}
                  onClick={() => setSourceKind(option.id)}
                >
                  {option.icon}
                  {option.label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
              {sourceKind === "upload" && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(false);
                    void uploadFiles(Array.from(event.dataTransfer.files ?? []));
                  }}
                  className={`flex min-h-56 w-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center ${
                    dragOver ? "border-[var(--sp-action)] bg-[var(--sp-action-soft)]" : "border-[var(--sp-line)] bg-[var(--sp-bg)]"
                  }`}
                >
                  {busy ? (
                    <Loader2 size={28} className="animate-spin text-[var(--sp-action)]" />
                  ) : (
                    <Upload size={28} className="text-[var(--sp-action)]" />
                  )}
                  <span className="mt-3 text-base font-semibold text-[var(--sp-ink)]">
                    {busy ? "Uploading…" : "Drag and drop files, or click to upload"}
                  </span>
                  <span className="mt-1 max-w-sm text-sm leading-6 text-[var(--sp-ink-soft)]">
                    PDF, TXT, PNG, JPEG, or WebP. Up to 10 MB each. Files are stored with your student account.
                  </span>
                </button>
              )}
              {sourceKind === "text" && (
                <div className="space-y-3">
                  <div>
                    <h3 className="text-base font-semibold text-[var(--sp-ink)]">Paste copied text</h3>
                    <p className="mt-1 text-sm text-[var(--sp-ink-soft)]">
                      Paste your copied text below to upload as a source.
                    </p>
                  </div>
                  <input
                    value={pastedTitle}
                    onChange={(event) => setPastedTitle(event.target.value)}
                    placeholder="Title (optional)"
                    className="w-full rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2 text-sm text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
                  />
                  <textarea
                    value={pastedBody}
                    onChange={(event) => setPastedBody(event.target.value)}
                    placeholder="Paste text here"
                    rows={10}
                    className="w-full rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-4 py-3 text-sm leading-6 text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy || !pastedBody.trim()}
                      className="rounded-full bg-[var(--sp-action)] px-5 py-2 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-40"
                      onClick={() => void uploadPasted()}
                    >
                      {busy ? "Inserting…" : "Insert"}
                    </button>
                  </div>
                </div>
              )}
              {sourceKind === "web" && (
                <div className="rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-bg)] p-6">
                  <h3 className="text-base font-semibold text-[var(--sp-ink)]">Websites</h3>
                  <p className="mt-1 text-sm leading-6 text-[var(--sp-ink-soft)]">
                    Insert a public website URL to add its text as a source, or copy the added link.
                  </p>
                  <div className="mt-4">
                    <input
                      type="url"
                      value={websiteUrl}
                      onChange={(event) => setWebsiteUrl(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void uploadWebsite();
                        }
                      }}
                      placeholder="https://example.com/medical-article"
                      aria-label="Website URL"
                      className="w-full rounded-xl border border-[var(--sp-line)] bg-white px-3.5 py-2.5 text-sm text-[var(--sp-ink)] outline-none focus:border-[var(--sp-action)]"
                    />
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || !websiteUrl.trim()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[var(--sp-action)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                      onClick={() => void uploadWebsite()}
                    >
                      <Link2 size={15} />
                      <span>{busy ? "Adding…" : "Add link"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!websiteUrl.trim() && !lastWebsiteUrl.trim()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sp-line)] bg-white px-4 py-2 text-sm font-semibold text-[var(--sp-ink)] disabled:opacity-40"
                      onClick={() => void copyWebsiteLink()}
                    >
                      {copiedWebsiteLink ? <Check size={15} /> : <Copy size={15} />}
                      <span>{copiedWebsiteLink ? "Link copied" : "Copied link"}</span>
                    </button>
                  </div>
                </div>
              )}
              {sourceKind === "drive" && (
                <UnavailableSource
                  title="Google Drive"
                  body="Google Drive is not connected to the student document analyser. Download the file, then upload it here."
                  onUpload={() => setSourceKind("upload")}
                  onText={() => setSourceKind("text")}
                />
              )}
              {sourceKind === "textbook" && (
                <UnavailableSource
                  title="Textbooks"
                  body="There is no textbook library on this analyser. Upload a chapter PDF or paste an excerpt."
                  onUpload={() => setSourceKind("upload")}
                  onText={() => setSourceKind("text")}
                />
              )}
              {error && addOpen && <p className="mt-3 text-sm text-[var(--sp-ink-soft)]">{error}</p>}
            </div>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={ACCEPT}
              className="hidden"
              onChange={(event) => void uploadFiles(Array.from(event.target.files ?? []))}
            />
          </div>
        </div>
      )}

      {overviewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-6" role="presentation" onClick={() => setOverviewId(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Overview of ${overviewDoc.filename}`}
            className="flex h-[min(44rem,calc(100vh-2rem))] w-full max-w-6xl overflow-hidden rounded-3xl bg-[var(--sp-surface)] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex min-w-0 flex-1 flex-col border-r border-[var(--sp-line)] bg-[var(--sp-bg)]">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--sp-line)] bg-[var(--sp-surface)] px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[var(--sp-ink)]">{overviewDoc.filename}</p>
                  <p className="text-xs text-[var(--sp-ink-soft)]">
                    {overviewDoc.kind === "pdf" && overviewDoc.page_count
                      ? `Page ${viewerPage} of ${overviewDoc.page_count}`
                      : overviewDoc.kind}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {overviewDoc.kind === "pdf" && (overviewDoc.page_count ?? 0) > 1 && (
                    <>
                      <button type="button" aria-label="Previous page" className="rounded-lg p-2 disabled:opacity-40" disabled={viewerPage <= 1} onClick={() => setViewerPage((page) => Math.max(1, page - 1))}>
                        <ChevronLeft size={16} />
                      </button>
                      <button
                        type="button"
                        aria-label="Next page"
                        className="rounded-lg p-2 disabled:opacity-40"
                        disabled={viewerPage >= (overviewDoc.page_count || 1)}
                        onClick={() => setViewerPage((page) => Math.min(overviewDoc.page_count || page, page + 1))}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </>
                  )}
                  <button type="button" aria-label="Zoom out" className="rounded-lg p-2" onClick={() => setViewerZoom((current) => (current === "fit" || current === 100 ? "fit" : current === 125 ? 100 : 125))}>
                    <ZoomOut size={16} />
                  </button>
                  <button type="button" className="rounded-lg px-2 py-1 text-xs font-semibold" onClick={() => setViewerZoom("fit")}>
                    Fit
                  </button>
                  <button type="button" aria-label="Zoom in" className="rounded-lg p-2" onClick={() => setViewerZoom((current) => (current === "fit" || current === 100 ? 125 : current === 125 ? 150 : 150))}>
                    <ZoomIn size={16} />
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 p-3">
                <Preview document={overviewDoc} previewUrl={previewUrl} note={note} page={viewerPage} zoom={viewerZoom} />
              </div>
            </div>
            <aside className="flex w-[min(24rem,40%)] min-w-[16rem] flex-col bg-[var(--sp-surface)]">
              <div className="flex items-start justify-between gap-2 px-5 pb-2 pt-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Document overview</p>
                  <h3 className="mt-1 text-base font-semibold text-[var(--sp-ink)]">Guide</h3>
                </div>
                <button type="button" aria-label="Close overview" className="rounded-full p-2 text-[var(--sp-ink-soft)] hover:bg-[var(--sp-bg)]" onClick={() => setOverviewId(null)}>
                  <X size={18} />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-4">
                {overviewBusy && (
                  <p className="flex items-center gap-2 text-sm text-[var(--sp-ink-soft)]">
                    <Loader2 size={16} className="animate-spin" />
                    Generating the overview from this document…
                  </p>
                )}
                {overviewError && <p className="text-sm text-[var(--sp-ink-soft)]">{overviewError}</p>}
                {overview && (
                  <>
                    <OverviewBlock title="Summary" body={overview.summary} />
                    <OverviewBlock title="Key findings" body={overview.findings} />
                    <OverviewBlock title="Important concepts" body={overview.concepts} />
                  </>
                )}
              </div>
              <div className="border-t border-[var(--sp-line)] p-4">
                <button
                  type="button"
                  className="w-full rounded-full bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)]"
                  onClick={askFromOverview}
                >
                  Ask AI
                </button>
              </div>
            </aside>
          </div>
        </div>
      )}
    </section>
  );
};

function UnavailableSource({
  title,
  body,
  onUpload,
  onText,
}: {
  title: string;
  body: string;
  onUpload: () => void;
  onText: () => void;
}) {
  return (
    <div className="rounded-2xl border border-[var(--sp-line)] bg-[var(--sp-bg)] p-6">
      <h3 className="text-base font-semibold text-[var(--sp-ink)]">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-[var(--sp-ink-soft)]">{body}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="rounded-full bg-[var(--sp-action)] px-4 py-2 text-sm font-semibold text-white" onClick={onUpload}>
          Upload files
        </button>
        <button type="button" className="rounded-full border border-[var(--sp-line)] bg-white px-4 py-2 text-sm font-semibold text-[var(--sp-ink)]" onClick={onText}>
          Copied text
        </button>
      </div>
    </div>
  );
}

function OverviewBlock({ title, body }: { title: string; body: string }) {
  if (!body) return null;
  return (
    <section>
      <h4 className="text-sm font-semibold text-[var(--sp-ink)]">{title}</h4>
      <div className="mt-1">
        <AnswerBody body={body} />
      </div>
    </section>
  );
}

function Preview({
  document,
  previewUrl,
  note,
  page,
  zoom,
}: {
  document: StudentAnalyserDocument;
  previewUrl: string | null;
  note: string | null;
  page: number;
  zoom: PreviewZoom;
}) {
  if (previewUrl && document.kind === "pdf") {
    return <iframe title={document.filename} src={pdfSrc(previewUrl, page, zoom)} className="h-full w-full rounded-xl border border-[var(--sp-line)] bg-white" />;
  }
  if (previewUrl && document.kind === "image") {
    const width = zoom === "fit" ? "100%" : `${zoom}%`;
    return (
      <div className="h-full overflow-auto rounded-xl border border-[var(--sp-line)] bg-white p-3">
        <img src={previewUrl} alt={document.filename} className="mx-auto h-auto object-contain" style={{ width, maxWidth: zoom === "fit" ? "100%" : "none" }} />
      </div>
    );
  }
  if (note && document.kind === "note") {
    return <pre className="h-full overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--sp-line)] bg-white p-4 text-sm leading-7 text-[var(--sp-ink)]">{note}</pre>;
  }
  return <p className="p-4 text-sm text-[var(--sp-ink-soft)]">Preview is not available for this file yet.</p>;
}

export default DocumentAnalyser;
