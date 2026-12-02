import { useState } from "react";
import { Download } from "lucide-react";
import { Modal } from "./Modal";
import { api } from "../lib/api";
import { downloadPlannerPdf } from "../lib/plannerPdf";
import type { CalendarEvent, Task } from "../types";

const INCLUDE_SCHEDULE_KEY = "plannerPage.includeSchedule";

// Downloads a printable, paper-planner-style PDF (one landscape Letter sheet)
// for a chosen day: tasks and, optionally, the appointment schedule on the
// left half, ruled notes on the right.
export function PlannerPageDialog({ initialDate, onClose }: { initialDate: string; onClose: () => void }) {
  const [date, setDate] = useState(initialDate);
  const [includeSchedule, setIncludeSchedule] = useState(
    () => localStorage.getItem(INCLUDE_SCHEDULE_KEY) !== "false",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function changeIncludeSchedule(value: boolean) {
    setIncludeSchedule(value);
    localStorage.setItem(INCLUDE_SCHEDULE_KEY, String(value));
  }

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const tasks = await api.get<Task[]>(`/tasks?date=${date}&includeCompleted=true`);
      // A missing/disconnected calendar shouldn't block printing the tasks.
      const events = includeSchedule
        ? await api.get<CalendarEvent[]>(`/calendar/events?date=${date}`).catch(() => [])
        : [];
      await downloadPlannerPdf({ date, tasks, events, includeSchedule });
    } catch {
      setError("Couldn't build the planner page. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Print Planner Page" onClose={onClose} maxWidthClassName="max-w-md">
      <p className="mb-3 text-sm text-slate-600">
        Creates a PDF to print on one sheet of US Letter, landscape: the day's tasks
        {includeSchedule ? " and schedule" : ""} on the left half, ruled notes on the right.
      </p>
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          Date
          <input
            type="date"
            aria-label="Planner date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 text-sm"
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={includeSchedule}
            onChange={(e) => changeIncludeSchedule(e.target.checked)}
          />
          Include appointment schedule
        </label>
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={download}
          disabled={busy || !date}
          className="flex items-center gap-1.5 rounded bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download size={14} />
          {busy ? "Building…" : "Download PDF"}
        </button>
      </div>
    </Modal>
  );
}
