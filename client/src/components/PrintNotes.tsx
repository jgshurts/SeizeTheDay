import { useEffect } from "react";
import { createPortal } from "react-dom";
import { NoteMarkdown } from "./NoteMarkdown";
import { formatDisplay } from "../lib/date";
import type { Note } from "../types";

// Renders the notes (Markdown applied) into a print-only layer on <body>,
// opens the browser's print dialog, and calls onDone when it closes. The
// layer is hidden on screen and takes over the page when printing (see the
// .print-notes-root rules in index.css), so the app itself never prints.
// "Save as PDF" in the print dialog gives a PDF copy.
export function PrintNotes({
  notes,
  pageBreaks,
  onDone,
}: {
  notes: Note[];
  pageBreaks: boolean;
  onDone: () => void;
}) {
  useEffect(() => {
    window.addEventListener("afterprint", onDone);
    // Let the Markdown render before the print dialog snapshots the page.
    const timer = setTimeout(() => window.print(), 100);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", onDone);
    };
  }, [onDone]);

  return createPortal(
    <div className="print-notes-root">
      {notes.map((note, i) => (
        <article key={note.id} className={pageBreaks && i < notes.length - 1 ? "print-note break-after-page" : "print-note"}>
          <header className="print-note-header">
            <strong>{formatDisplay(note.contextDate.slice(0, 10))}</strong>
            {note.project && <span> · {note.project.name}</span>}
            {note.shortRef && <span> · @{note.shortRef}</span>}
            {note.tags.length > 0 && <span> · {note.tags.map((t) => `#${t}`).join(" ")}</span>}
          </header>
          <div className="prose prose-sm max-w-none">
            {note.noteText ? <NoteMarkdown text={note.noteText} plainRefs /> : <em>(empty note)</em>}
          </div>
        </article>
      ))}
    </div>,
    document.body,
  );
}
