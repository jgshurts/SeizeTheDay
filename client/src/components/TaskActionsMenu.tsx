import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, CalendarClock, ListChecks, ListTodo, MoreVertical, Repeat, Trash2, UserRound } from "lucide-react";
import type { UserSummary } from "../types";

interface TaskActionsMenuProps {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onMoveToDate: () => void;
  onMoveToTomorrow: () => void;
  // Only for a single task, not a multi-row selection.
  onOpenList?: () => void;
  // Only offered for a multi-row selection: opens the bulk-edit dialog.
  onBulkEdit?: () => void;
  // Only for a task that belongs to a recurring series and that the user
  // owns: opens that series in Settings > Recurring.
  onEditSeries?: () => void;
  // Omitted when the user can't delete this task (it was delegated to them).
  onDelete?: () => void;
  // Delegation picker, offered only to the task's owner and only for a
  // single task (not a multi-row selection).
  assign?: {
    users: UserSummary[];
    currentUserId: string;
    assigneeId: string;
    onAssign: (userId: string) => void;
  };
  // Set when this row is part of a larger checked selection, so its own
  // menu acts on the whole selection instead of just this row -- the count
  // is shown on each action so that isn't a surprise.
  selectionCount?: number;
}

// A single row-actions entry point rather than scattering more icon buttons
// across an already-tight row.
export function TaskActionsMenu({
  open,
  onToggle,
  onClose,
  onMoveToDate,
  onMoveToTomorrow,
  onBulkEdit,
  onOpenList,
  onEditSeries,
  onDelete,
  assign,
  selectionCount,
}: TaskActionsMenuProps) {
  const suffix = selectionCount && selectionCount > 1 ? ` (${selectionCount})` : "";
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Horizontal nudge (px) that pulls the dropdown back inside the viewport.
  // The menu is right-aligned to its button, which overflows the left edge
  // when the button sits near the left (e.g. the bulk-selection bar).
  const [shiftX, setShiftX] = useState(0);

  // The menu itself stays mounted between opens (only its dropdown content
  // is conditionally rendered), so a stale confirm from a previous open
  // would otherwise still be showing next time this menu opens.
  useEffect(() => {
    if (!open) setConfirmingDelete(false);
  }, [open]);

  // Measure the unshifted position (shiftX is reset first) and correct it
  // before paint, so the menu never flashes partially off-screen.
  useLayoutEffect(() => {
    if (!open) {
      setShiftX(0);
      return;
    }
    const el = menuRef.current;
    if (!el) return;
    const margin = 8;
    const rect = el.getBoundingClientRect();
    const natural = rect.left - shiftX;
    const maxLeft = window.innerWidth - rect.width - margin;
    const target = Math.max(margin, Math.min(natural, maxLeft));
    setShiftX(target - natural);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, confirmingDelete]);

  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open, onClose]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-label="Task actions"
        onClick={onToggle}
        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
      >
        <MoreVertical size={16} />
      </button>
      {open && (
        <div
          ref={menuRef}
          style={shiftX ? { transform: `translateX(${shiftX}px)` } : undefined}
          className="absolute right-0 top-full z-30 mt-1 w-56 max-w-[calc(100vw-16px)] rounded border border-slate-200 bg-white py-1 text-sm shadow-lg"
        >
          <button
            type="button"
            onClick={() => {
              onMoveToTomorrow();
              onClose();
            }}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100"
          >
            <span className="flex items-center gap-2">
              <ArrowRight size={14} /> Move to tomorrow{suffix}
            </span>
            <span className="text-xs text-slate-400">⇧⌘T</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onMoveToDate();
              onClose();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100"
          >
            <CalendarClock size={14} /> Move to date...{suffix}
          </button>
          {onOpenList && (
            <button
              type="button"
              onClick={() => {
                onOpenList();
                onClose();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100"
            >
              <ListTodo size={14} /> Open list
            </button>
          )}
          {onBulkEdit && (
            <button
              type="button"
              onClick={() => {
                onBulkEdit();
                onClose();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100"
            >
              <ListChecks size={14} /> Bulk edit...{suffix}
            </button>
          )}
          {onEditSeries && (
            <button
              type="button"
              onClick={() => {
                onEditSeries();
                onClose();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100"
            >
              <Repeat size={14} /> Edit repeat...
            </button>
          )}
          {assign && (
            <label className="flex w-full items-center gap-2 px-3 py-1.5 text-slate-700">
              <UserRound size={14} className="shrink-0" />
              <span className="shrink-0">Assign to</span>
              <select
                aria-label="Assign to"
                value={assign.assigneeId}
                onChange={(e) => {
                  assign.onAssign(e.target.value);
                  onClose();
                }}
                className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-1 py-0.5 text-xs"
              >
                {assign.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.id === assign.currentUserId ? "Me" : u.nickname}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!onDelete ? null : confirmingDelete ? (
            <div className="flex items-center justify-between px-3 py-1.5 text-red-600">
              <span>Delete{suffix}?</span>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onDelete();
                    onClose();
                  }}
                  className="font-medium underline hover:text-red-800"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="font-medium text-slate-500 underline hover:text-slate-700"
                >
                  No
                </button>
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-50"
            >
              <Trash2 size={14} /> Delete{suffix}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
