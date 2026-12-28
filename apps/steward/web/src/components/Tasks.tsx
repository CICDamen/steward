import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { CalendarIcon, CheckIcon } from "../icons.js";
import { navigate } from "../links.js";
import {
  BLOCKS_PROBLEM,
  dropTarget,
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
import type { Label, PlannedTime, Project, Task, TimeBlockStatus } from "../types.js";
import { BookTime } from "./BookTime.js";
import { CaptureDialog } from "./Capture.js";
import { TaskForm } from "./TaskForm.js";
import { TaskManage } from "./TaskManage.js";

function TaskItem({
  task,
  today,
  labels,
  project,
  planned,
  onToggle,
  onOpen,
  onBook,
}: {
  task: Task;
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
  return (
    <li className="task">
      <button type="button" className={`task-check${done ? " done" : ""}`} aria-label={`${done ? "Reopen" : "Finish"} ${task.title}`} onClick={onToggle}>
        <span>
          <CheckIcon />
        </span>
      </button>
      <button type="button" className="task-open" onClick={onOpen}>
        <span className="task-title">{task.title}</span>
        <span className="task-meta">
          {project && <span>{project}</span>}
          {task.status === "in_progress" && <span>In progress</span>}
          {due && <span className={due.overdue && !done ? "overdue" : undefined}>{done ? `Due ${task.dueDate}` : due.text}</span>}
          {task.priority && <span>{PRIORITY_LABEL[task.priority]}</span>}
          {task.estimateMinutes !== null && <span>{minutesText(task.estimateMinutes)}</span>}
          {plan.time && <span className="planned">{plan.time}</span>}
          {plan.note && <span className="overdue">{plan.note}</span>}
          {labelsOf(task.labelIds, labels).map((l) => (
            <span key={l.id} className="label-chip">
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
  onToggle: (t: Task) => void;
  onOpen: (t: Task) => void;
  onBook: (t: Task) => void;
}) {
  const groups = byProject ? groupTasks(tasks, projects) : groupByWhen(tasks, today);
  const projectName = (t: Task) => (byProject ? undefined : projects.find((p) => p.id === t.projectId)?.name);
  if (groups.length === 0) return <p className="quiet">{filtered ? "No tasks match these filters." : "No open tasks. Paste notes or a screenshot here to make some."}</p>;
  return (
    <div className="task-groups">
      {groups.map((g) => (
        <section key={g.key} className="brief-section">
          <h3>
            {g.name} <span className="brief-count">{g.tasks.length}</span>
          </h3>
          <ul className="task-list">
            {g.tasks.map((t) => (
              <TaskItem key={t.id} task={t} today={today} labels={labels} project={projectName(t)} planned={timeBlocks?.tasks[t.id]} onToggle={() => onToggle(t)} onOpen={() => onOpen(t)} onBook={() => onBook(t)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function TaskFilterBar({ filters, projects, labels, onChange }: { filters: TaskFilters; projects: Project[]; labels: Label[]; onChange: (f: TaskFilters) => void }) {
  const select = (label: string, key: keyof TaskFilters, options: [string, string][]) => (
    <label className="field">
      {label}
      <select value={filters[key]} onChange={(e) => onChange({ ...filters, [key]: e.target.value })}>
        {options.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="task-filters">
      {select("Project", "project", [["", "All projects"], ...choosableProjects(projects, Number(filters.project)).map((p): [string, string] => [String(p.id), p.name]), ["none", "No project"]])}
      {select("Label", "label", [["", "All labels"], ...labels.map((l): [string, string] => [String(l.id), l.name])])}
      {select("Status", "status", [["", "Open"], ...Object.entries(STATUS_LABEL)])}
      {select("Group by", "group", [["", "When"], ["project", "Project"]])}
    </div>
  );
}

/** Adds a task from its title alone. Everything else can be filled in later. */
export function QuickAdd({ onAdd }: { onAdd: (title: string) => Promise<void> }) {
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
      <div className="field">
        <input aria-label="Add a task" placeholder="Add a task and press Enter" value={title} maxLength={200} enterKeyHint="done" onChange={(e) => setTitle(e.target.value)} />
      </div>
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
    </form>
  );
}

type Dialog = { kind: "book"; task: Task } | { kind: "task"; task: Task | null } | { kind: "capture"; text: string; files: File[] } | { kind: "manage" };

export function TasksPage({ search }: { search: string }) {
  const filters = parseFilters(search);
  // Grouping happens here, so it neither reloads the list nor counts as a filter.
  const query = filterQuery({ ...filters, group: "" });
  const [data, setData] = useState<{ today: string; tasks: Task[]; timeBlocks: TimeBlockStatus; projects: Project[]; labels: Label[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** Adding a task by hand on top of the capture box, which keeps its input. */
  const [byHand, setByHand] = useState(false);
  const [undo, setUndo] = useState<{ id: string; title: string; status: Task["status"] } | null>(null);
  /** The task just added by title, offered for booking. */
  const [added, setAdded] = useState<Task | null>(null);
  /** Files are being dragged over the page. */
  const [dragging, setDragging] = useState(false);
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

  useEffect(() => {
    const target = (e: DragEvent) => dropTarget(!!document.querySelector("dialog[open]"), e.dataTransfer?.types);
    const onOver = (e: DragEvent) => {
      const t = target(e);
      // Without this the browser would leave the page and open the file.
      if (t !== "ignore") e.preventDefault();
      setDragging(t === "capture");
    };
    const onLeave = (e: DragEvent) => {
      // Moving between elements also fires this; only leaving the window has nothing to go to.
      if (!e.relatedTarget) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      setDragging(false);
      const t = target(e);
      if (t === "ignore") return;
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      if (t === "capture" && files.length > 0) setDialog({ kind: "capture", text: "", files });
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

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
    <div className="page">
      {dragging && (
        <div className="drop-hint" aria-hidden="true">
          Drop images to make tasks
        </div>
      )}
      <div className="tasks-head">
        <h2>Tasks</h2>
        <div className="row">
          <button type="button" className="secondary" disabled={!data} onClick={() => setDialog({ kind: "manage" })}>
            Projects and labels
          </button>
          <button type="button" className="secondary" disabled={!data} onClick={() => setDialog({ kind: "capture", text: "", files: [] })}>
            Paste
          </button>
          <button type="button" disabled={!data} onClick={() => setDialog({ kind: "task", task: null })}>
            New task
          </button>
        </div>
      </div>
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
      {data ? (
        <>
          <TaskFilterBar filters={filters} projects={data.projects} labels={data.labels} onChange={(f) => navigate(`/tasks${filterQuery(f)}`)} />
          {data.timeBlocks && data.timeBlocks.outcome !== "ok" && <p className="notice">{BLOCKS_PROBLEM[data.timeBlocks.outcome]}</p>}
          <QuickAdd onAdd={quickAdd} />
          <TaskGroups
            {...data}
            filtered={query !== ""}
            byProject={filters.group === "project"}
            onToggle={toggle}
            onOpen={(task) => setDialog({ kind: "task", task })}
            onBook={(task) => setDialog({ kind: "book", task })}
          />
        </>
      ) : (
        !err && <p className="muted">Loading…</p>
      )}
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
