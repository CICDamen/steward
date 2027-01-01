import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { type Dropped, DropHint, useDrop } from "../drop.js";
import { CalendarIcon, CheckIcon, MoreIcon, PlusIcon } from "../icons.js";
import { navigate } from "../links.js";
import {
  blocksProblemText,
  GONE_LABEL,
  atlasSyncText,
  PRIORITY_LABEL,
  STATUS_LABEL,
  type TaskFilters,
  choosableProjects,
  dueText,
  emptyDraft,
  filterQuery,
  groupByWhen,
  groupTasks,
  labelsOf,
  minutesText,
  parseFilters,
  pasteForCapture,
  plannedText,
  taskErrorText,
} from "../tasks.js";
import { LargeTitle } from "../topbar.js";
import type { AtlasStatus, Label, PlannedTime, Project, Task, TimeBlockStatus } from "../types.js";
import { BookTime } from "./BookTime.js";
import { CaptureDialog } from "./Capture.js";
import { TaskForm } from "./TaskForm.js";
import { TaskManage } from "./TaskManage.js";
import { Select, type SelectOption } from "./Select.js";
import { Skeleton } from "./Skeleton.js";

/** How long the tick and slide-away play before a finished task is saved. */
const FINISH_MS = 420;
/** How far a row is swiped before letting go acts. */
const SWIPE_PX = 80;

/**
 * Swiping a row on a touch screen: it follows the finger sideways, and letting go past SWIPE_PX
 * runs the action for that side. A vertical move is left to the page's scroll. The tap that ends
 * a swipe is swallowed, so it doesn't also open the task.
 */
function useSwipe(onRight: () => void, onLeft: (() => void) | null) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; active: boolean } | null>(null);
  // The click a browser may send after a swipe; not every browser sends one, so it expires.
  const swallowUntil = useRef(0);
  const end = (act: boolean) => {
    const s = start.current;
    start.current = null;
    if (!s?.active) return;
    swallowUntil.current = performance.now() + 400;
    if (act && dx > SWIPE_PX) {
      // Finishing: the row fades out where it is, over its green layer; back in place if it stays.
      onRight();
      setTimeout(() => setDx(0), 1000);
      return;
    }
    setDx(0);
    if (act && dx < -SWIPE_PX && onLeft) onLeft();
  };
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "touch") return;
      start.current = { x: e.clientX, y: e.clientY, active: false };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (!s) return;
      const mx = e.clientX - s.x;
      if (!s.active) {
        if (Math.abs(mx) < 10) return;
        if (Math.abs(e.clientY - s.y) > Math.abs(mx)) {
          start.current = null;
          return;
        }
        s.active = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      // Past the threshold the row moves at a third of the finger's pace, so it feels held.
      const clamp = (v: number) => (Math.abs(v) <= SWIPE_PX ? v : Math.sign(v) * (SWIPE_PX + (Math.abs(v) - SWIPE_PX) / 3));
      setDx(clamp(onLeft ? mx : Math.max(0, mx)));
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onClickCapture: (e: React.MouseEvent) => {
      if (performance.now() > swallowUntil.current) return;
      swallowUntil.current = 0;
      e.stopPropagation();
      e.preventDefault();
    },
  };
  return { dx, handlers };
}

function TaskItem({
  task,
  today,
  labels,
  project,
  planned,
  fresh = false,
  onToggle,
  onOpen,
  onBook,
}: {
  task: Task;
  /** Just added from the box: slides in, lit for a moment, and scrolls into view. */
  fresh?: boolean;
  today: string;
  labels: Label[];
  /** Named on the row when the list isn't grouped by project. */
  project: string | undefined;
  planned: PlannedTime | undefined;
  onToggle: () => void;
  onOpen: () => void;
  onBook: () => void;
}) {
  const done = task.status === "done";
  const due = task.dueDate ? dueText(task.dueDate, today) : null;
  const plan = plannedText(done ? undefined : planned, today);
  // Finishing ticks the box and slides the row away before the list drops it.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    // Back in place if the list still has it a while later, say because saving failed.
    const t = setTimeout(() => setLeaving(false), 5000);
    return () => clearTimeout(t);
  }, [leaving]);
  useEffect(() => setLeaving(false), [task.status]);
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (fresh) row.current?.scrollIntoView?.({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [fresh]);
  const finish = () => {
    if (leaving) return;
    if (done) return onToggle();
    setLeaving(true);
    setTimeout(onToggle, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : FINISH_MS);
  };
  // Swipe right to finish (or reopen), left to book time. The buttons stay for mouse and keyboard.
  const swipe = useSwipe(finish, done ? null : onBook);
  const side = swipe.dx > 0 ? "finish" : swipe.dx < 0 ? "book" : null;
  return (
    <li ref={row} className={`task${leaving ? " leaving" : fresh ? " fresh" : ""}`} {...swipe.handlers}>
      {side && (
        <div className={`task-swipe ${side}${Math.abs(swipe.dx) > SWIPE_PX ? " armed" : ""}`} aria-hidden="true">
          {side === "finish" ? <CheckIcon /> : <CalendarIcon />}
        </div>
      )}
      <div className="task-body" style={swipe.dx ? { transform: `translateX(${swipe.dx}px)`, transition: "none" } : undefined}>
        <button type="button" className={`task-check${done || leaving ? " done" : ""}`} aria-label={`${done ? "Reopen" : "Finish"} ${task.title}`} onClick={finish}>
          <span>
            <CheckIcon />
          </span>
        </button>
        <button type="button" className="task-open" onClick={onOpen}>
          <span className="task-title">{task.title}</span>
          <span className="task-meta">
            {project && <span>{project}</span>}
            {task.atlas?.state === "not_synced" && <span className="overdue">Not synced</span>}
            {task.atlas?.state === "gone" && <span className="overdue">{GONE_LABEL}</span>}
            {task.status === "in_progress" && <span>In progress</span>}
            {due && <span className={due.overdue && !done ? "overdue" : undefined}>{done ? `Due ${task.dueDate}` : due.text}</span>}
            {task.priority && <span>{PRIORITY_LABEL[task.priority]}</span>}
            {task.estimateMinutes !== null && <span>{minutesText(task.estimateMinutes)}</span>}
            {plan.time && <span className="planned">{plan.time}</span>}
            {plan.note && <span className="overdue">{plan.note}</span>}
            {labelsOf(task.labelIds, labels).map((l) => (
              <span key={l.id} className="label-chip" data-color={l.color}>
                <span className="label-dot" data-color={l.color} />
                {l.name}
              </span>
            ))}
          </span>
        </button>
        {!done && (
          <button type="button" className="icon-btn task-book" aria-label={`Book time for ${task.title}`} title="Book time" onClick={onBook}>
            <CalendarIcon />
          </button>
        )}
      </div>
    </li>
  );
}

/** The list, grouped by when tasks are due or by project. */
export function TaskGroups({
  tasks,
  today,
  projects,
  labels,
  filtered,
  byProject = false,
  timeBlocks = null,
  freshId = null,
  onToggle,
  onOpen,
  onBook,
}: {
  tasks: Task[];
  today: string;
  projects: Project[];
  labels: Label[];
  filtered: boolean;
  byProject?: boolean;
  timeBlocks?: TimeBlockStatus;
  freshId?: string | null;
  onToggle: (t: Task) => void;
  onOpen: (t: Task) => void;
  onBook: (t: Task) => void;
}) {
  const groups = byProject ? groupTasks(tasks, projects) : groupByWhen(tasks, today);
  const projectName = (t: Task) => (byProject ? undefined : projects.find((p) => p.id === t.projectId)?.name);
  if (groups.length === 0)
    return (
      <div className="empty-state">
        <span className="empty-icon">
          <CheckIcon />
        </span>
        <p>{filtered ? "No tasks match these filters." : "No open tasks."}</p>
        {!filtered && <p className="muted">Paste notes or a screenshot here to make some.</p>}
      </div>
    );
  return (
    <div className="task-groups">
      {groups.map((g) => (
        <section key={g.key} className="brief-section">
          <h3>
            {g.name} <span className="brief-count">{g.tasks.length}</span>
          </h3>
          <ul className="task-list">
            {g.tasks.map((t) => (
              <TaskItem key={t.id} task={t} today={today} labels={labels} project={projectName(t)} planned={timeBlocks?.tasks[t.id]} fresh={t.id === freshId} onToggle={() => onToggle(t)} onOpen={() => onOpen(t)} onBook={() => onBook(t)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * Filters as a row of chips, each naming its current value. A transparent native select covers
 * each chip, so tapping one opens the platform's own picker and the row never truncates.
 */
export function TaskFilterBar({
  filters,
  projects,
  labels,
  atlas = false,
  onChange,
}: {
  filters: TaskFilters;
  projects: Project[];
  labels: Label[];
  /** Atlas sync is on, so tasks can be no longer mine in Atlas. */
  atlas?: boolean;
  onChange: (f: TaskFilters) => void;
}) {
  const chip = (label: string, key: keyof TaskFilters, options: [string, string][]) => {
    return (
      <Select
        key={key}
        label={label}
        className={`filter-chip${filters[key] ? " active" : ""}`}
        value={filters[key]}
        options={options}
        onChange={(v) => onChange({ ...filters, [key]: v })}
      />
    );
  };
  return (
    <div className="task-filters" role="group" aria-label="Filters">
      {chip("Project", "project", [["", "All projects"], ...choosableProjects(projects, Number(filters.project)).map((p): [string, string] => [String(p.id), p.name]), ["none", "No project"]])}
      {chip("Label", "label", [["", "All labels"], ...labels.map((l): [string, string] => [String(l.id), l.name])])}
      {chip("Status", "status", statusFilterOptions(atlas))}
      {chip("Group by", "group", [["", "By when"], ["project", "By project"]])}
    </div>
  );
}

/** The status filter's choices; tasks no longer mine in Atlas only while Atlas sync is on. */
export function statusFilterOptions(atlas: boolean): SelectOption[] {
  return [["", "Open"], ...Object.entries(STATUS_LABEL), ...(atlas ? [["gone", GONE_LABEL] as SelectOption] : [])];
}

/** When steward last synced with Atlas, and what to do when the latest sync failed. */
/** Why time blocking isn't up to date, when the last check failed. */
export function BlocksLine({ status }: { status: TimeBlockStatus }) {
  const text = blocksProblemText(status);
  return text ? <p className="notice">{text}</p> : null;
}

/** The Atlas line, with Sync now: it brings in what changed in Atlas without waiting for the next sync. */
export function AtlasLine({ status, onSync }: { status: NonNullable<AtlasStatus>; onSync?: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const text = atlasSyncText(status.lastSyncAt, status.problem);
  const sync = onSync && (
    <>
      {" "}
      <button type="button" className="link" disabled={busy} onClick={() => (setBusy(true), void onSync().finally(() => setBusy(false)))}>
        {busy ? "Syncing…" : "Sync now"}
      </button>
    </>
  );
  return status.problem ? (
    <p className="notice" role="alert">
      {text}
      {sync}
    </p>
  ) : (
    <p className="muted small">
      {text}
      {sync}
    </p>
  );
}

/** Adds a task from its title alone. Everything else can be filled in later. */
export function QuickAdd({ onAdd, onNew }: { onAdd: (title: string) => Promise<void>; onNew?: () => void }) {
  const [title, setTitle] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="quick-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim() || busy) return;
        setBusy(true);
        setErr(null);
        onAdd(title)
          // Keep what was typed while the task was being saved.
          .then(() => setTitle((now) => (now === title ? "" : now)))
          .catch((x: Error) => setErr(taskErrorText(x.message)))
          .finally(() => setBusy(false));
      }}
    >
      <div className="quick-add-row">
        <input data-task-add aria-label="Add a task" placeholder="Add a task" value={title} maxLength={200} enterKeyHint="done" onChange={(e) => setTitle(e.target.value)} />
        {onNew && (
          <button type="button" className="quick-add-new" aria-label="New task" title="New task with details" onClick={onNew}>
            <PlusIcon />
          </button>
        )}
      </div>
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
    </form>
  );
}

/** A "⋯" button with a short menu of less used actions. Escape or a click elsewhere closes it. */
export function MoreMenu({ label, items, disabled = false }: { label: string; items: [string, () => void][]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      ref.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="more-menu" ref={ref}>
      <button type="button" className="icon-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        <MoreIcon />
      </button>
      {open && (
        <div className="more-menu-list" role="menu">
          {items.map(([name, run]) => (
            <button
              key={name}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                run();
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type Dialog = { kind: "book"; task: Task } | { kind: "task"; task: Task | null } | { kind: "capture"; text: string; files: File[] } | { kind: "manage" };

export function TasksPage({ search }: { search: string }) {
  const filters = parseFilters(search);
  // Grouping happens here, so it neither reloads the list nor counts as a filter.
  const query = filterQuery({ ...filters, group: "" });
  const [data, setData] = useState<{ today: string; tasks: Task[]; timeBlocks: TimeBlockStatus; atlas: AtlasStatus; projects: Project[]; labels: Label[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** Adding a task by hand on top of the capture box, which keeps its input. */
  const [byHand, setByHand] = useState(false);
  const [undo, setUndo] = useState<{ id: string; title: string; status: Task["status"] } | null>(null);
  /** The task just added by title, offered for booking. */
  const [added, setAdded] = useState<Task | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const n = ++latest.current;
    try {
      const [t, p, l] = await Promise.all([api.tasks(query), api.projects(), api.labels()]);
      // A slower answer for earlier filters must not replace a newer one.
      if (n !== latest.current) return;
      setData({ ...t, projects: p.projects, labels: l.labels });
      setErr(null);
    } catch {
      if (n === latest.current) setErr("Tasks could not be loaded.");
    }
  }, [query]);
  useEffect(() => {
    void load();
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  // Opening the page syncs with Atlas when the last sync is over 2 minutes old.
  const atlasOn = !!data?.atlas;
  const syncAtlas = useCallback(
    (ifOlderThanMinutes?: number) =>
      api.atlasSync(ifOlderThanMinutes).then(
        () => load(),
        () => setErr("Atlas couldn't be synced."),
      ),
    [load],
  );
  useEffect(() => {
    if (!atlasOn) return;
    void syncAtlas(2);
    const onVisible = () => document.visibilityState === "visible" && void syncAtlas(2);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [atlasOn, syncAtlas]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = pasteForCapture(document.activeElement, !!document.querySelector("dialog[open]"), e.clipboardData);
      if (!pasted) return;
      e.preventDefault();
      setDialog({ kind: "capture", ...pasted });
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  // A link from a calendar event names its task.
  const linked = new URLSearchParams(search).get("task");
  useEffect(() => {
    if (!linked) return;
    // Asked for by ID, because a finished task isn't in the list.
    api.task(linked).then(
      (task) => setDialog({ kind: "task", task }),
      (e: Error) => setErr(taskErrorText(e.message)),
    );
    navigate(`/tasks${query}`, true);
  }, [linked, query]);

  // Planned times arrive a few seconds after a change.
  const waiting = data?.timeBlocks?.outcome === "ok" && data.tasks.some((t) => t.blockTime && !data.timeBlocks!.tasks[t.id]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => void load(), 4000);
    return () => clearTimeout(timer);
  }, [waiting, data, load]);

  const toCapture = useCallback((d: Dropped) => setDialog({ kind: "capture", ...d }), []);
  const { dragging, onDrag } = useDrop(toCapture);
  useEffect(() => {
    // An open dialog takes its own drops.
    const onPage = (e: DragEvent) => !document.querySelector("dialog[open]") && onDrag(e);
    window.addEventListener("dragover", onPage);
    window.addEventListener("drop", onPage);
    return () => {
      window.removeEventListener("dragover", onPage);
      window.removeEventListener("drop", onPage);
    };
  }, [onDrag]);

  /** Runs a change, then reloads; failures go to the caller. */
  const change = async (fn: () => Promise<unknown>) => {
    await fn();
    await load();
  };
  const setStatus = (id: string, status: Task["status"], then: typeof undo = null) =>
    change(async () => {
      await api.updateTask(id, { status });
      setUndo(then);
      setAdded(null);
    }).catch((e: Error) => setErr(taskErrorText(e.message)));
  const toggle = (t: Task) => {
    if (t.status === "done") void setStatus(t.id, "todo");
    else void setStatus(t.id, "done", { id: t.id, title: t.title, status: t.status });
  };
  const quickAdd = async (title: string) => {
    const draft = { ...emptyDraft(), title, projectId: Number(filters.project) || null, labelIds: filters.label ? [Number(filters.label)] : [] };
    // A failed reload must not look like a failed save, or I'd add the task twice; load() reports its own failure.
    const task = await api.addTask(draft);
    setUndo(null);
    setAdded(task);
    await load();
  };
  const close = useCallback(() => setDialog(null), []);

  return (
    <div className="page tasks-page">
      {dragging && <DropHint>Drop to make tasks</DropHint>}
      <div className="tasks-head">
        <LargeTitle>Tasks</LargeTitle>
        <MoreMenu
          label="More task actions"
          disabled={!data}
          items={[
            ["Paste notes or a screenshot", () => setDialog({ kind: "capture", text: "", files: [] })],
            ["Projects and labels", () => setDialog({ kind: "manage" })],
            ...(data?.atlas ? [["Sync with Atlas now", () => void syncAtlas()] as [string, () => void]] : []),
          ]}
        />
      </div>
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
      {data ? (
        <>
          <TaskFilterBar filters={filters} projects={data.projects} labels={data.labels} atlas={!!data.atlas} onChange={(f) => navigate(`/tasks${filterQuery(f)}`)} />
          <BlocksLine status={data.timeBlocks} />
          {data.atlas && <AtlasLine status={data.atlas} onSync={() => syncAtlas()} />}
          <TaskGroups
            {...data}
            filtered={query !== ""}
            byProject={filters.group === "project"}
            freshId={added?.id ?? null}
            onToggle={toggle}
            onOpen={(task) => setDialog({ kind: "task", task })}
            onBook={(task) => setDialog({ kind: "book", task })}
          />
        </>
      ) : (
        !err && <Skeleton kind="list" />
      )}
      {/* On phones, pinned to the bottom within thumb reach: what just happened, then the box to add
          more. In wide windows the box moves under the filters and the message stays at the bottom. */}
      <div className="task-dock">
        <div role="status">
          {undo && (
            <div className="undo-bar">
              <span>Finished: {undo.title}</span>
              <button
                type="button"
                className="secondary"
                onClick={() => void setStatus(undo.id, undo.status)}
              >
                Undo
              </button>
            </div>
          )}
          {added && !undo && (
            <div className="undo-bar">
              <span>Added: {added.title}</span>
              <button type="button" className="secondary" onClick={() => (setDialog({ kind: "book", task: added }), setAdded(null))}>
                Book time
              </button>
            </div>
          )}
        </div>
        {data && <QuickAdd onAdd={quickAdd} onNew={() => setDialog({ kind: "task", task: null })} />}
      </div>
      {data && dialog?.kind === "book" && (
        <BookTime
          task={data.tasks.find((t) => t.id === dialog.task.id) ?? dialog.task}
          today={data.today}
          planned={data.timeBlocks?.tasks[dialog.task.id]}
          onPlan={data.timeBlocks ? (c) => change(() => api.updateTask(dialog.task.id, c)) : undefined}
          onClose={close}
        />
      )}
      {data && dialog?.kind === "task" && (
        <TaskForm
          task={dialog.task}
          projectId={Number(filters.project) || null}
          projects={data.projects}
          labels={data.labels}
          canBlock={!!data.timeBlocks}
          atlas={data.atlas}
          onRetry={dialog.task ? () => change(() => api.retryAtlas(dialog.task!.id).catch(() => undefined)) : undefined}
          {...(!dialog.task && { onCapture: toCapture })}
          onSave={(v) => change(() => (dialog.task ? api.updateTask(dialog.task.id, v) : api.addTask(v)))}
          onDelete={() => change(() => api.deleteTask(dialog.task!.id))}
          onClose={close}
        />
      )}
      {data && dialog?.kind === "capture" && (
        <CaptureDialog
          initial={dialog}
          projects={data.projects}
          labels={data.labels}
          onSave={(drafts) => change(() => api.addTasks(drafts))}
          onManual={() => setByHand(true)}
          onClose={close}
        />
      )}
      {data && byHand && (
        <TaskForm
          task={null}
          projectId={Number(filters.project) || null}
          projects={data.projects}
          labels={data.labels}
          onSave={(v) => change(() => api.addTask(v))}
          onDelete={async () => {}}
          onClose={() => setByHand(false)}
        />
      )}
      {data && dialog?.kind === "manage" && (
        <TaskManage
          projects={data.projects}
          labels={data.labels}
          {...(data.atlas && {
            atlas: {
              linkedProjects: data.atlas.linkedProjects,
              projects: () => api.atlasProjects().then((r) => r.projects),
              link: (id: number, atlasProjectId: string) => change(() => api.linkProject(id, atlasProjectId)),
            },
          })}
          onClose={close}
          actions={{
            addProject: (name) => change(() => api.addProject(name)),
            updateProject: (id, c) => change(() => api.updateProject(id, c)),
            addLabel: (name, color) => change(() => api.addLabel(name, color)),
            updateLabel: (id, c) => change(() => api.updateLabel(id, c)),
            deleteLabel: (id) => change(() => api.deleteLabel(id)),
          }}
        />
      )}
    </div>
  );
}
