import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Banner } from "../components/Banner";
import { ManageTasksDialog } from "../components/ManageTasksDialog";
import { UnfinishedTasksDialog } from "../components/UnfinishedTasksDialog";
import { NotesBrowserDialog } from "../components/NotesBrowserDialog";
import { PlannerPageDialog } from "../components/PlannerPageDialog";
import { TaskReportDialog } from "../components/TaskReportDialog";
import { SearchTasksDialog } from "../components/SearchTasksDialog";
import { TasksColumn } from "../components/TasksColumn";
import { NotesColumn } from "../components/NotesColumn";
import { ScheduleColumn } from "../components/ScheduleColumn";
import { SettingsDialog } from "../components/settings/SettingsDialog";
import { NoteDialog } from "../components/NoteDialog";
import { forgetCachedNoteRef } from "../lib/noteRefCache";
import { toLocalDateKey } from "../lib/date";
import { computeDefaultTaskPriority } from "../lib/taskDefaults";
import { sortTasks } from "../lib/taskSort";
import { useIsMobile } from "../lib/useIsMobile";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { ActiveBackgroundProvider } from "../context/ActiveBackgroundContext";
import { NoteRefOpenerProvider } from "../context/NoteRefOpenerContext";
import { withAlpha } from "../lib/color";
import type { Note, PriorityGroup, Project, Status, Task, UserSummary } from "../types";

// Fades a panel's background image out under a translucent white veil so
// text stays readable on top of it, in one background-image declaration
// instead of a separate overlay element.
function panelBackgroundStyle(imageUrl: string | null | undefined): CSSProperties {
  if (!imageUrl) return {};
  return {
    backgroundImage: `linear-gradient(rgba(248, 250, 252, 0.85), rgba(248, 250, 252, 0.85)), url(${imageUrl})`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

const SPLIT_STORAGE_KEY = "std_task_column_width";
const DEFAULT_SPLIT = 50;
const MIN_SPLIT = 20;
const MAX_SPLIT = 80;

function loadStoredSplit(): number {
  const raw = localStorage.getItem(SPLIT_STORAGE_KEY);
  if (raw === null) return DEFAULT_SPLIT;
  const stored = Number(raw);
  if (!Number.isFinite(stored)) return DEFAULT_SPLIT;
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, stored));
}

// Saved per user -- project ids are per-user too, so one person's filter
// would otherwise carry over to whoever signs in next in the same browser.
function contextProjectsStorageKey(userId: string | undefined): string {
  return `std_context_project_ids:${userId ?? ""}`;
}
// The unkeyed keys this replaced -- read once so an existing filter carries
// over, then dropped on the next save. MainPage also prunes any id that
// isn't one of the signed-in user's projects, so whoever picks them up
// can't end up filtering on someone else's.
const LEGACY_CONTEXT_PROJECTS_STORAGE_KEY = "std_context_project_ids";
const LEGACY_CONTEXT_PROJECT_STORAGE_KEY = "std_context_project_id";

function loadStoredContextProjectIds(userId: string | undefined): string[] {
  const raw =
    localStorage.getItem(contextProjectsStorageKey(userId)) ??
    localStorage.getItem(LEGACY_CONTEXT_PROJECTS_STORAGE_KEY);
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((id): id is string => typeof id === "string");
    } catch {
      // Fall through to "no filter" on a corrupted value.
    }
    return [];
  }
  const legacy = localStorage.getItem(LEGACY_CONTEXT_PROJECT_STORAGE_KEY);
  return legacy ? [legacy] : [];
}

const SHOW_SCHEDULE_STORAGE_KEY = "std_show_schedule";

function loadStoredShowSchedule(): boolean {
  return localStorage.getItem(SHOW_SCHEDULE_STORAGE_KEY) !== "false";
}

export function MainPage() {
  const { user } = useAuth();
  const [activeDate, setActiveDate] = useState(() => toLocalDateKey(new Date()));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [calendarRefresh, setCalendarRefresh] = useState(0);
  // Set when Settings is opened from a task's "Edit repeat" action.
  const [settingsSeriesId, setSettingsSeriesId] = useState<string | null>(null);
  const [manageTasksOpen, setManageTasksOpen] = useState(false);
  const [unfinishedTasksOpen, setUnfinishedTasksOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [allNotesOpen, setAllNotesOpen] = useState(false);
  // A note opened from an @REF link in the Tasks column -- likely written on
  // a different day, so it lives here rather than in NotesColumn's list.
  const [refNote, setRefNote] = useState<Note | null>(null);
  const [notesRefreshKey, setNotesRefreshKey] = useState(0);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [priorityGroups, setPriorityGroups] = useState<PriorityGroup[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  // Everyone a task can be delegated to (the signed-in user included).
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [showCompleted, setShowCompleted] = useState(true);
  const [contextProjectIds, setContextProjectIds] = useState(() => loadStoredContextProjectIds(user?.id));
  const [showSchedule, setShowSchedule] = useState(loadStoredShowSchedule);

  const [taskColumnWidth, setTaskColumnWidth] = useState(loadStoredSplit);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLElement>(null);

  const isMobile = useIsMobile();
  const [mobileTab, setMobileTab] = useState<"tasks" | "schedule" | "notes">("tasks");
  // Hiding Schedule while its mobile tab is active would otherwise leave the
  // user stranded on a tab with nothing to show -- derived at render instead
  // of corrected in an effect, so there's no extra render in between.
  const effectiveMobileTab = mobileTab === "schedule" && !showSchedule ? "tasks" : mobileTab;

  useEffect(() => {
    api.get<Status[]>("/statuses").then(setStatuses);
    api.get<PriorityGroup[]>("/priority-groups").then(setPriorityGroups);
    api.get<Project[]>("/projects").then((loaded) => {
      setProjects(loaded);
      setContextProjectIds((ids) => {
        const kept = ids.filter((id) => loaded.some((p) => p.id === id));
        return kept.length === ids.length ? ids : kept;
      });
    });
    api.get<UserSummary[]>("/users").then(setUsers);
  }, []);

  // Persisted so the Banner's project filter survives a refresh, the same
  // way the Tasks/Notes split width already does.
  useEffect(() => {
    localStorage.removeItem(LEGACY_CONTEXT_PROJECT_STORAGE_KEY);
    localStorage.removeItem(LEGACY_CONTEXT_PROJECTS_STORAGE_KEY);
    const key = contextProjectsStorageKey(user?.id);
    if (contextProjectIds.length > 0) {
      localStorage.setItem(key, JSON.stringify(contextProjectIds));
    } else {
      localStorage.removeItem(key);
    }
  }, [contextProjectIds, user?.id]);

  // The server accepts a comma-separated projectId list and matches any of
  // them. New tasks/notes default to the first selected project so they stay
  // visible under the current filter instead of vanishing as project-less.
  const projectFilterKey = contextProjectIds.join(",");
  const defaultProjectId = contextProjectIds[0] ?? null;
  // Task and note project pickers only offer the projects being filtered to --
  // anything else would move the item straight out of view.
  const pickableProjects =
    contextProjectIds.length > 0 ? projects.filter((p) => contextProjectIds.includes(p.id)) : projects;

  useEffect(() => {
    localStorage.setItem(SHOW_SCHEDULE_STORAGE_KEY, String(showSchedule));
  }, [showSchedule]);

  async function fetchTasks() {
    const projectParam = projectFilterKey ? `&projectId=${projectFilterKey}` : "";
    const fetched = await api.get<Task[]>(
      `/tasks?date=${activeDate}&includeCompleted=${showCompleted}${projectParam}`,
    );
    setTasks(fetched);
  }

  useEffect(() => {
    fetchTasks();
  }, [activeDate, showCompleted, projectFilterKey]);

  // Recurring tasks are created on demand: when the app opens, and again
  // when the local date rolls over (or the tab wakes up on a new day), so
  // there's no scheduled job on the server. A no-op until the day changes.
  const fetchTasksRef = useRef(fetchTasks);
  fetchTasksRef.current = fetchTasks;
  const lastSyncedDayRef = useRef("");
  useEffect(() => {
    async function syncRecurring() {
      const today = toLocalDateKey(new Date());
      if (today === lastSyncedDayRef.current) return;
      lastSyncedDayRef.current = today;
      try {
        const { created } = await api.post<{ created: number }>("/recurring-tasks/sync", { today });
        if (created > 0) fetchTasksRef.current();
      } catch {
        lastSyncedDayRef.current = ""; // try again next time
      }
    }
    syncRecurring();
    const id = window.setInterval(syncRecurring, 10 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") syncRecurring();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Dragging the Tasks/Notes divider. Position is derived straight from the
  // mouse event rather than component state, so there's no stale-closure risk
  // even though this listener is only attached once per drag.
  useEffect(() => {
    if (!isDraggingSplit) return;

    function handleMouseMove(e: MouseEvent) {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const percent = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, percent));
      setTaskColumnWidth(clamped);
      localStorage.setItem(SPLIT_STORAGE_KEY, String(clamped));
    }

    function handleMouseUp() {
      setIsDraggingSplit(false);
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDraggingSplit]);

  async function addTask(description: string, opts?: { projectId?: string | null }) {
    const { priorityGroupId, prtyOrdinal } = computeDefaultTaskPriority(tasks, priorityGroups, user?.renumberInterval);
    const task = await api.post<Task>("/tasks", {
      description,
      datePlanned: activeDate,
      priorityGroupId,
      prtyOrdinal,
      projectId: opts?.projectId !== undefined ? opts.projectId : defaultProjectId,
    });
    setTasks((prev) => sortTasks([...prev, task]));
    return task;
  }

  // A new task, with its checklist, from the text of an uploaded file.
  async function importList(text: string) {
    const { priorityGroupId, prtyOrdinal } = computeDefaultTaskPriority(tasks, priorityGroups, user?.renumberInterval);
    const task = await api.post<Task>("/tasks/import", {
      text,
      datePlanned: activeDate,
      priorityGroupId,
      prtyOrdinal,
      projectId: defaultProjectId,
    });
    setTasks((prev) => sortTasks([...prev, task]));
    return task;
  }

  async function updateTask(id: string, patch: Record<string, unknown>) {
    const updated = await api.patch<Task>(`/tasks/${id}`, patch);
    setTasks((prev) => {
      // If this edit moved the task off the day currently being viewed
      // (e.g. forwarding it to another date), drop it instead of leaving a
      // stale entry that no longer belongs in this list.
      if (updated.datePlanned.slice(0, 10) !== activeDate) {
        return prev.filter((t) => t.id !== id);
      }
      // Re-sort immediately so editing Sta/PG/PR visibly reorders the grid
      // instead of waiting for the next fetch to catch up.
      return sortTasks(prev.map((t) => (t.id === id ? updated : t)));
    });
  }

  async function deleteTask(id: string) {
    await api.delete(`/tasks/${id}`);
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }

  // Same compaction a move triggers automatically, run on demand for the
  // day currently in view. The endpoint doesn't echo back which tasks
  // changed, so a plain refetch is simpler than trying to patch ordinals
  // into local state.
  async function renumberDay() {
    await api.post(`/tasks/renumber`, { date: activeDate });
    await fetchTasks();
  }

  // Fetched fresh rather than through NoteRefBadge's preview cache, since
  // the dialog is where the note gets edited.
  async function openNoteRef(shortRef: string): Promise<boolean> {
    try {
      setRefNote(await api.get<Note>(`/notes/by-ref/${encodeURIComponent(shortRef)}`));
      return true;
    } catch {
      return false;
    }
  }

  async function updateRefNote(id: string, patch: Record<string, unknown>) {
    const updated = await api.patch<Note>(`/notes/${id}`, patch);
    if (updated.shortRef) forgetCachedNoteRef(updated.shortRef);
    setRefNote(updated);
    setNotesRefreshKey((k) => k + 1);
  }

  async function deleteRefNote(id: string) {
    await api.delete(`/notes/${id}`);
    if (refNote?.shortRef) forgetCachedNoteRef(refNote.shortRef);
    setNotesRefreshKey((k) => k + 1);
    // A task's blocker note may have just been deleted out from under it.
    await fetchTasks();
  }

  const tasksColumn = (
    <NoteRefOpenerProvider value={openNoteRef}>
      <TasksColumn
        activeDate={activeDate}
        tasks={tasks}
        statuses={statuses}
        priorityGroups={priorityGroups}
        projects={pickableProjects}
        currentUserId={user?.id ?? ""}
        users={users}
        showCompleted={showCompleted}
        onShowCompletedChange={setShowCompleted}
        onAddTask={(description, projectId) => addTask(description, { projectId })}
        defaultProjectId={defaultProjectId}
        onImportList={importList}
        onUpdateTask={updateTask}
        onDeleteTask={deleteTask}
        onRenumberDay={renumberDay}
        onOpenUnfinishedTasksDialog={() => setUnfinishedTasksOpen(true)}
        onOpenSearchTasksDialog={() => setSearchOpen(true)}
        onOpenManageTasks={() => setManageTasksOpen(true)}
        onOpenReport={() => setReportOpen(true)}
        onEditSeries={(seriesId) => {
          setSettingsSeriesId(seriesId);
          setSettingsOpen(true);
        }}
        subBannerColor={user?.themeSubBannerColor}
      />
    </NoteRefOpenerProvider>
  );

  const scheduleColumn = (
    <ScheduleColumn
      activeDate={activeDate}
      projects={projects}
      subBannerColor={user?.themeSubBannerColor}
      refreshKey={calendarRefresh}
    />
  );

  // The Tasks/Notes split stays user-resizable (see taskColumnWidth above);
  // Schedule is carved out of the Tasks side at a fixed 70/30 ratio rather
  // than adding a second draggable divider -- meeting titles are short, so
  // Schedule doesn't need as much width as the Tasks grid does. Toggled off
  // entirely, Tasks reclaims the full width.
  const tasksAndSchedule = showSchedule ? (
    <div className="flex h-full min-h-0 gap-2">
      <div className="min-h-0 w-[70%] overflow-hidden">{tasksColumn}</div>
      <div className="min-h-0 w-[30%] overflow-hidden border-l border-slate-200 pl-2">
        {scheduleColumn}
      </div>
    </div>
  ) : (
    tasksColumn
  );

  const notesColumn = (
    <NotesColumn
      activeDate={activeDate}
      projects={pickableProjects}
      projectFilterKey={projectFilterKey}
      defaultProjectId={defaultProjectId}
      refreshKey={notesRefreshKey}
      onTasksAdded={fetchTasks}
      onOpenAllNotes={() => setAllNotesOpen(true)}
      subBannerColor={user?.themeSubBannerColor}
    />
  );

  // Selecting a single project in the Banner tints the whole app with that
  // project's color, taking over from the user's theme background color
  // while it's active -- a strong visual cue for which project is in focus.
  // With several selected there's no one color to pick, so the theme stays.
  const contextProjectColor =
    contextProjectIds.length === 1
      ? projects.find((p) => p.id === contextProjectIds[0])?.color
      : undefined;
  const backgroundColor = contextProjectColor
    ? withAlpha(contextProjectColor, "33")
    : user?.themeBackgroundColor;

  return (
    <ActiveBackgroundProvider color={backgroundColor}>
      <div
        className="flex h-dvh flex-col bg-slate-50"
        style={backgroundColor ? { backgroundColor } : undefined}
      >
        <Banner
          activeDate={activeDate}
          onDateChange={setActiveDate}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenPlannerPage={() => setPlannerOpen(true)}
          showSchedule={showSchedule}
          onShowScheduleChange={setShowSchedule}
          projects={projects}
          contextProjectIds={contextProjectIds}
          onContextProjectIdsChange={setContextProjectIds}
          compact={isMobile}
        />

        {isMobile ? (
          <>
            <div className="flex border-b border-slate-200 bg-white">
              {(["tasks", "schedule", "notes"] as const)
                .filter((tab) => tab !== "schedule" || showSchedule)
                .map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setMobileTab(tab)}
                  className={`flex-1 py-2 text-sm font-medium capitalize ${
                    effectiveMobileTab === tab
                      ? "border-b-2 border-indigo-600 text-indigo-700"
                      : "text-slate-500"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <main
              className="min-h-0 flex-1 overflow-hidden p-3"
              style={panelBackgroundStyle(
                effectiveMobileTab === "notes" ? user?.themeRightImage : user?.themeLeftImage,
              )}
            >
              {effectiveMobileTab === "tasks" && tasksColumn}
              {effectiveMobileTab === "schedule" && scheduleColumn}
              {effectiveMobileTab === "notes" && notesColumn}
            </main>
          </>
        ) : (
          <main
            ref={splitContainerRef}
            className={`flex min-h-0 flex-1 overflow-hidden p-4 ${isDraggingSplit ? "select-none" : ""}`}
          >
            <div
              style={{ width: `${taskColumnWidth}%`, ...panelBackgroundStyle(user?.themeLeftImage) }}
              className="min-h-0 overflow-hidden pr-2"
            >
              {tasksAndSchedule}
            </div>

            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize Tasks and Notes columns"
              onMouseDown={() => setIsDraggingSplit(true)}
              className="w-1 shrink-0 cursor-col-resize self-stretch rounded bg-slate-200 hover:bg-indigo-300 active:bg-indigo-400"
            />

            <div
              style={{
                width: `${100 - taskColumnWidth}%`,
                ...panelBackgroundStyle(user?.themeRightImage),
              }}
              className="min-h-0 overflow-hidden pl-2"
            >
              {notesColumn}
            </div>
          </main>
        )}

        {settingsOpen && (
          <SettingsDialog
            onClose={() => {
              setSettingsOpen(false);
              setSettingsSeriesId(null);
            }}
            onCalendarChanged={() => setCalendarRefresh((n) => n + 1)}
            onTasksChanged={fetchTasks}
            initialTab={settingsSeriesId ? "recurring" : undefined}
            initialSeriesId={settingsSeriesId}
          />
        )}
        {manageTasksOpen && (
          <ManageTasksDialog
            projects={projects}
            onUpdateTask={updateTask}
            onClose={() => setManageTasksOpen(false)}
          />
        )}
        {unfinishedTasksOpen && (
          <UnfinishedTasksDialog
            activeDate={activeDate}
            projects={projects}
            onUpdateTask={updateTask}
            onClose={() => setUnfinishedTasksOpen(false)}
          />
        )}
        {refNote && (
          <NoteDialog
            key={refNote.id}
            note={refNote}
            projects={projects}
            isOwner={refNote.ownerId === user?.id}
            startEditing={false}
            onUpdateNote={updateRefNote}
            onDeleteNote={deleteRefNote}
            onTasksAdded={fetchTasks}
            onClose={() => setRefNote(null)}
          />
        )}
        {allNotesOpen && (
          <NotesBrowserDialog
            projects={pickableProjects}
            onNotesChanged={() => setNotesRefreshKey((k) => k + 1)}
            onTasksAdded={fetchTasks}
            onClose={() => setAllNotesOpen(false)}
          />
        )}
        {plannerOpen && <PlannerPageDialog initialDate={activeDate} onClose={() => setPlannerOpen(false)} />}
        {reportOpen && <TaskReportDialog projects={projects} onClose={() => setReportOpen(false)} />}
        {searchOpen && (
          <SearchTasksDialog
            projects={projects}
            onGoToDate={setActiveDate}
            onClose={() => setSearchOpen(false)}
          />
        )}
      </div>
    </ActiveBackgroundProvider>
  );
}
