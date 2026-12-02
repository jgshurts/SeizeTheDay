// Splits a keyword query into search terms: whitespace-separated words, with
// "double quoted phrases" kept together. Every term must match (AND).
export function parseSearchTerms(query: unknown): string[] {
  if (typeof query !== "string") return [];
  const terms: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(query)) !== null) {
    const term = (match[1] ?? match[2]).trim();
    if (term) terms.push(term);
  }
  return terms;
}

// Prisma where-fragment: each term must appear (case-insensitively) in the
// note's text or its short ref.
export function keywordFilter(query: unknown) {
  const terms = parseSearchTerms(query);
  if (terms.length === 0) return {};
  return {
    AND: terms.map((term) => ({
      OR: [
        { noteText: { contains: term, mode: "insensitive" as const } },
        { shortRef: { contains: term, mode: "insensitive" as const } },
      ],
    })),
  };
}
