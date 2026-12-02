// Mirrors the server's normalizeTag (server/src/lib/noteTags.ts): trimmed,
// lowercase, no leading "#", inner whitespace collapsed to "-".
export const MAX_TAG_LENGTH = 30;

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .slice(0, MAX_TAG_LENGTH);
}

// Splits typed/pasted text on commas, normalizes, and drops empties.
export function parseTagInput(raw: string): string[] {
  return raw.split(",").map(normalizeTag).filter(Boolean);
}
