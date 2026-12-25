import type { CalendarEvent, Task } from "../types";
import { stripNoteRefs } from "./noteRefs";

// The planner's appointment grid runs 7 AM through 7 PM, one row per hour.
export const SCHEDULE_FIRST_HOUR = 7;
export const SCHEDULE_LAST_HOUR = 19;

// jsPDF's built-in fonts only cover Latin-1/WinAnsi, so anything else (emoji,
// arrows, curly quotes) would print as garbage. Map the common typographic
// characters to ASCII and drop the rest.
export function pdfSafeText(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E -ÿ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// "A1", "B3"; "-" for a task that has no priority yet.
export function priorityLabel(task: Task): string {
  if (!task.priorityGroup) return "-";
  return `${task.priorityGroup.prtyCode}${task.prtyOrdinal ?? ""}`;
}

// Priority order (A before B, then by number); tasks without a priority last.
export function sortTasksForPlanner(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      (a.priorityGroup?.prty ?? Infinity) - (b.priorityGroup?.prty ?? Infinity) ||
      (a.prtyOrdinal ?? Infinity) - (b.prtyOrdinal ?? Infinity) ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

export function plannerTaskText(task: Task): string {
  return pdfSafeText(stripNoteRefs(task.description));
}

function formatClock(date: Date): string {
  const h = date.getHours() % 12 === 0 ? 12 : date.getHours() % 12;
  return `${h}:${String(date.getMinutes()).padStart(2, "0")}`;
}

// Buckets timed events into the hourly rows by start time (earlier than the
// first hour goes in the first row, later than the last goes in the last).
// An event that doesn't start on the hour keeps its clock time as a prefix.
export function assignEventsToRows(events: CalendarEvent[]): string[][] {
  const rowCount = SCHEDULE_LAST_HOUR - SCHEDULE_FIRST_HOUR + 1;
  const rows: string[][] = Array.from({ length: rowCount }, () => []);
  const timed = events
    .filter((e) => !e.allDay)
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  for (const event of timed) {
    const start = new Date(event.start);
    const index = Math.min(Math.max(start.getHours() - SCHEDULE_FIRST_HOUR, 0), rowCount - 1);
    const title = pdfSafeText(event.title);
    rows[index].push(start.getMinutes() === 0 ? title : `${formatClock(start)} ${title}`);
  }
  return rows;
}

export function allDayEventTitles(events: CalendarEvent[]): string[] {
  return events.filter((e) => e.allDay).map((e) => pdfSafeText(e.title));
}

export function hourLabel(hour: number): string {
  const suffix = hour < 12 ? "AM" : "PM";
  return `${hour % 12 === 0 ? 12 : hour % 12} ${suffix}`;
}

// How many of a list's items to print in a column that holds `capacity`
// one-line rows. A list that doesn't fit gives up one row to the "truncated" notice.
export function itemsThatFit(itemCount: number, capacity: number): number {
  return itemCount <= capacity ? itemCount : Math.max(0, capacity - 1);
}
