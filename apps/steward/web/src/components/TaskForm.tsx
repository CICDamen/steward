import { useState } from "react";
import { PRIORITY_LABEL, STATUS_LABEL, choosableProjects, emptyDraft, minutesText, taskErrorText } from "../tasks.js";
import type { Label, Project, Task, TaskDraft } from "../types.js";
import type { Dropped } from "../drop.js";
import { DropZone } from "./DropZone.js";
import { Modal, useClosing } from "./Modal.js";

/** Common lengths to tap. Pressing the chosen one again clears it. */
export function EstimateChips({ value, onChange }: { value: number | null; onChange: (minutes: number | null) => void }) {
  return (
    <div className="chips" role="group" aria-label="Length">
      {[15, 30, 60, 120].map((m) => (
        <button key={m} type="button" className="chip-btn" aria-pressed={value === m} onClick={() => onChange(value === m ? null : m)}>
          {minutesText(m)}
        </button>
      ))}
    </div>
  );
}

/** Every editable field of a task except its status; shared by the task form and the capture review. */
export function TaskFields<T extends TaskDraft>({
  value,
  onChange,
  projects,
  labels,
  suggested = false,
  canBlock = false,
}: {
  value: T;
  onChange: (next: T) => void;
  projects: Project[];
  labels: Label[];
  /** The values come from a capture, so the estimate is marked as a suggestion. */
  suggested?: boolean;
  /** Time blocking is on. */
  canBlock?: boolean;
}) {
  const set = (change: Partial<TaskDraft>) => onChange({ ...value, ...change });
  return (
    <div className="task-fields">
      <label className="field">
        Title
        <input value={value.title} maxLength={200} required onChange={(e) => set({ title: e.target.value })} />
      </label>
      <label className="field">
        Notes
        <textarea rows={suggested ? 2 : 4} maxLength={10_000} value={value.notes} onChange={(e) => set({ notes: e.target.value })} />
      </label>
      <div className="fields-grid">
        <label className="field">
          Project
          <select value={value.projectId ?? ""} onChange={(e) => set({ projectId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">No project</option>
            {choosableProjects(projects, value.projectId).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Due date
          <input type="date" value={value.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value || null })} />
        </label>
        <label className="field">
          Priority
          <select value={value.priority ?? ""} onChange={(e) => set({ priority: (e.target.value || null) as TaskDraft["priority"] })}>
            <option value="">None</option>
            {Object.entries(PRIORITY_LABEL).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="estimate">
        <label className="field">
          {suggested && value.estimateMinutes !== null ? "Minutes (suggested)" : "Minutes needed"}
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={2400}
            step={1}
            value={value.estimateMinutes ?? ""}
            onChange={(e) => set({ estimateMinutes: e.target.value ? Number(e.target.value) : null })}
          />
        </label>
        <EstimateChips value={value.estimateMinutes} onChange={(estimateMinutes) => set({ estimateMinutes })} />
      </div>
      {canBlock && (
        <label className="check">
          <input
            type="checkbox"
            checked={value.blockTime ?? false}
            onChange={(e) => set({ blockTime: e.target.checked, ...(e.target.checked && value.estimateMinutes === null ? { estimateMinutes: 30 } : {}) })}
          />
          <span>
            Block time
            <span className="muted small">steward plans this time in your calendar and moves it when a meeting lands on it.</span>
          </span>
        </label>
      )}
      {labels.length > 0 && (
        <fieldset className="label-picker">
          <legend>Labels</legend>
          <div className="chips">
            {labels.map((l) => {
              const on = value.labelIds.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  className="chip-btn"
                  aria-pressed={on}
                  onClick={() => set({ labelIds: on ? value.labelIds.filter((x) => x !== l.id) : [...value.labelIds, l.id] })}
                >
                  <span className="label-dot" data-color={l.color} />
                  {l.name}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
    </div>
  );
}

const draftOf = (t: Task): TaskDraft & Pick<Task, "status"> => ({
  title: t.title,
  notes: t.notes,
  projectId: t.projectId,
  labelIds: t.labelIds,
  dueDate: t.dueDate,
  priority: t.priority,
  estimateMinutes: t.estimateMinutes,
  blockTime: t.blockTime ?? false,
  status: t.status,
});

/** Adds a task, or edits `task`. */
export function TaskForm({
  task,
  projectId = null,
  projects,
  labels,
  canBlock = false,
  onCapture,
  onSave,
  onDelete,
  onClose,
}: {
  task: Task | null;
  /** Project for a new task: the one the list is filtered on. */
  projectId?: number | null;
  projects: Project[];
  labels: Label[];
  canBlock?: boolean;
  /** Takes images or text dropped on a new task, together with what I typed so far. */
  onCapture?: (d: Dropped) => void;
  onSave: (value: TaskDraft & Pick<Task, "status">) => Promise<void>;
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(() => (task ? draftOf(task) : { ...emptyDraft(), projectId, status: "todo" as Task["status"] }));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { closing, close } = useClosing(onClose);
  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    fn().then(close, (e: Error) => {
      setErr(taskErrorText(e.message));
      setBusy(false);
    });
  };
  const toCapture =
    onCapture && !busy ? (d: Dropped) => onCapture({ files: d.files, text: [value.title, value.notes, d.text].filter((t) => t.trim()).join("\n") }) : undefined;
  return (
    <Modal
      title={task ? "Edit task" : "New task"}
      onClose={close}
      closing={closing}
      onDropped={toCapture}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.title.trim()) return setErr(taskErrorText("empty_title"));
          run(() => onSave(value));
        }}
      >
        {onCapture && <DropZone title="Drag an image or text here to create tasks from it" disabled={busy} onFiles={(files) => toCapture?.({ files, text: "" })} />}
        <TaskFields value={value} onChange={setValue} projects={projects} labels={labels} canBlock={canBlock} />
        {task && (
          <label className="field" style={{ marginTop: "var(--space-3)" }}>
            Status
            <select value={value.status} onChange={(e) => setValue({ ...value, status: e.target.value as Task["status"] })}>
              {Object.entries(STATUS_LABEL).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {err && (
          <p className="notice" role="alert">
            {err}
          </p>
        )}
        <div className="modal-actions">
          {task && (
            <button type="button" className="danger start" disabled={busy} onClick={() => confirm(`Delete "${task.title}"?`) && run(onDelete)}>
              Delete
            </button>
          )}
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={busy}>
            {task ? "Save" : "Add task"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
