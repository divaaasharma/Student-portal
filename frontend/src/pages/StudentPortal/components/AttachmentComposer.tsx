import React, { useRef } from "react";
import { Paperclip, X } from "lucide-react";
import { formatBytes } from "../ui/format";

interface AttachmentComposerProps {
  body: string;
  onBody: (value: string) => void;
  file: File | null;
  onFile: (file: File | null) => void;
  placeholder: string;
  sending: boolean;
  onSubmit: () => void;
  allowVideo?: boolean;
}

const AttachmentComposer: React.FC<AttachmentComposerProps> = ({
  body,
  onBody,
  file,
  onFile,
  placeholder,
  sending,
  onSubmit,
}) => {
  const noteRef = useRef<HTMLInputElement>(null);

  const pick = (next: File | null) => {
    onFile(next);
    if (noteRef.current) noteRef.current.value = "";
  };

  return (
    <form
      className="border-t border-[var(--sp-line)] p-3 sm:p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {file && (
        <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-full bg-[var(--sp-action-soft)] px-3 py-1.5 text-sm text-[var(--sp-action-soft-ink)]">
          <span className="truncate font-semibold">{file.name}</span>
          <span className="shrink-0 text-xs">{formatBytes(file.size)}</span>
          <button
            type="button"
            aria-label="Remove attachment"
            className="rounded-full p-0.5 hover:bg-white/60"
            onClick={() => pick(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <button
          type="button"
          aria-label="Attach a PDF or note"
          className="mb-0.5 rounded-xl p-2 text-[var(--sp-action)] hover:bg-[var(--sp-action-soft)]"
          onClick={() => noteRef.current?.click()}
        >
          <Paperclip size={18} />
        </button>
        <textarea
          value={body}
          onChange={(event) => onBody(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              if (!sending && (body.trim() || file)) {
                onSubmit();
              }
            }
          }}
          rows={2}
          placeholder={placeholder}
          className="min-w-0 flex-1 resize-none rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2 text-base text-[var(--sp-ink)] outline-none"
        />
        <button
          type="submit"
          disabled={sending || (!body.trim() && !file)}
          className="mb-0.5 rounded-xl bg-[var(--sp-action)] px-4 py-2 text-base font-semibold text-[var(--sp-action-ink)] disabled:opacity-50"
        >
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
      <input
        ref={noteRef}
        type="file"
        accept=".pdf,.txt,application/pdf,text/plain"
        className="hidden"
        onChange={(event) => pick(event.target.files?.[0] ?? null)}
      />
      <p className="mt-2 text-xs text-[var(--sp-ink-soft)]">
        PDF or plain-text notes up to 10 MB. One file per message.
      </p>
    </form>
  );
};

export default AttachmentComposer;
