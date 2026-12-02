// Mirrors the server's parseSearchTerms (server/src/lib/noteSearch.ts):
// whitespace-separated words, with "double quoted phrases" kept together.
export function parseSearchTerms(query: string): string[] {
  const terms: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(query)) !== null) {
    const term = (match[1] ?? match[2]).trim();
    if (term) terms.push(term);
  }
  return terms;
}
