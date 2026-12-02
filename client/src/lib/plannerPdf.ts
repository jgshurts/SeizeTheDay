import type { CalendarEvent, Task } from "../types";
import { formatWeekday } from "./date";
import {
  SCHEDULE_FIRST_HOUR,
  SCHEDULE_LAST_HOUR,
  allDayEventTitles,
  assignEventsToRows,
  hourLabel,
  plannerTaskText,
  priorityLabel,
  sortTasksForPlanner,
} from "./plannerLayout";

// US Letter, landscape, in points. Two 5.5" x 8.5" "pages" side by side.
const PAGE_W = 792;
const PAGE_H = 612;
const MARGIN = 28;
const GUTTER = 36; // space around the center fold
const PANEL_W = (PAGE_W - MARGIN * 2 - GUTTER) / 2;
const LEFT_X = MARGIN;
const RIGHT_X = MARGIN + PANEL_W + GUTTER;

const HEADER_H = 46;
const SECTION_LABEL_H = 16;
const TASK_ROW_H = 17;
const SCHEDULE_ROW_H = 15;
const NOTE_ROW_H = 19;
const SECTION_GAP = 12;

const INK = 40;
const RULE = 185;
const FAINT = 120;

type Doc = import("jspdf").jsPDF;

function sectionLabel(doc: Doc, text: string, x: number, y: number) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(INK);
  doc.text(text.toUpperCase(), x, y + 10);
  doc.setDrawColor(INK);
  doc.setLineWidth(1);
  doc.line(x, y + SECTION_LABEL_H - 2, x + PANEL_W, y + SECTION_LABEL_H - 2);
}

// Truncates to one line that fits `width`, ending in "..." when cut.
function fit(doc: Doc, text: string, width: number): string {
  if (doc.getTextWidth(text) <= width) return text;
  let t = text;
  while (t.length > 1 && doc.getTextWidth(`${t}...`) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

function drawCheck(doc: Doc, x: number, y: number, size: number) {
  doc.setDrawColor(INK);
  doc.setLineWidth(1.4);
  doc.line(x + size * 0.2, y + size * 0.55, x + size * 0.42, y + size * 0.8);
  doc.line(x + size * 0.42, y + size * 0.8, x + size * 0.85, y + size * 0.15);
}

function drawTasks(doc: Doc, tasks: Task[], x: number, top: number, bottom: number) {
  sectionLabel(doc, "Prioritized Daily Task List", x, top);
  const first = top + SECTION_LABEL_H;
  const rowCount = Math.floor((bottom - first) / TASK_ROW_H);
  const shown = tasks.length > rowCount ? rowCount - 1 : tasks.length;
  const boxSize = 9;
  const codeW = 26;

  for (let i = 0; i < rowCount; i++) {
    const rowBottom = first + (i + 1) * TASK_ROW_H;
    doc.setDrawColor(RULE);
    doc.setLineWidth(0.5);
    doc.line(x, rowBottom, x + PANEL_W, rowBottom);
    const boxX = x + codeW;
    const boxY = rowBottom - boxSize - 4;

    if (i >= shown) {
      if (i === shown && tasks.length > shown) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8);
        doc.setTextColor(FAINT);
        doc.text(`+ ${tasks.length - shown} more task(s) not shown`, x + 2, rowBottom - 5);
      } else {
        // Blank ruled row with an empty box, for hand-written tasks.
        doc.setDrawColor(RULE);
        doc.rect(boxX, boxY, boxSize, boxSize);
      }
      continue;
    }

    const task = tasks[i];
    const baseline = rowBottom - 5;
    const done = Boolean(task.status?.isComplete);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(INK);
    doc.text(priorityLabel(task), x + 2, baseline);

    doc.setDrawColor(INK);
    doc.setLineWidth(0.7);
    doc.rect(boxX, boxY, boxSize, boxSize);
    if (done) {
      drawCheck(doc, boxX, boxY, boxSize);
    } else {
      const code = task.status?.statusCode?.trim();
      if (code && /^[\x21-\x7E]{1,2}$/.test(code)) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.text(code, boxX + boxSize / 2, boxY + boxSize - 2, { align: "center" });
      }
    }

    const textX = boxX + boxSize + 6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(done ? FAINT : INK);
    const line = fit(doc, plannerTaskText(task), x + PANEL_W - textX - 2);
    doc.text(line, textX, baseline);
    if (done) {
      doc.setDrawColor(FAINT);
      doc.setLineWidth(0.6);
      doc.line(textX, baseline - 3, textX + doc.getTextWidth(line), baseline - 3);
    }
  }
}

function drawSchedule(doc: Doc, events: CalendarEvent[], x: number, top: number) {
  sectionLabel(doc, "Appointment Schedule", x, top);
  let y = top + SECTION_LABEL_H;
  const labelW = 34;
  const allDay = allDayEventTitles(events);
  const rows = assignEventsToRows(events);

  const drawRow = (label: string, text: string) => {
    const bottom = y + SCHEDULE_ROW_H;
    doc.setDrawColor(RULE);
    doc.setLineWidth(0.5);
    doc.line(x, bottom, x + PANEL_W, bottom);
    doc.line(x + labelW, y, x + labelW, bottom);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(FAINT);
    doc.text(label, x + 2, bottom - 4);
    if (text) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(INK);
      doc.text(fit(doc, text, PANEL_W - labelW - 6), x + labelW + 4, bottom - 4);
    }
    y = bottom;
  };

  drawRow("All day", allDay.join("; "));
  for (let hour = SCHEDULE_FIRST_HOUR; hour <= SCHEDULE_LAST_HOUR; hour++) {
    drawRow(hourLabel(hour), rows[hour - SCHEDULE_FIRST_HOUR].join("; "));
  }
}

function drawNotes(doc: Doc, x: number, top: number, bottom: number) {
  sectionLabel(doc, "Daily Record / Notes", x, top);
  for (let y = top + SECTION_LABEL_H + NOTE_ROW_H; y <= bottom; y += NOTE_ROW_H) {
    doc.setDrawColor(RULE);
    doc.setLineWidth(0.5);
    doc.line(x, y, x + PANEL_W, y);
  }
}

function drawFold(doc: Doc) {
  const x = PAGE_W / 2;
  doc.setDrawColor(230);
  doc.setLineWidth(0.5);
  doc.setLineDashPattern([2, 3], 0);
  doc.line(x, MARGIN, x, PAGE_H - MARGIN);
  doc.setLineDashPattern([], 0);
}

export interface PlannerPageOptions {
  date: string; // YYYY-MM-DD
  tasks: Task[];
  events: CalendarEvent[];
  includeSchedule: boolean;
}

// Builds a one-sheet landscape Letter planner page for a day: the day's
// prioritized tasks (and optionally the appointment schedule) on the left
// half, ruled notes on the right. jsPDF is loaded on demand so it stays out
// of the main bundle.
export async function downloadPlannerPdf(opts: PlannerPageOptions): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });
  const { date, includeSchedule } = opts;
  const [year, month, day] = date.split("-").map(Number);

  // Header: big day number, weekday and month/year on the left page.
  doc.setTextColor(INK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(30);
  doc.text(String(day), LEFT_X, MARGIN + 28);
  const dayW = doc.getTextWidth(String(day));
  doc.setFontSize(12);
  doc.text(formatWeekday(date), LEFT_X + dayW + 10, MARGIN + 14);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  });
  doc.text(`${monthName} ${year}`, LEFT_X + dayW + 10, MARGIN + 28);

  const contentTop = MARGIN + HEADER_H;
  const contentBottom = PAGE_H - MARGIN;
  const tasks = sortTasksForPlanner(opts.tasks);

  if (includeSchedule) {
    const scheduleH =
      SECTION_LABEL_H + SCHEDULE_ROW_H * (SCHEDULE_LAST_HOUR - SCHEDULE_FIRST_HOUR + 2);
    const scheduleTop = contentBottom - scheduleH;
    drawTasks(doc, tasks, LEFT_X, contentTop, scheduleTop - SECTION_GAP);
    drawSchedule(doc, opts.events, LEFT_X, scheduleTop);
  } else {
    drawTasks(doc, tasks, LEFT_X, contentTop, contentBottom);
  }

  drawNotes(doc, RIGHT_X, MARGIN + 18, contentBottom);
  drawFold(doc);
  doc.save(`planner-${date}.pdf`);
}
