// Truncates to one line that fits `width` in the document's current font,
// ending in "..." when cut.
export function fit(doc: import("jspdf").jsPDF, text: string, width: number): string {
  if (doc.getTextWidth(text) <= width) return text;
  let t = text;
  while (t.length > 1 && doc.getTextWidth(`${t}...`) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}
