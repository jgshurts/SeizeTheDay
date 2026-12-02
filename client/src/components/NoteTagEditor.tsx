import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import { api } from "../lib/api";
import { parseTagInput } from "../lib/tags";

export interface TagCount {
  tag: string;
  count: number;
}

// Chips for a note's tags plus an input to add more (Enter or comma adds,
// Backspace on an empty input removes the last). Suggests tags the user has
// already used on other notes.
export function NoteTagEditor({
  tags,
  onChange,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const [input, setInput] = useState("");
  const [known, setKnown] = useState<string[]>([]);
  const listId = useId();

  useEffect(() => {
    api
      .get<TagCount[]>("/notes/tags")
      .then((rows) => setKnown(rows.map((r) => r.tag)))
      .catch(() => {});
  }, []);

  function commit(raw: string) {
    const added = parseTagInput(raw);
    setInput("");
    const next = [...new Set([...tags, ...added])];
    if (next.length !== tags.length) onChange(next);
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className="flex items-center gap-0.5 rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700"
        >
          {tag}
          <button
            type="button"
            aria-label={`Remove tag ${tag}`}
            onClick={() => onChange(tags.filter((t) => t !== tag))}
            className="text-indigo-400 hover:text-indigo-700"
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        type="text"
        value={input}
        list={listId}
        aria-label="Add tag"
        placeholder={tags.length === 0 ? "Add tags..." : "+ tag"}
        onChange={(e) => {
          const value = e.target.value;
          // A comma ends the current tag, like Enter.
          if (value.includes(",")) commit(value);
          else setInput(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && input.trim()) {
            e.preventDefault();
            commit(input);
          } else if (e.key === "Backspace" && !input && tags.length > 0) {
            onChange(tags.slice(0, -1));
          }
        }}
        onBlur={() => input.trim() && commit(input)}
        className="w-24 rounded border border-transparent px-1 py-0.5 text-xs hover:border-slate-200 focus:border-slate-300"
      />
      <datalist id={listId}>
        {known
          .filter((t) => !tags.includes(t))
          .map((t) => (
            <option key={t} value={t} />
          ))}
      </datalist>
    </div>
  );
}
