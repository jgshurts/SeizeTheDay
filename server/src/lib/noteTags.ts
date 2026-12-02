export const MAX_TAGS_PER_NOTE = 20;
export const MAX_TAG_LENGTH = 30;

// Normalizes one tag: trimmed, lowercase, no leading "#", inner whitespace
// collapsed to "-". Returns "" when nothing usable is left.
export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .slice(0, MAX_TAG_LENGTH);
}

// Normalizes a list of tags (array, or comma-separated string for query
// params): drops empties and duplicates, keeps first-seen order. Returns
// null if the input isn't a list, or has more than MAX_TAGS_PER_NOTE tags.
export function normalizeTags(value: unknown): string[] | null {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : null;
  if (!raw || raw.some((t) => typeof t !== "string")) return null;
  const tags = [...new Set((raw as string[]).map(normalizeTag).filter(Boolean))];
  return tags.length > MAX_TAGS_PER_NOTE ? null : tags;
}
