import type { ChecklistItem, Task } from "../types";
import { fit } from "./pdfFit";
import { itemsThatFit, pdfSafeText, plannerTaskText, priorityLabel } from "./plannerLayout";

// A day's task that has a list, with its items in list order.
export interface PlannerList {
  task: Task;
  items: ChecklistItem[];
}

// The same landscape Letter sheet as the planner page, three lists across.
const PAGE_W = 792;
const PAGE_H = 612;
const MARGIN = 28;
const COLUMNS = 3;
const GAP = 24;
const COLUMN_W = (PAGE_W - MARGIN * 2 - GAP * (COLUMNS - 1)) / COLUMNS;

const TITLE_LINE_H = 12;
const LINE_H = 15;
const BOX = 8;
const TEXT_INDENT = BOX + 6;

const INK = 40;
const RULE = 185;
const FAINT = 120;

function drawList(doc: import("jspdf").jsPDF, list: PlannerList, x: number) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(INK);
  const priority = list.task.priorityGroup ? `${priorityLabel(list.task)}  ` : "";
  let y = MARGIN + TITLE_LINE_H;
  doc.text(fit(doc, `${priority}${plannerTaskText(list.task)}`, COLUMN_W), x, y);
  y += 5;
  doc.setDrawColor(INK);
  doc.setLineWidth(1);
  doc.line(x, y, x + COLUMN_W, y);

  // One line per item, so the number that fits depends only on the space left.
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const capacity = Math.floor((PAGE_H - MARGIN - y) / LINE_H);
  const shown = itemsThatFit(list.items.length, capacity);

  list.items.slice(0, shown).forEach((item) => {
    const boxY = y + 4;
    doc.setDrawColor(INK);
    doc.setLineWidth(0.7);
    doc.rect(x, boxY, BOX, BOX);
    if (item.isDone) {
      doc.line(x + BOX * 0.2, boxY + BOX * 0.55, x + BOX * 0.42, boxY + BOX * 0.8);
      doc.line(x + BOX * 0.42, boxY + BOX * 0.8, x + BOX * 0.85, boxY + BOX * 0.15);
    }
    doc.setTextColor(item.isDone ? FAINT : INK);
    y += LINE_H;
    doc.text(fit(doc, pdfSafeText(item.label), COLUMN_W - TEXT_INDENT), x + TEXT_INDENT, y - 4);
    doc.setDrawColor(RULE);
    doc.setLineWidth(0.5);
    doc.line(x, y, x + COLUMN_W, y);
  });

  if (shown < list.items.length) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(FAINT);
    doc.text(`This list is truncated due to length (${list.items.length - shown} more).`, x, y + LINE_H - 4);
  }
}

// Adds as many pages as the lists need after whatever is already in the document.
export function drawListPages(doc: import("jspdf").jsPDF, lists: PlannerList[]) {
  lists.forEach((list, i) => {
    if (i % COLUMNS === 0) doc.addPage();
    drawList(doc, list, MARGIN + (i % COLUMNS) * (COLUMN_W + GAP));
  });
}
