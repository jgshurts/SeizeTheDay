import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Printer, Search, X } from "lucide-react";
import { Modal } from "./Modal";
import { NoteDialog } from "./NoteDialog";
import { NoteMarkdown } from "./NoteMarkdown";
import { NoteRefPill } from "./NoteRefPill";
import type { TagCount } from "./NoteTagEditor";
import { PrintNotes } from "./PrintNotes";
import { api } from "../lib/api";
import { formatDisplay, toLocalDateKey } from "../lib/date";
import { forgetCachedNoteRef } from "../lib/noteRefCache";
import { parseSearchTerms } from "../lib/searchTerms";
import type { Note, Project } from "../types";

const NONE = "";

interface Filters {
  q: string;
  startDate: string;
  endDate: string;
  projectId: string;
  tags: string[];
  order: "asc" | "desc";
}

const INITIAL_FILTERS: Filters = { q: "", startDate: "", endDate: "", projectId: NONE, tags: [], order: "desc" };

function toQuery(f: Filters): string {
  const params = new URLSearchParams({ order: f.order });
  if (f.q.trim()) params.set("q", f.q.trim());
  // A reversed range (From after To) is treated as if entered the other way
  // round, rather than matching nothing.
  const [start, end] =
    f.startDate && f.endDate && f.startDate > f.endDate ? [f.endDate, f.startDate] : [f.startDate, f.endDate];
  if (start) params.set("startDate", start);
  if (end) params.set("endDate", end);
  if (f.projectId) params.set("projectId", f.projectId);
  if (f.tags.length > 0) params.set("tags", f.tags.join(","));
  return params.toString();
}

// One end of the date range. Safari draws an empty native date input as
// today's date (or a bare "mm/dd/yyyy"), which reads as an active filter when
// there isn't one. So with no date set this shows a plain "Any date" button;
// clicking it starts the filter at today, and the x clears it again.
function DateFilterField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  // Stays open while the native input is momentarily empty mid-edit (a
  // cleared month segment), instead of snapping back to "Any date".
  const [active, setActive] = useState(value !== "");
  return (
    <div className="flex items-center gap-1 text-sm text-slate-600">
      <span>{label}</span>
      {active ? (
        <>
          <input
            type="date"
            aria-label={`${label} date`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 text-sm"
          />
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()} date`}
            title="Any date"
            onClick={() => {
              setActive(false);
              onChange("");
            }}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X size={14} />
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => {
            setActive(true);
            onChange(toLocalDateKey(new Date()));
          }}
          className="rounded border border-dashed border-slate-300 px-2 py-1 text-sm text-slate-500 hover:bg-slate-50"
        >
          Any date
        </button>
      )}
    </div>
  );
}

// "All notes": the user's notes as one flat list across every day, filtered
// by date range, project, tags and keywords. Notes can be opened (and edited)
// in place, and any selection can be printed with Markdown applied.
export function NotesBrowserDialog({
  projects,
  onNotesChanged,
  onTasksAdded,
  onClose,
}: {
  projects: Project[];
  // Called after a note is edited or deleted here, so the day's Notes column
  // can refetch.
  onNotesChanged: () => void;
  onTasksAdded: () => void;
  onClose: () => void;
}) {
  const [filters, setFilters] = useState<Filters>(INITIAL_FILTERS);
  const [results, setResults] = useState<Note[] | null>(null);
  // Terms from the keywords last searched (not whatever is being typed now).
  const [highlight, setHighlight] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [allTags, setAllTags] = useState<TagCount[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [pageBreaks, setPageBreaks] = useState(false);

  const search = useCallback(async (f: Filters) => {
    setLoading(true);
    try {
      const fetched = await api.get<Note[]>(`/notes/search?${toQuery(f)}`);
      setResults(fetched);
      setHighlight(parseSearchTerms(f.q));
      // Keep only selections that are still in the list.
      setSelected((prev) => new Set(fetched.filter((n) => prev.has(n.id)).map((n) => n.id)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    search(INITIAL_FILTERS);
    api.get<TagCount[]>("/notes/tags").then(setAllTags).catch(() => {});
  }, [search]);

  function update(patch: Partial<Filters>, rerun = false) {
    const next = { ...filters, ...patch };
    setFilters(next);
    if (rerun) search(next);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    search(filters);
  }

  function toggleTag(tag: string) {
    update({ tags: filters.tags.includes(tag) ? filters.tags.filter((t) => t !== tag) : [...filters.tags, tag] }, true);
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const list = results ?? [];
  const allSelected = list.length > 0 && selected.size === list.length;
  const openNote = list.find((n) => n.id === openNoteId) ?? null;
  // Printed in the order shown, whatever order they were ticked in.
  const printList = list.filter((n) => selected.has(n.id));

  async function updateNote(id: string, patch: Record<string, unknown>) {
    const updated = await api.patch<Note>(`/notes/${id}`, patch);
    if (updated.shortRef) forgetCachedNoteRef(updated.shortRef);
    setResults((prev) => prev?.map((n) => (n.id === id ? updated : n)) ?? null);
    onNotesChanged();
    if ("tags" in patch) api.get<TagCount[]>("/notes/tags").then(setAllTags).catch(() => {});
  }

  async function deleteNote(id: string) {
    const shortRef = list.find((n) => n.id === id)?.shortRef;
    await api.delete(`/notes/${id}`);
    if (shortRef) forgetCachedNoteRef(shortRef);
    setResults((prev) => prev?.filter((n) => n.id !== id) ?? null);
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    onNotesChanged();
  }

  const finishPrinting = useCallback(() => setPrinting(false), []);

  return (
    <Modal
      title="All Notes"
      // Escape is heard by every open modal; leave this one open while a note
      // is being viewed on top of it.
      onClose={() => {
        if (!openNote) onClose();
      }}
      maxWidthClassName="max-w-5xl"
    >
      <form onSubmit={submit} noValidate className="mb-3 flex flex-wrap items-center gap-2">
        <input
          autoFocus
          type="text"
          value={filters.q}
          onChange={(e) => update({ q: e.target.value })}
          placeholder='Keywords (all must match; "quote phrases")'
          className="min-w-[220px] flex-1 rounded border border-slate-300 px-2 py-1 text-sm"
        />
        <DateFilterField label="From" value={filters.startDate} onChange={(v) => update({ startDate: v }, true)} />
        <DateFilterField label="To" value={filters.endDate} onChange={(v) => update({ endDate: v }, true)} />
        <select
          aria-label="Filter by project"
          value={filters.projectId}
          onChange={(e) => update({ projectId: e.target.value }, true)}
          className="rounded border border-slate-300 px-2 py-1 text-sm"
        >
          <option value={NONE}>All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="flex items-center gap-1.5 rounded bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
        >
          <Search size={14} />
          Search
        </button>
      </form>

      {allTags.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-slate-500">Tags (all selected must match):</span>
          {allTags.map(({ tag, count }) => {
            const on = filters.tags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={on}
                onClick={() => toggleTag(tag)}
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  on ? "bg-indigo-600 text-white" : "bg-indigo-100 text-indigo-700 hover:bg-indigo-200"
                }`}
              >
                {tag} <span className={on ? "text-indigo-200" : "text-indigo-400"}>{count}</span>
              </button>
            );
          })}
          {filters.tags.length > 0 && (
            <button
              type="button"
              onClick={() => update({ tags: [] }, true)}
              className="ml-1 text-xs text-slate-500 underline hover:text-slate-700"
            >
              Clear
            </button>
          )}
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center gap-3 border-y border-slate-200 py-2 text-sm text-slate-600">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={allSelected}
            disabled={list.length === 0}
            onChange={() => setSelected(allSelected ? new Set() : new Set(list.map((n) => n.id)))}
          />
          Select all
        </label>
        <span>
          {loading ? "Searching…" : `${list.length} note${list.length === 1 ? "" : "s"}`}
          {selected.size > 0 && `, ${selected.size} selected`}
        </span>
        <button
          type="button"
          onClick={() => update({ order: filters.order === "desc" ? "asc" : "desc" }, true)}
          className="rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-50"
        >
          {filters.order === "desc" ? "Newest first" : "Oldest first"}
        </button>
        <span className="ml-auto flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={pageBreaks} onChange={(e) => setPageBreaks(e.target.checked)} />
            Each note on its own page
          </label>
          <button
            type="button"
            disabled={selected.size === 0 || printing}
            onClick={() => setPrinting(true)}
            className="flex items-center gap-1.5 rounded bg-indigo-600 px-3 py-1 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Printer size={14} />
            Print selected
          </button>
        </span>
      </div>

      {results === null ? (
        <p className="py-8 text-center text-sm text-slate-500">Loading…</p>
      ) : list.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No matching notes found.</p>
      ) : (
        <ul className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
          {list.map((note) => (
            <li
              key={note.id}
              className="flex gap-2 rounded border border-slate-200 p-2 hover:border-slate-300"
              style={note.project?.color ? { borderLeft: `4px solid ${note.project.color}` } : undefined}
            >
              <input
                type="checkbox"
                aria-label="Select note"
                checked={selected.has(note.id)}
                onChange={() => toggleSelected(note.id)}
                className="mt-1 shrink-0"
              />
              <div
                role="button"
                tabIndex={0}
                aria-label="Open note"
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest("a, button")) setOpenNoteId(note.id);
                }}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setOpenNoteId(note.id);
                  }
                }}
                className="min-w-0 flex-1 cursor-pointer"
              >
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium text-slate-700">{formatDisplay(note.contextDate.slice(0, 10))}</span>
                  {note.project && <span>{note.project.name}</span>}
                  {note.shortRef && <NoteRefPill shortRef={note.shortRef} />}
                  {note.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="prose prose-sm max-h-24 max-w-none overflow-hidden prose-p:my-1 prose-headings:my-1 prose-ul:my-1 prose-ol:my-1 prose-li:my-0">
                  {note.noteText ? (
                    <NoteMarkdown text={note.noteText} plainRefs highlight={highlight} />
                  ) : (
                    <span className="text-slate-400">(empty note)</span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {openNote && (
        <NoteDialog
          key={openNote.id}
          note={openNote}
          projects={projects}
          startEditing={false}
          highlight={highlight}
          onUpdateNote={updateNote}
          onDeleteNote={deleteNote}
          onTasksAdded={onTasksAdded}
          onClose={() => setOpenNoteId(null)}
        />
      )}

      {printing && <PrintNotes notes={printList} pageBreaks={pageBreaks} onDone={finishPrinting} />}
    </Modal>
  );
}
