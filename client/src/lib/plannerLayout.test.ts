import { assignEventsToRows, itemsThatFit, pdfSafeText, priorityLabel, sortTasksForPlanner } from "./plannerLayout";
import type { CalendarEvent, Task } from "../types";

function task(code: string | null, prty: number, ordinal: number | null, createdAt = "2026-01-01"): Task {
  return {
    createdAt,
    prtyOrdinal: ordinal,
    priorityGroup: code ? { id: code, prty, prtyCode: code, description: null } : null,
  } as Task;
}

function event(title: string, h: number, m = 0, allDay = false): CalendarEvent {
  const start = new Date(2026, 11, 1, h, m).toISOString();
  return { id: title, title, start, end: start, allDay, htmlLink: null, projectId: null };
}

describe("pdfSafeText", () => {
  it("maps typographic characters to ASCII and drops unsupported ones", () => {
    expect(pdfSafeText("It’s “done” — ok 😀")).toBe('It\'s "done" - ok');
  });
});

describe("priorityLabel / sortTasksForPlanner", () => {
  it("labels as code+ordinal, or '-' without a group", () => {
    expect(priorityLabel(task("A", 1, 3))).toBe("A3");
    expect(priorityLabel(task(null, 0, null))).toBe("-");
  });

  it("orders by group, then ordinal, with unprioritized tasks last", () => {
    const sorted = sortTasksForPlanner([task(null, 0, null), task("B", 2, 1), task("A", 1, 2), task("A", 1, 1)]);
    expect(sorted.map(priorityLabel)).toEqual(["A1", "A2", "B1", "-"]);
  });
});

describe("assignEventsToRows", () => {
  it("buckets by start hour, clamps out-of-range, prefixes off-hour times, skips all-day", () => {
    const rows = assignEventsToRows([
      event("Standup", 9),
      event("Lunch", 12, 30),
      event("Early", 5),
      event("Late", 22),
      event("Holiday", 0, 0, true),
    ]);
    expect(rows[2]).toEqual(["Standup"]);
    expect(rows[5]).toEqual(["12:30 Lunch"]);
    expect(rows[0]).toEqual(["Early"]);
    expect(rows[rows.length - 1]).toEqual(["Late"]);
    expect(rows.flat()).not.toContain("Holiday");
  });
});

describe("itemsThatFit", () => {
  it("prints everything that fits, including an exact fit", () => {
    expect(itemsThatFit(3, 10)).toBe(3);
    expect(itemsThatFit(10, 10)).toBe(10);
  });

  it("keeps a row free for the notice when the list is too long", () => {
    expect(itemsThatFit(11, 10)).toBe(9);
  });
});
