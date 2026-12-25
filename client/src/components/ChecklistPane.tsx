import { useEffect, useRef, useState } from "react";
import { GripVertical, RefreshCw, Share2, X } from "lucide-react";
import { api } from "../lib/api";
import { ConfirmDeleteButton } from "./ConfirmDeleteButton";
import { ShareListPanel } from "./ShareListPanel";
import { ADD_BUTTON_CLASS, ColumnHeader, ICON_BUTTON_CLASS } from "./ColumnHeader";
import type { ChecklistItem, Task } from "../types";

interface ChecklistPaneProps {
  task: Task;
  // Adding, editing, deleting and rearranging are the owner's; an assignee can only check items off.
  canEdit: boolean;
  headerColor: string | null | undefined;
  onClose: () => void;
}

// A task's checklist, laid over the whole Tasks column (the parent must be
// positioned). Closing it just removes the overlay, so the task list
// underneath comes back exactly as it was, scroll position included.
export function ChecklistPane({ task, canEdit, headerColor, onClose }: ChecklistPaneProps) {
  const [items, setItems] = useState<ChecklistItem[] | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/tasks/${task.id}/checklist`;
  const [sharing, setSharing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // The item whose text is being edited, and the text so far.
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  // The row being dragged by its handle, if any.
  const [dragId, setDragId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // The order when the drag began and as it stands now.
  const drag = useRef<{ before: ChecklistItem[]; now: ChecklistItem[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<ChecklistItem[]>(url)
      .then((loaded) => !cancelled && setItems(loaded))
      .catch(() => !cancelled && setError("Couldn't load the list."));
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  function startDrag(e: React.PointerEvent, id: string) {
    if (!items || e.button !== 0) return;
    e.preventDefault();
    drag.current = { before: items, now: items };
    setDragId(id);
  }

  // Pointer events rather than HTML drag and drop, which phones handle
  // poorly. Listens on the window because reordering moves the dragged row in
  // the DOM, which would drop a capture held by its handle.
  useEffect(() => {
    if (!dragId) return;
    let pointerY: number | null = null;
    let frame = 0;

    // Slots the dragged row in after every row whose middle is above the pointer.
    function place() {
      const list = listRef.current;
      const state = drag.current;
      if (!list || !state || pointerY === null) return;
      const rows = [...list.querySelectorAll<HTMLElement>("li[data-item-id]")];
      const index = rows.filter((row) => {
        if (row.dataset.itemId === dragId) return false;
        const box = row.getBoundingClientRect();
        return box.top + box.height / 2 < pointerY!;
      }).length;
      const from = state.now.findIndex((i) => i.id === dragId);
      if (from < 0 || from === index) return;
      const next = state.now.filter((i) => i.id !== dragId);
      next.splice(index, 0, state.now[from]);
      state.now = next;
      setItems(next);
    }

    // Keeps a long list scrolling while the pointer rests near its edge.
    function autoScroll() {
      const list = listRef.current;
      if (list && pointerY !== null) {
        const box = list.getBoundingClientRect();
        const step = pointerY < box.top + 40 ? -6 : pointerY > box.bottom - 40 ? 6 : 0;
        if (step) {
          list.scrollTop += step;
          place();
        }
      }
      frame = requestAnimationFrame(autoScroll);
    }

    function move(e: PointerEvent) {
      pointerY = e.clientY;
      place();
    }

    function drop() {
      const state = drag.current;
      drag.current = null;
      setDragId(null);
      if (!state || state.now.every((item, i) => item.id === state.before[i]?.id)) return;
      setError(null);
      api.put(`${url}/order`, { ids: state.now.map((i) => i.id) }).catch(async () => {
        setError("Couldn't save the new order.");
        // Show what the server actually has, which may have changed elsewhere.
        setItems(await api.get<ChecklistItem[]>(url).catch(() => state.before));
      });
    }

    // The browser took the gesture over: put things back.
    function cancel() {
      if (drag.current) setItems(drag.current.before);
      drag.current = null;
      setDragId(null);
    }

    frame = requestAnimationFrame(autoScroll);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", cancel);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [dragId, url]);

  // Alexa and people with a share link change the list behind our back.
  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      setItems(await api.get<ChecklistItem[]>(url));
    } catch {
      setError("Couldn't load the list.");
    } finally {
      setRefreshing(false);
    }
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label || saving) return;
    setSaving(true);
    setError(null);
    try {
      const item = await api.post<ChecklistItem>(url, { label });
      setItems((prev) => [...(prev ?? []), item]);
      setNewLabel("");
    } catch {
      setError("Couldn't add the item.");
    } finally {
      setSaving(false);
    }
  }

  // Ticks immediately rather than waiting on the network, and puts the box
  // back if the save fails.
  async function toggle(item: ChecklistItem) {
    const setDone = (isDone: boolean) =>
      setItems((prev) => prev?.map((i) => (i.id === item.id ? { ...i, isDone } : i)) ?? prev);
    setDone(!item.isDone);
    setError(null);
    try {
      await api.patch(`${url}/${item.id}`, { isDone: !item.isDone });
    } catch {
      setDone(item.isDone);
      setError("Couldn't save that change.");
    }
  }

  async function saveEdit() {
    if (!editing) return;
    const item = items?.find((i) => i.id === editing.id);
    const label = editing.label.trim();
    setEditing(null);
    // Clearing the text leaves the item as it was; deleting has its own button.
    if (!item || !label || label === item.label) return;
    const setLabel = (value: string) =>
      setItems((prev) => prev?.map((i) => (i.id === item.id ? { ...i, label: value } : i)) ?? prev);
    setLabel(label);
    setError(null);
    try {
      await api.patch(`${url}/${item.id}`, { label });
    } catch {
      setLabel(item.label);
      setError("Couldn't save that change.");
    }
  }

  async function remove(item: ChecklistItem) {
    setError(null);
    try {
      await api.delete(`${url}/${item.id}`);
      setItems((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
    } catch {
      setError("Couldn't delete the item.");
    }
  }

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-white">
      <ColumnHeader label="List" color={headerColor}>
        <div className="flex gap-1">
          <button type="button" onClick={refresh} disabled={refreshing} aria-label="Refresh list" title="Refresh list" className={ICON_BUTTON_CLASS}>
            <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          </button>
          {canEdit && (
            <button type="button" onClick={() => setSharing(true)} aria-label="Share list" title="Share list" className={ICON_BUTTON_CLASS}>
              <Share2 size={16} />
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="Close list" title="Close list" className={ICON_BUTTON_CLASS}>
            <X size={16} />
          </button>
        </div>
      </ColumnHeader>
      <p className="mb-2 line-clamp-2 px-2 text-sm font-medium text-slate-700">{task.description}</p>

      {sharing && <ShareListPanel taskId={task.id} onDone={() => setSharing(false)} />}

      {canEdit && (
        <form onSubmit={addItem} className="mb-2 flex gap-2 px-2">
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="New item"
            aria-label="New item"
            // 16px on phones, so iOS doesn't zoom the page on focus.
            className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-base md:text-sm"
          />
          <button type="submit" disabled={saving} className={ADD_BUTTON_CLASS}>
            Add
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="mb-2 px-2 text-sm text-red-600">
          {error}
        </p>
      )}

      <ul ref={listRef} className={`min-h-0 flex-1 overflow-y-auto px-2 ${dragId ? "select-none" : ""}`}>
        {items === null && !error && <li className="py-2 text-sm text-slate-400">Loading...</li>}
        {items?.length === 0 && <li className="py-2 text-sm text-slate-400">No items yet.</li>}
        {items?.map((item) => (
          <li
            key={item.id}
            data-item-id={item.id}
            className={`flex items-center gap-2 border-t border-slate-100 ${dragId === item.id ? "bg-indigo-50 shadow-md" : ""}`}
          >
            {canEdit && (
              <button
                type="button"
                aria-label={`Move ${item.label}`}
                title="Drag to move"
                onPointerDown={(e) => startDrag(e, item.id)}
                onContextMenu={(e) => e.preventDefault()}
                // No touch scrolling from the handle, so a finger drags the row.
                style={{ touchAction: "none", WebkitTouchCallout: "none" }}
                className="shrink-0 cursor-grab select-none px-1 py-2.5 text-slate-400 active:cursor-grabbing"
              >
                <GripVertical size={18} />
              </button>
            )}
            {/* Only the box (and the padding around it) checks the item off. */}
            <label className="flex shrink-0 cursor-pointer items-center py-2.5 pr-2">
              <input
                type="checkbox"
                checked={item.isDone}
                onChange={() => toggle(item)}
                aria-label={`Done: ${item.label}`}
                className="h-5 w-5"
              />
            </label>
            {editing?.id === item.id ? (
              <input
                autoFocus
                value={editing.label}
                onChange={(e) => setEditing({ id: item.id, label: e.target.value })}
                onBlur={saveEdit}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveEdit();
                  if (e.key === "Escape") {
                    // Cancels the edit without also closing the list.
                    e.stopPropagation();
                    setEditing(null);
                  }
                }}
                aria-label="Edit item"
                className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-base md:text-sm"
              />
            ) : (
              <span
                onClick={canEdit ? () => setEditing({ id: item.id, label: item.label }) : undefined}
                className={`min-w-0 flex-1 break-words py-2.5 text-sm ${canEdit ? "cursor-text" : ""} ${
                  item.isDone ? "text-slate-400 line-through" : "text-slate-800"
                }`}
              >
                {item.label}
              </span>
            )}
            {canEdit && <ConfirmDeleteButton label={`Delete ${item.label}`} iconSize={16} onConfirm={() => remove(item)} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
