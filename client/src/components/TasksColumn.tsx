import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  ClipboardList,
  Download,
  History,
  ListOrdered,
  ListTodo,
  OctagonAlert,
  Repeat,
  Search,
  Trash2,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { computeDefaultTaskPriority } from "../lib/taskDefaults";
import { useIsMobile } from "../lib/useIsMobile";
import { addDays, formatDisplay } from "../lib/date";
import { defaultMoveDate } from "../lib/moveDate";
import { api } from "../lib/api";
import { MoveTasksDialog } from "./MoveTasksDialog";
import type { TaskMove } from "./MoveTasksDialog";
import { MobileTextEditor } from "./MobileTextEditor";
import { TaskActionsMenu } from "./TaskActionsMenu";
import { StatusSelect } from "./StatusSelect";
import { BulkEditDialog } from "./BulkEditDialog";
import { MoveTaskDateDialog } from "./MoveTaskDateDialog";
import { TaskContextMenu } from "./TaskContextMenu";
import { ChecklistPane } from "./ChecklistPane";
import { ImportListMenu } from "./ImportListMenu";
import { saveTextFile } from "../lib/saveTextFile";
import { LIST_TEMPLATE, LIST_TEMPLATE_NAME } from "../lib/listTemplate";
import { NoteRefText } from "./NoteRefText";
import { NoteRefBadge } from "./NoteRefBadge";
import { ColumnHeader, ADD_BUTTON_CLASS, ICON_BUTTON_CLASS } from "./ColumnHeader";
import { readableTextOnTint, withAlpha } from "../lib/color";
import { confirmMoveIfComplete } from "../lib/confirmMove";
import type { Note, PriorityGroup, Project, Status, Task, UserSummary } from "../types";

interface TasksColumnProps {
  activeDate: string;
  tasks: Task[];
  statuses: Status[];
  priorityGroups: PriorityGroup[];
  projects: Project[];
  // Project a new task starts in (the first one picked in the Banner filter).
  defaultProjectId: string | null;
  // Who's signed in, and everyone a task can be delegated to. A task the
  // signed-in user doesn't own was delegated to them: they can change its
  // status, date and priority, and nothing else (the server enforces this).
  currentUserId: string;
  users: UserSummary[];
  showCompleted: boolean;
  onShowCompletedChange: (value: boolean) => void;
  onAddTask: (description: string, projectId?: string | null) => Promise<Task>;
  onImportList: (text: string) => Promise<Task>;
  onUpdateTask: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onRenumberDay: () => Promise<void>;
  onOpenUnfinishedTasksDialog: () => void;
  onOpenSearchTasksDialog: () => void;
  onOpenManageTasks: () => void;
  onOpenReport: () => void;
  // Opens a recurring series in Settings, from a task's actions menu.
  onEditSeries: (seriesId: string) => void;
  subBannerColor: string | null | undefined;
}

const NONE = "";

interface BlockerNoteCellProps {
  task: Task;
  // False for a task delegated to the signed-in user -- attaching or
  // removing a blocker note links a note, which stays the owner's call.
  canEdit: boolean;
  onUpdateTask: (id: string, patch: Record<string, unknown>) => Promise<void>;
}

// Shown only while a task's current status is flagged "blocked" (Settings >
// Statuses) -- a known, dedicated place to attach the note explaining what's
// blocking it and who's clearing it.
function BlockerNoteCell({ task, canEdit, onUpdateTask }: BlockerNoteCellProps) {
  const [editing, setEditing] = useState(false);
  const [refInput, setRefInput] = useState("");
  const [error, setError] = useState(false);

  if (!task.status?.isBlocked) return null;

  async function attach() {
    const ref = refInput.trim().replace(/^@/, "");
    if (!ref) {
      setEditing(false);
      return;
    }
    try {
      const note = await api.get<Note>(`/notes/by-ref/${encodeURIComponent(ref)}`);
      await onUpdateTask(task.id, { blockerNoteId: note.id });
      setEditing(false);
      setRefInput("");
      setError(false);
    } catch {
      setError(true);
    }
  }

  if (!canEdit) {
    return task.blockerNote?.shortRef ? (
      <span className="flex items-center justify-center">
        <NoteRefBadge shortRef={task.blockerNote.shortRef} />
      </span>
    ) : null;
  }

  if (task.blockerNote) {
    return (
      <span
        className="flex items-center justify-center"
        title="Right-click to remove"
        onContextMenu={(e) => {
          e.preventDefault();
          onUpdateTask(task.id, { blockerNoteId: null });
        }}
      >
        {task.blockerNote.shortRef && <NoteRefBadge shortRef={task.blockerNote.shortRef} />}
      </span>
    );
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={refInput}
        onChange={(e) => setRefInput(e.target.value)}
        onBlur={attach}
        onKeyDown={(e) => e.key === "Enter" && attach()}
        placeholder="REF"
        className={`w-12 rounded border px-1 text-[11px] ${error ? "border-red-400" : "border-slate-300"}`}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title="Attach blocker note"
      className="text-red-500 hover:text-red-700"
    >
      <OctagonAlert size={13} />
    </button>
  );
}

// Flags a task shared between two users: "→ mel" on a task you delegated,
// "from ada" on one delegated to you.
// Small icon on tasks that were generated by a recurring series.
function RepeatMarker({ task }: { task: Task }) {
  if (!task.seriesId) return null;
  return (
    <Repeat
      size={12}
      aria-label="Repeating task"
      className="mr-1 inline align-[-1px] text-slate-400"
    />
  );
}

function DelegationMarker({ task, currentUserId }: { task: Task; currentUserId: string }) {
  if (task.ownerId === task.assigneeId) return null;
  const delegatedByMe = task.ownerId === currentUserId;
  return (
    <span
      title={
        delegatedByMe
          ? `Delegated to ${task.assignee.nickname}`
          : `Delegated to you by ${task.owner.nickname}`
      }
      className="mr-1 rounded bg-sky-100 px-1 py-0.5 text-[10px] font-medium text-sky-700"
    >
      {delegatedByMe ? `→ ${task.assignee.nickname}` : `from ${task.owner.nickname}`}
    </span>
  );
}

const DESCRIPTION_LONG_PRESS_MS = 500;

export function TasksColumn({
  activeDate,
  tasks,
  statuses,
  priorityGroups,
  projects,
  defaultProjectId,
  currentUserId,
  users,
  showCompleted,
  onShowCompletedChange,
  onAddTask,
  onImportList,
  onUpdateTask,
  onDeleteTask,
  onRenumberDay,
  onOpenUnfinishedTasksDialog,
  onOpenSearchTasksDialog,
  onOpenManageTasks,
  onOpenReport,
  onEditSeries,
  subBannerColor,
}: TasksColumnProps) {
  const { user } = useAuth();
  const [newDescription, setNewDescription] = useState("");
  const [adding, setAdding] = useState(false);
  // Project chosen in the phone's New Task editor; the desktop row has no picker.
  const [newProjectId, setNewProjectId] = useState<string | null>(null);
  const [newPriorityGroupId, setNewPriorityGroupId] = useState<string | null>(null);
  const [newPrtyOrdinal, setNewPrtyOrdinal] = useState<number | null>(null);
  const [moveDialogTarget, setMoveDialogTarget] = useState<"unfinished" | "selected" | null>(null);
  const [editingDescriptionId, setEditingDescriptionId] = useState<string | null>(null);
  const [openActionsMenuId, setOpenActionsMenuId] = useState<string | null>(null);
  const [movingTaskId, setMovingTaskId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [renumbering, setRenumbering] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  // Mobile: a row being dragged sideways to complete it (see swipe handlers).
  const [swipe, setSwipe] = useState<{ id: string; dx: number } | null>(null);
  const swipeStart = useRef<{ id: string; x: number; y: number; horizontal: boolean | null } | null>(null);
  // Mobile: long press on a description opens that task's context menu.
  const [contextMenuTaskId, setContextMenuTaskId] = useState<string | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  // The task whose checklist is covering the column, if any.
  const [listTaskId, setListTaskId] = useState<string | null>(null);

  const visibleTasks = tasks;
  const importInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);

  async function importFile(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const task = await onImportList(await file.text());
      // Opens the new list, so the result can be checked straight away.
      setListTaskId(task.id);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Couldn't import the list.");
    } finally {
      // Lets the same file be picked again after fixing it.
      input.value = "";
    }
  }

  async function downloadTemplate() {
    setImportError(null);
    try {
      await saveTextFile(LIST_TEMPLATE_NAME, LIST_TEMPLATE);
    } catch {
      setImportError("Couldn't save the template.");
    }
  }

  // Gone (and so closed) if the task leaves the day being viewed.
  const listTask = tasks.find((t) => t.id === listTaskId);

  function startDescriptionLongPress(taskId: string) {
    longPressFired.current = false;
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      // The browser's own long-press may already have selected text.
      window.getSelection()?.removeAllRanges();
      setContextMenuTaskId(taskId);
    }, DESCRIPTION_LONG_PRESS_MS);
  }

  function cancelDescriptionLongPress() {
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  }

  // One-step completion: the first "complete" status, or -- for a task that's
  // already complete -- back to the default (else first incomplete) status.
  async function toggleComplete(task: Task) {
    const target = task.status?.isComplete
      ? (statuses.find((s) => s.isDefault && !s.isComplete) ?? statuses.find((s) => !s.isComplete))
      : statuses.find((s) => s.isComplete);
    if (target) await onUpdateTask(task.id, { statusId: target.id });
  }

  const SWIPE_COMMIT_PX = 90;

  function onRowTouchStart(e: React.TouchEvent, task: Task) {
    if ((e.target as HTMLElement).closest("input, select, textarea, button, a")) return;
    const t = e.touches[0];
    swipeStart.current = { id: task.id, x: t.clientX, y: t.clientY, horizontal: null };
  }

  function onRowTouchMove(e: React.TouchEvent) {
    const start = swipeStart.current;
    if (!start) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (start.horizontal === null && Math.abs(dx) + Math.abs(dy) > 10) {
      start.horizontal = Math.abs(dx) > Math.abs(dy) * 1.5;
    }
    if (start.horizontal) setSwipe({ id: start.id, dx: Math.max(0, dx) });
  }

  function onRowTouchEnd(task: Task) {
    const start = swipeStart.current;
    swipeStart.current = null;
    const committed = start?.horizontal && swipe?.id === task.id && swipe.dx >= SWIPE_COMMIT_PX;
    setSwipe(null);
    if (committed) toggleComplete(task);
  }

  // Selection is scoped to whatever's currently on screen -- clear it when
  // the day changes so it can't silently apply to rows that are no longer
  // visible (tasks are already scoped to the Banner's project filter).
  useEffect(() => {
    setSelectedIds(new Set());
    setListTaskId(null);
  }, [activeDate]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedIds.size > 0 && selectedIds.size < visibleTasks.length;
    }
  }, [selectedIds, visibleTasks.length]);

  function startAdding() {
    const { priorityGroupId, prtyOrdinal } = computeDefaultTaskPriority(tasks, priorityGroups, user?.renumberInterval);
    setNewPriorityGroupId(priorityGroupId);
    setNewPrtyOrdinal(prtyOrdinal);
    setNewProjectId(defaultProjectId);
    setAdding(true);
  }

  // Ctrl/Cmd+T is reserved by the browser (new tab), so we use Alt/Option
  // instead -- the only reliable shortcuts a page can actually receive.
  // Checking e.code (not e.key) sidesteps the special characters macOS
  // produces for Option+letter combos. Shift+Cmd/Ctrl+T for "move to
  // tomorrow" is a deliberate exception -- it's what was asked for, though
  // note Chrome/Safari also bind it to "reopen closed tab" and may not let
  // a page intercept it at all.
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Task shortcuts shouldn't act on rows hidden under the checklist.
      if (listTaskId) return;
      if (e.shiftKey && (e.metaKey || e.ctrlKey) && e.code === "KeyT") {
        e.preventDefault();
        moveSelectedToTomorrow();
        return;
      }
      if (!e.altKey) return;
      if (e.code === "KeyT") {
        e.preventDefault();
        startAdding();
      } else if (e.code === "KeyM") {
        e.preventDefault();
        setMoveDialogTarget("unfinished");
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [tasks, priorityGroups, selectedIds, activeDate, listTaskId]);

  async function submitNewTask() {
    if (!newDescription.trim()) {
      setAdding(false);
      return;
    }
    await onAddTask(newDescription.trim());
    setNewDescription("");
    setAdding(false);
  }

  const unfinishedTasks = visibleTasks.filter((t) => !t.status?.isComplete);
  const selectedTasks = tasks.filter((t) => selectedIds.has(t.id));

  async function moveTasks(moves: TaskMove[]) {
    await Promise.all(
      moves.map(({ taskId, date }) => onUpdateTask(taskId, { datePlanned: date })),
    );
  }

  // Only the selected tasks this user owns -- any delegated to them stay put.
  const deletableSelectedTasks = selectedTasks.filter((t) => t.ownerId === currentUserId);

  async function bulkDelete() {
    await Promise.all(deletableSelectedTasks.map((t) => onDeleteTask(t.id)));
    setSelectedIds(new Set());
  }

  async function moveTaskToTomorrow(task: Task) {
    if (!confirmMoveIfComplete([task])) return;
    await onUpdateTask(task.id, { datePlanned: addDays(activeDate, 1) });
  }

  async function moveSelectedToTomorrow() {
    if (selectedTasks.length === 0) return;
    if (!confirmMoveIfComplete(selectedTasks)) return;
    const tomorrow = addDays(activeDate, 1);
    await moveTasks(selectedTasks.map((t) => ({ taskId: t.id, date: tomorrow })));
    setSelectedIds(new Set());
  }

  async function renumberDay() {
    setRenumbering(true);
    try {
      await onRenumberDay();
    } finally {
      setRenumbering(false);
    }
  }

  function toggleSelect(taskId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) =>
      prev.size === visibleTasks.length ? new Set() : new Set(visibleTasks.map((t) => t.id)),
    );
  }

  return (
    <section className="relative flex h-full min-h-0 flex-col">
      <ColumnHeader label="Tasks" color={subBannerColor}>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={onOpenSearchTasksDialog}
            title="Search Tasks"
            aria-label="Search Tasks"
            className={ICON_BUTTON_CLASS}
          >
            <Search size={16} />
          </button>
          <button
            type="button"
            onClick={onOpenUnfinishedTasksDialog}
            title="Unfinished Tasks"
            aria-label="Unfinished Tasks"
            className={ICON_BUTTON_CLASS}
          >
            <History size={16} />
          </button>
          <button
            type="button"
            onClick={onOpenReport}
            title="Task Report"
            aria-label="Task Report"
            className={ICON_BUTTON_CLASS}
          >
            <ClipboardList size={16} />
          </button>
          <button
            type="button"
            onClick={onOpenManageTasks}
            title="Manage Tasks"
            aria-label="Manage Tasks"
            className={ICON_BUTTON_CLASS}
          >
            <Download size={16} />
          </button>
          <button
            type="button"
            onClick={renumberDay}
            disabled={renumbering}
            title={
              renumbering
                ? "Renumbering..."
                : "Re-sort each priority group's incomplete tasks and compact their numbers, starting at 1"
            }
            aria-label="Renumber"
            className={ICON_BUTTON_CLASS}
          >
            <ListOrdered size={16} />
          </button>
          <button
            type="button"
            onClick={() => setMoveDialogTarget("unfinished")}
            title="Move unfinished tasks to another date"
            aria-label="Move unfinished"
            className={ICON_BUTTON_CLASS}
          >
            <ArrowLeftRight size={16} />
          </button>
          <ImportListMenu
            onImport={() => importInputRef.current?.click()}
            onDownloadTemplate={downloadTemplate}
          />
          <input
            ref={importInputRef}
            type="file"
            accept=".txt,text/plain"
            aria-label="List file"
            onChange={importFile}
            className="hidden"
          />
          <button type="button" onClick={startAdding} className={ADD_BUTTON_CLASS}>
            <ListTodo size={16} /> New Task
          </button>
        </div>
      </ColumnHeader>

      {importError && (
        <p role="alert" className="mb-2 px-2 text-sm text-red-600">
          {importError}
        </p>
      )}

      <div className="mb-2 flex items-center px-1">
        <label className="flex items-center gap-2 text-sm text-slate-500">
          <input
            type="checkbox"
            checked={showCompleted}
            onChange={(e) => onShowCompletedChange(e.target.checked)}
          />
          Show completed
        </label>
      </div>

      {!isMobile && selectedIds.size > 0 && (
        <div className="mb-2 flex items-center gap-2 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-sm text-indigo-800">
          <span>
            {selectedIds.size} task{selectedIds.size === 1 ? "" : "s"} selected
          </span>
          <TaskActionsMenu
            open={bulkMenuOpen}
            onToggle={() => setBulkMenuOpen((prev) => !prev)}
            onClose={() => setBulkMenuOpen(false)}
            onMoveToDate={() => setMoveDialogTarget("selected")}
            onMoveToTomorrow={moveSelectedToTomorrow}
            onBulkEdit={() => setBulkEditOpen(true)}
            onDelete={deletableSelectedTasks.length > 0 ? bulkDelete : undefined}
          />
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="ml-auto text-xs text-indigo-500 hover:text-indigo-700"
          >
            Clear selection
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto rounded border border-slate-200">
        <table className="w-full table-fixed text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
            <tr>
              {!isMobile && (
                <th className="w-6 px-1 py-1 text-center">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label="Select all tasks"
                    checked={visibleTasks.length > 0 && selectedIds.size === visibleTasks.length}
                    onChange={toggleSelectAll}
                  />
                </th>
              )}
              {!isMobile && <th className="w-7 px-0 py-1 text-center" aria-label="Complete" />}
              <th className="w-[35px] px-1 py-1 text-center">Sta</th>
              <th className="w-[34px] px-1 py-1 text-center">PG</th>
              <th className="w-[34px] px-1 py-1 text-center">PR</th>
              {!isMobile && <th className="w-[52px] px-1 py-1 text-center">PJ</th>}
              <th className="px-2 py-1">Description</th>
              {!isMobile && <th className="w-9 px-1 py-1 text-center">Blocker</th>}
              <th className="w-8 px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {adding && !isMobile && (
              <tr className="border-t border-slate-100">
                {!isMobile && <td className="px-1 py-1" />}
                {!isMobile && <td className="px-0 py-1" />}
                <td className="px-1 py-1" />
                <td className="px-1 py-1 text-center text-xs text-slate-400">
                  {priorityGroups.find((pg) => pg.id === newPriorityGroupId)?.prtyCode ?? "-"}
                </td>
                <td className="px-1 py-1 text-center text-xs text-slate-400">
                  {newPrtyOrdinal ?? "-"}
                </td>
                {!isMobile && <td className="px-1 py-1" />}
                <td className="px-2 py-1">
                  <input
                    autoFocus
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    onBlur={submitNewTask}
                    onKeyDown={(e) => e.key === "Enter" && submitNewTask()}
                    className="w-full rounded border border-slate-300 px-1 py-0.5"
                    placeholder="Task description"
                  />
                </td>
                {!isMobile && <td />}
                <td />
              </tr>
            )}
            {visibleTasks.map((task) => {
              const isOwner = task.ownerId === currentUserId;
              return (
                <tr
                  key={task.id}
                  className={`border-t border-slate-100 ${isMobile ? "[&>td]:!py-2.5" : ""}`}
                  onTouchStart={isMobile ? (e) => onRowTouchStart(e, task) : undefined}
                  onTouchMove={isMobile ? onRowTouchMove : undefined}
                  onTouchEnd={isMobile ? () => onRowTouchEnd(task) : undefined}
                  onTouchCancel={isMobile ? () => { swipeStart.current = null; setSwipe(null); } : undefined}
                  style={{
                    ...(task.project?.color
                      ? {
                          backgroundColor: withAlpha(task.project.color, "8c"),
                          color: readableTextOnTint(task.project.color, "8c"),
                        }
                      : {}),
                    // Swiping right slides the row and tints it green once
                    // it's far enough to count.
                    ...(swipe?.id === task.id
                      ? {
                          transform: `translateX(${swipe.dx}px)`,
                          backgroundColor:
                            swipe.dx >= SWIPE_COMMIT_PX ? "rgba(34,197,94,0.35)" : "rgba(34,197,94,0.12)",
                        }
                      : {}),
                  }}
                >
                  {!isMobile && (
                    <td className="px-1 py-1 text-center">
                      <input
                        type="checkbox"
                        aria-label={`Select ${task.description}`}
                        checked={selectedIds.has(task.id)}
                        onChange={() => toggleSelect(task.id)}
                      />
                    </td>
                  )}
                  {!isMobile && (
                    <td className="px-0 py-1 text-center">
                      <button
                        type="button"
                        aria-label={task.status?.isComplete ? "Mark not complete" : "Mark complete"}
                        title={task.status?.isComplete ? "Mark not complete" : "Mark complete"}
                        onClick={() => toggleComplete(task)}
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full border ${
                          task.status?.isComplete
                            ? "border-green-600 bg-green-600 text-white"
                            : "border-slate-300 text-transparent hover:border-green-600 hover:text-green-600"
                        }`}
                      >
                        <Check size={14} strokeWidth={3} />
                      </button>
                    </td>
                  )}
                  <td
                    className="px-1 py-1"
                    // Keep a long press on the status from selecting the cell.
                    style={isMobile ? { WebkitUserSelect: "none", userSelect: "none" } : undefined}
                  >
                    <StatusSelect
                      statuses={statuses}
                      value={task.statusId}
                      cycle={isMobile}
                      onChange={(statusId) => onUpdateTask(task.id, { statusId })}
                    />
                  </td>
                  <td className="px-1 py-1">
                    <select
                      value={task.priorityGroupId ?? NONE}
                      onChange={(e) =>
                        onUpdateTask(task.id, { priorityGroupId: e.target.value || null })
                      }
                      style={{ textAlignLast: "center" }}
                      className="w-full appearance-none rounded border border-slate-200 bg-white text-center text-xs"
                    >
                      <option value={NONE}>-</option>
                      {priorityGroups.map((pg) => (
                        <option key={pg.id} value={pg.id}>
                          {pg.prtyCode}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <input
                      // Uncontrolled (defaultValue only applies on mount), so
                      // when the server's value changes out from under us --
                      // Renumber, or another tab -- without this row's own
                      // onChange/onBlur causing it (e.g. Renumber touching
                      // many rows at once), the key forces a remount to pick
                      // up the new value instead of showing a stale one.
                      key={task.prtyOrdinal ?? "null"}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      defaultValue={task.prtyOrdinal ?? undefined}
                      onChange={(e) => {
                        e.currentTarget.value = e.currentTarget.value.replace(/[^0-9]/g, "");
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                        e.preventDefault();
                        const current = Number(e.currentTarget.value) || 0;
                        const next = e.key === "ArrowUp" ? current + 1 : Math.max(0, current - 1);
                        e.currentTarget.value = String(next);
                        onUpdateTask(task.id, { prtyOrdinal: next });
                      }}
                      onBlur={(e) =>
                        onUpdateTask(task.id, {
                          prtyOrdinal: e.target.value === "" ? null : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-slate-200 px-1 text-center"
                    />
                  </td>
                  {!isMobile && (
                    <td className="px-1 py-1">
                      {!isOwner ? (
                        // The owner's project, which isn't in this user's list.
                        <span
                          title={task.project?.name ?? undefined}
                          className={`block truncate text-center text-xs ${task.project?.color ? "text-inherit" : "text-slate-600"}`}
                        >
                          {task.project?.name ?? "-"}
                        </span>
                      ) : (
                        <select
                          value={task.projectId ?? NONE}
                          onChange={(e) =>
                            onUpdateTask(task.id, { projectId: e.target.value || null })
                          }
                          title={task.project?.name ?? undefined}
                          style={{ textAlignLast: "center" }}
                          className="w-full appearance-none rounded border border-slate-200 bg-white text-center text-xs"
                        >
                          <option value={NONE}>-</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                  )}
                  <td className="px-2 py-1">
                    {editingDescriptionId === task.id && !isMobile ? (
                      <textarea
                        autoFocus
                        defaultValue={task.description}
                        rows={3}
                        onBlur={(e) => {
                          onUpdateTask(task.id, { description: e.target.value });
                          setEditingDescriptionId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-full rounded border border-slate-300 p-1 text-sm"
                      />
                    ) : (
                      <div className="group relative">
                        <div
                          onClick={
                            isOwner
                              ? () => {
                                  // The tap that ends a long press already
                                  // opened the context menu.
                                  if (longPressFired.current) {
                                    longPressFired.current = false;
                                    return;
                                  }
                                  setEditingDescriptionId(task.id);
                                }
                              : undefined
                          }
                          {...(isMobile
                            ? {
                                onTouchStart: () => startDescriptionLongPress(task.id),
                                onTouchMove: cancelDescriptionLongPress,
                                onTouchEnd: (e: React.TouchEvent) => {
                                  cancelDescriptionLongPress();
                                  // Releasing after a long press would otherwise
                                  // synthesize a click onto the menu's overlay
                                  // (now under the finger) and dismiss it.
                                  if (longPressFired.current) e.preventDefault();
                                },
                                onTouchCancel: cancelDescriptionLongPress,
                                onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
                              }
                            : {})}
                          style={
                            isMobile
                              ? { WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" }
                              : undefined
                          }
                          className={`truncate rounded border border-transparent px-1 py-1 ${
                            task.project?.color ? "text-inherit" : "text-slate-800"
                          } ${
                            isOwner ? "cursor-text hover:border-slate-200" : ""
                          }`}
                        >
                          <RepeatMarker task={task} />
                          <DelegationMarker task={task} currentUserId={currentUserId} />
                          <NoteRefText text={task.description} />
                        </div>
                        {!isMobile && (
                          <div
                            role="tooltip"
                            className="pointer-events-none invisible absolute left-0 top-full z-20 mt-1 w-72 whitespace-pre-wrap rounded bg-slate-800 px-2 py-1.5 text-left text-xs normal-case text-slate-100 opacity-0 shadow-lg transition-opacity duration-100 group-hover:visible group-hover:opacity-100"
                          >
                            {task.description}
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  {!isMobile && (
                    <td className="px-1 py-1 text-center">
                      <BlockerNoteCell task={task} canEdit={isOwner} onUpdateTask={onUpdateTask} />
                    </td>
                  )}
                  <td className="px-2 py-1 text-right">
                    {isMobile ? (
                      isOwner && (
                        <button
                          type="button"
                          aria-label="Delete task"
                          onClick={() => onDeleteTask(task.id)}
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 size={16} />
                        </button>
                      )
                    ) : (
                      (() => {
                        const inMultiSelect = selectedIds.size > 1 && selectedIds.has(task.id);
                        return (
                          <TaskActionsMenu
                            open={openActionsMenuId === task.id}
                            onToggle={() =>
                              setOpenActionsMenuId((prev) => (prev === task.id ? null : task.id))
                            }
                            onClose={() => setOpenActionsMenuId(null)}
                            onMoveToDate={() =>
                              inMultiSelect ? setMoveDialogTarget("selected") : setMovingTaskId(task.id)
                            }
                            onMoveToTomorrow={() =>
                              inMultiSelect ? moveSelectedToTomorrow() : moveTaskToTomorrow(task)
                            }
                            onOpenList={inMultiSelect ? undefined : () => setListTaskId(task.id)}
                            onBulkEdit={inMultiSelect ? () => setBulkEditOpen(true) : undefined}
                            onEditSeries={
                              isOwner && !inMultiSelect && task.seriesId
                                ? () => onEditSeries(task.seriesId!)
                                : undefined
                            }
                            onDelete={
                              inMultiSelect
                                ? deletableSelectedTasks.length > 0
                                  ? bulkDelete
                                  : undefined
                                : isOwner
                                  ? () => onDeleteTask(task.id)
                                  : undefined
                            }
                            assign={
                              isOwner && !inMultiSelect && users.length > 1
                                ? {
                                    users,
                                    currentUserId,
                                    assigneeId: task.assigneeId,
                                    onAssign: (assigneeId) => onUpdateTask(task.id, { assigneeId }),
                                  }
                                : undefined
                            }
                            selectionCount={inMultiSelect ? selectedIds.size : undefined}
                          />
                        );
                      })()
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {moveDialogTarget && (
        <MoveTasksDialog
          title={moveDialogTarget === "unfinished" ? "Move Unfinished Tasks" : "Move Selected Tasks"}
          emptyMessage={
            moveDialogTarget === "unfinished"
              ? `No unfinished tasks on ${formatDisplay(activeDate)}.`
              : "No tasks selected."
          }
          initialDate={defaultMoveDate(activeDate)}
          sourceLabel={formatDisplay(activeDate)}
          tasks={moveDialogTarget === "unfinished" ? unfinishedTasks : selectedTasks}
          onMove={async (moves) => {
            await moveTasks(moves);
            if (moveDialogTarget === "selected") setSelectedIds(new Set());
          }}
          onClose={() => setMoveDialogTarget(null)}
        />
      )}

      {bulkEditOpen && selectedTasks.length > 0 && (
        <BulkEditDialog
          tasks={selectedTasks}
          statuses={statuses}
          projects={projects}
          users={users}
          currentUserId={currentUserId}
          onUpdateTask={onUpdateTask}
          onClose={() => setBulkEditOpen(false)}
        />
      )}

      {(() => {
        const movingTask = tasks.find((t) => t.id === movingTaskId);
        if (!movingTask) return null;
        return (
          <MoveTaskDateDialog
            task={movingTask}
            onMove={(date) => onUpdateTask(movingTask.id, { datePlanned: date })}
            onClose={() => setMovingTaskId(null)}
            confirmLabel={isMobile ? "OK" : "Move"}
          />
        );
      })()}

      {isMobile &&
        (() => {
          const contextTask = tasks.find((t) => t.id === contextMenuTaskId);
          if (!contextTask) return null;
          return (
            <TaskContextMenu
              task={contextTask}
              onMoveToDate={() => setMovingTaskId(contextTask.id)}
              onMoveToTomorrow={() => moveTaskToTomorrow(contextTask)}
              onOpenList={() => setListTaskId(contextTask.id)}
              onEditDescription={
                contextTask.ownerId === currentUserId ? () => setEditingDescriptionId(contextTask.id) : undefined
              }
              onEditSeries={
                contextTask.ownerId === currentUserId && contextTask.seriesId
                  ? () => onEditSeries(contextTask.seriesId!)
                  : undefined
              }
              onClose={() => setContextMenuTaskId(null)}
            />
          );
        })()}

      {listTask && (
        <ChecklistPane
          key={listTask.id}
          task={listTask}
          canEdit={listTask.ownerId === currentUserId}
          headerColor={subBannerColor}
          onClose={() => setListTaskId(null)}
        />
      )}

      {isMobile && adding && (
        <MobileTextEditor
          title="New Task"
          initialValue=""
          onSave={async (description) => {
            setAdding(false);
            if (description.trim()) await onAddTask(description.trim(), newProjectId);
          }}
          projects={projects}
          projectId={newProjectId}
          onProjectChange={setNewProjectId}
        />
      )}

      {isMobile &&
        (() => {
          const editingTask = tasks.find((t) => t.id === editingDescriptionId);
          if (!editingTask) return null;
          return (
            <MobileTextEditor
              title="Edit Description"
              initialValue={editingTask.description}
              onSave={(description) => {
                onUpdateTask(editingTask.id, { description });
                setEditingDescriptionId(null);
              }}
              projects={projects}
              projectId={editingTask.projectId}
              onProjectChange={(projectId) => onUpdateTask(editingTask.id, { projectId })}
            />
          );
        })()}
    </section>
  );
}
