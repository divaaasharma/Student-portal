import React, { useEffect, useMemo, useState } from "react";
import { Download, FileText, Search } from "lucide-react";
import { fetchAllStudentDocuments, fetchStudentLibraryFile } from "../../../api/student";
import type { StudentLibraryDocument } from "../types";
import { formatBytes } from "../ui/format";
import { card } from "../ui/tokens";

const StudentDocuments: React.FC = () => {
  const [documents, setDocuments] = useState<StudentLibraryDocument[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    fetchAllStudentDocuments().then(setDocuments).catch(() => setError("Your documents could not be loaded.")).finally(() => setLoading(false));
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? documents.filter((item) => `${item.filename} ${item.source} ${item.context}`.toLowerCase().includes(needle)) : documents;
  }, [documents, query]);

  const openFile = async (item: StudentLibraryDocument) => {
    setOpening(item.library_id);
    setError(null);
    try {
      const blob = await fetchStudentLibraryFile(item.library_id);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setError("That file is listed, but its original bytes are no longer available.");
    } finally {
      setOpening(null);
    }
  };

  return (
    <div className="space-y-4">
      <section className={`${card} p-5 sm:p-6`}>
        <h2 className="text-xl font-semibold text-[var(--sp-ink)]">All documents</h2>
        <p className="mt-1 text-sm text-[var(--sp-ink-soft)]">Uploads from the analyser, chats, AI assistant, clinical cases, and generated files appear here.</p>
        <label className="mt-4 flex max-w-xl items-center gap-2 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2">
          <Search size={17} className="text-[var(--sp-ink-soft)]" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search documents or sources" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </label>
      </section>
      <section className={`${card} overflow-hidden`}>
        {loading && <p className="p-5 text-sm text-[var(--sp-ink-soft)]">Loading documents…</p>}
        {!loading && visible.length === 0 && <p className="p-5 text-sm text-[var(--sp-ink-soft)]">No matching documents.</p>}
        <ul className="divide-y divide-[var(--sp-line)]">
          {visible.map((item) => (
            <li key={item.library_id} className="flex items-center gap-3 p-4">
              <span className="rounded-xl bg-[var(--sp-action-soft)] p-2 text-[var(--sp-action)]"><FileText size={19} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[var(--sp-ink)]">{item.filename}</span>
                <span className="block truncate text-xs text-[var(--sp-ink-soft)]">{item.source}{item.context ? ` · ${item.context}` : ""} · {item.created_at ? new Date(item.created_at).toLocaleString() : "Date unavailable"}</span>
              </span>
              <span className="hidden shrink-0 text-xs text-[var(--sp-ink-soft)] sm:block">{formatBytes(item.byte_size)}</span>
              {item.downloadable && <button type="button" disabled={opening === item.library_id} onClick={() => void openFile(item)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-[var(--sp-action)] hover:bg-[var(--sp-action-soft)] disabled:opacity-50"><Download size={14} /> Open</button>}
            </li>
          ))}
        </ul>
      </section>
      {error && <p className="text-sm font-medium text-red-600" role="status">{error}</p>}
    </div>
  );
};

export default StudentDocuments;
