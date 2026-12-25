// US Letter, landscape, in points. Two 5.5" x 8.5" "pages" side by side, to
// be cut apart and hole-punched for a paper planner.
export const PAGE_W = 792;
export const PAGE_H = 612;
export const MARGIN = 28;
export const GUTTER = 36; // space around the center fold
export const PANEL_W = (PAGE_W - MARGIN * 2 - GUTTER) / 2;
export const LEFT_X = MARGIN;
export const RIGHT_X = MARGIN + PANEL_W + GUTTER;

export function drawFold(doc: import("jspdf").jsPDF) {
  const x = PAGE_W / 2;
  doc.setDrawColor(230);
  doc.setLineWidth(0.5);
  doc.setLineDashPattern([2, 3], 0);
  doc.line(x, MARGIN, x, PAGE_H - MARGIN);
  doc.setLineDashPattern([], 0);
}
