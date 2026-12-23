import { ArrowRight, CalendarClock, ListTodo, Pencil, Repeat } from "lucide-react";
import { Modal } from "./Modal";
import type { Task } from "../types";

interface TaskContextMenuProps {
  task: Task;
  onMoveToDate: () => void;
  onMoveToTomorrow: () => void;
  onOpenList: () => void;
  // Only for the task's owner.
  onEditDescription?: () => void;
  // Only for a task in a recurring series that the user owns.
  onEditSeries?: () => void;
  onClose: () => void;
}

const ITEM_CLASS =
  "flex w-full items-center gap-3 rounded px-3 py-3 text-left text-base text-slate-700 active:bg-slate-100";

// Phone counterpart of the desktop row's TaskActionsMenu: opened by a long
// press on the task description, since the phone row has no room for a
// per-row "..." button. Each item closes the menu before acting so the
// follow-up dialog (e.g. the date picker) doesn't stack on top of it.
export function TaskContextMenu({
  task,
  onMoveToDate,
  onMoveToTomorrow,
  onOpenList,
  onEditDescription,
  onEditSeries,
  onClose,
}: TaskContextMenuProps) {
  function choose(action: () => void) {
    onClose();
    action();
  }

  return (
    <Modal title="Task" onClose={onClose}>
      <p className="mb-2 line-clamp-2 text-sm text-slate-500">{task.description}</p>
      <div className="flex flex-col">
        <button type="button" onClick={() => choose(onMoveToDate)} className={ITEM_CLASS}>
          <CalendarClock size={18} /> Move to...
        </button>
        <button type="button" onClick={() => choose(onMoveToTomorrow)} className={ITEM_CLASS}>
          <ArrowRight size={18} /> Move to tomorrow
        </button>
        <button type="button" onClick={() => choose(onOpenList)} className={ITEM_CLASS}>
          <ListTodo size={18} /> Open list
        </button>
        {onEditDescription && (
          <button type="button" onClick={() => choose(onEditDescription)} className={ITEM_CLASS}>
            <Pencil size={18} /> Edit description...
          </button>
        )}
        {onEditSeries && (
          <button type="button" onClick={() => choose(onEditSeries)} className={ITEM_CLASS}>
            <Repeat size={18} /> Edit repeat...
          </button>
        )}
      </div>
    </Modal>
  );
}
