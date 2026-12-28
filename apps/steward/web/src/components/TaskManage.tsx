import { useState } from "react";
import { LABEL_COLORS, taskErrorText } from "../tasks.js";
import type { Label, Project } from "../types.js";
import { Modal } from "./Modal.js";

export interface ManageActions {
  addProject: (name: string) => Promise<unknown>;
  updateProject: (id: number, change: Partial<Project>) => Promise<unknown>;
  addLabel: (name: string, color: string) => Promise<unknown>;
  updateLabel: (id: number, change: Partial<Label>) => Promise<unknown>;
  deleteLabel: (id: number) => Promise<unknown>;
}

function NameForm({
  label,
  submitLabel,
  name: initialName = "",
  color: initialColor,
  submit,
  onCancel,
}: {
  label: string;
  submitLabel: string;
  name?: string;
  /** Given for labels, which also have a colour. */
  color?: string;
  submit: (name: string, color: string) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor ?? "");
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="manage-form"
      onSubmit={(e) => {
        e.preventDefault();
        setErr(null);
        submit(name, color).then(
          () => (onCancel ? onCancel() : setName("")),
          (x: Error) => setErr(taskErrorText(x.message)),
        );
      }}
    >
      <label className="field">
        {label}
        <input value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />
      </label>
      {initialColor !== undefined && (
        <label className="field">
          Colour
          <select value={color} onChange={(e) => setColor(e.target.value)}>
            {LABEL_COLORS.map((c) => (
              <option key={c} value={c}>
                {c[0]!.toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="submit" className="secondary">
        {submitLabel}
      </button>
      {onCancel && (
        <button type="button" className="link" onClick={onCancel}>
          Cancel
        </button>
      )}
      {err && <span role="alert">{err}</span>}
    </form>
  );
}

/** Projects (add, rename, archive, restore) and labels (add, edit, delete). */
export function TaskManage({ projects, labels, actions, onClose }: { projects: Project[]; labels: Label[]; actions: ManageActions; onClose: () => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const done = () => setEditing(null);
  const act = (p: Promise<unknown>) => {
    setErr(null);
    p.catch((e: Error) => setErr(taskErrorText(e.message)));
  };
  return (
    <Modal title="Projects and labels" onClose={onClose}>
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
      <h3>Projects</h3>
      <ul className="manage-list">
        {projects.map((p) => (
          <li key={p.id}>
            {editing === `p${p.id}` ? (
              <NameForm label="Project name" submitLabel="Save" name={p.name} submit={(name) => actions.updateProject(p.id, { name })} onCancel={done} />
            ) : (
              <>
                <span className="name">
                  {p.name} {p.archived && <span className="muted small">archived</span>}
                </span>
                <button type="button" className="link" aria-label={`Rename ${p.name}`} onClick={() => setEditing(`p${p.id}`)}>
                  Rename
                </button>
                <button
                  type="button"
                  className="link"
                  aria-label={`${p.archived ? "Restore" : "Archive"} ${p.name}`}
                  onClick={() => act(actions.updateProject(p.id, { archived: !p.archived }))}
                >
                  {p.archived ? "Restore" : "Archive"}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <NameForm label="New project" submitLabel="Add project" submit={(name) => actions.addProject(name)} />
      <h3>Labels</h3>
      <ul className="manage-list">
        {labels.map((l) => (
          <li key={l.id}>
            {editing === `l${l.id}` ? (
              <NameForm label="Label name" submitLabel="Save" name={l.name} color={l.color} submit={(name, color) => actions.updateLabel(l.id, { name, color })} onCancel={done} />
            ) : (
              <>
                <span className="label-dot" data-color={l.color} />
                <span className="name">{l.name}</span>
                <button type="button" className="link" aria-label={`Edit ${l.name}`} onClick={() => setEditing(`l${l.id}`)}>
                  Edit
                </button>
                <button
                  type="button"
                  className="link"
                  aria-label={`Delete ${l.name}`}
                  onClick={() => confirm(`Delete the label "${l.name}"? Its tasks stay.`) && act(actions.deleteLabel(l.id))}
                >
                  Delete
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <NameForm label="New label" submitLabel="Add label" color="gray" submit={(name, color) => actions.addLabel(name, color)} />
    </Modal>
  );
}
