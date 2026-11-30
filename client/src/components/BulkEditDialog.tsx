import { useState } from "react";
import { Modal } from "./Modal";
import type { Project, Status, Task, UserSummary } from "../types";

// Sentinels for a <select>: KEEP leaves the field alone, CLEAR sets it to null.
const KEEP = "__keep__";
const CLEAR = "__clear__";

interface BulkEditDialogProps {
  tasks: Task[];
  statuses: Status[];
  projects: Project[];
  users: UserSummary[];
  currentUserId: string;
  onUpdateTask: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}

// Edits the fields that make sense to share across many tasks. Description,
// priority group and priority are deliberately absent -- they identify an
// individual task. (Date has its own "Move to date" action.)
export function BulkEditDialog({
  tasks,
  statuses,
  projects,
  users,
  currentUserId,
  onUpdateTask,
  onClose,
}: BulkEditDialogProps) {
  const [statusId, setStatusId] = useState(KEEP);
  const [projectId, setProjectId] = useState(KEEP);
  const [assigneeId, setAssigneeId] = useState(KEEP);
  const [blocker, setBlocker] = useState(KEEP);
  const [saving, setSaving] = useState(false);

  // A task delegated to this user lets them change its status and nothing
  // else (the server enforces it), so owner-only fields skip those tasks.
  const ownedTasks = tasks.filter((t) => t.ownerId === currentUserId);
  const skipped = tasks.length - ownedTasks.length;
  const ownerOnlyChanged = projectId !== KEEP || assigneeId !== KEEP || blocker !== KEEP;
  const anyChange = statusId !== KEEP || ownerOnlyChanged;

  async function handleApply() {
    setSaving(true);
    try {
      await Promise.all(
        tasks.map((task) => {
          const patch: Record<string, unknown> = {};
          if (statusId !== KEEP) patch.statusId = statusId;
          if (task.ownerId === currentUserId) {
            if (projectId !== KEEP) patch.projectId = projectId === CLEAR ? null : projectId;
            if (assigneeId !== KEEP) patch.assigneeId = assigneeId;
            if (blocker === CLEAR) patch.blockerNoteId = null;
          }
          return Object.keys(patch).length > 0 ? onUpdateTask(task.id, patch) : Promise.resolve();
        }),
      );
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const selectClass = "w-full rounded border border-slate-300 px-2 py-1 text-sm";
  const labelClass = "mb-1 block text-sm font-medium text-slate-600";

  return (
    <Modal title={`Bulk edit (${tasks.length} tasks)`} onClose={onClose} maxWidthClassName="max-w-md">
      <div className="space-y-3">
        <div>
          <label className={labelClass} htmlFor="bulk-status">Status</label>
          <select id="bulk-status" value={statusId} onChange={(e) => setStatusId(e.target.value)} className={selectClass}>
            <option value={KEEP}>— No change —</option>
            {statuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.description ? `${s.statusCode} — ${s.description}` : s.statusCode}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="bulk-project">Project</label>
          <select id="bulk-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={selectClass}>
            <option value={KEEP}>— No change —</option>
            <option value={CLEAR}>(No project)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="bulk-assignee">Assign to</label>
          <select id="bulk-assignee" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className={selectClass}>
            <option value={KEEP}>— No change —</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.id === currentUserId ? "Me" : u.nickname}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="bulk-blocker">Blocker</label>
          <select id="bulk-blocker" value={blocker} onChange={(e) => setBlocker(e.target.value)} className={selectClass}>
            <option value={KEEP}>— No change —</option>
            <option value={CLEAR}>Clear blocker</option>
          </select>
        </div>
        {skipped > 0 && ownerOnlyChanged && (
          <p className="text-xs text-amber-700">
            {skipped} selected task{skipped === 1 ? " was" : "s were"} delegated to you, so project,
            assignee and blocker changes will skip {skipped === 1 ? "it" : "them"}.
          </p>
        )}
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">
          Cancel
        </button>
        <button
          type="button"
          onClick={handleApply}
          disabled={saving || !anyChange}
          className="rounded bg-indigo-600 px-3 py-1.5 text-sm text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {saving ? "Applying..." : "Apply"}
        </button>
      </div>
    </Modal>
  );
}
