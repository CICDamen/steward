import { useState } from "react";
import { LABEL_COLORS, taskErrorText } from "../tasks.js";
import type { AtlasProject, Label, Project } from "../types.js";
import { Modal } from "./Modal.js";
import { Select, type SelectOption } from "./Select.js";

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
          <Select value={color} options={LABEL_COLORS.map((c): SelectOption => [c, c[0]!.toUpperCase() + c.slice(1)])} onChange={setColor} />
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

/** Linking projects to Atlas; given while Atlas sync is on. */
export interface AtlasLinking {
  linkedProjects: number[];
  /** My Atlas projects, read when I start linking one. */
  projects: () => Promise<AtlasProject[]>;
  link: (projectId: number, atlasProjectId: string) => Promise<unknown>;
}

/** The Atlas projects not linked yet, after a first choice that says what to do or that they are being read. */
export function atlasProjectOptions(atlasProjects: AtlasProject[] | null): SelectOption[] {
  const free = (atlasProjects ?? []).filter((a) => a.linkedTo === null);
  const prompt = atlasProjects ? (free.length ? "Choose a project" : "No Atlas project left to link") : "Reading Atlas…";
  return [["", prompt], ...free.map((a): SelectOption => [a.id, a.name])];
}

/** Picks the Atlas project to link a steward project to. Tasks already in the project stay unshared. */
export function LinkAtlasForm({
  project,
  atlasProjects,
  onLink,
  onCancel,
}: {
  project: Project;
  /** null while they are being read. */
  atlasProjects: AtlasProject[] | null;
  onLink: (atlasProjectId: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="manage-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!chosen) return;
        setErr(null);
        onLink(chosen).then(onCancel, (x: Error) => setErr(taskErrorText(x.message)));
      }}
    >
      <label className="field">
        Atlas project for {project.name}
        <Select
          value={chosen}
          disabled={!atlasProjects}
          options={atlasProjectOptions(atlasProjects)}
          onChange={setChosen}
        />
      </label>
      <span className="muted small">Its Atlas tasks assigned to you show up here. Tasks already in {project.name} stay in steward until you share one.</span>
      <button type="submit" className="secondary" disabled={!chosen}>
        Link
      </button>
      <button type="button" className="link" onClick={onCancel}>
        Cancel
      </button>
      {err && <span role="alert">{err}</span>}
    </form>
  );
}

/** Projects (add, rename, archive, restore, link to Atlas) and labels (add, edit, delete). */
export function TaskManage({
  projects,
  labels,
  actions,
  atlas,
  onClose,
}: {
  projects: Project[];
  labels: Label[];
  actions: ManageActions;
  atlas?: AtlasLinking | undefined;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const done = () => setEditing(null);
  const act = (p: Promise<unknown>) => {
    setErr(null);
    p.catch((e: Error) => setErr(taskErrorText(e.message)));
  };
  const [atlasProjects, setAtlasProjects] = useState<AtlasProject[] | null>(null);
  const startLinking = (p: Project) => {
    setEditing(`a${p.id}`);
    setAtlasProjects(null);
    atlas?.projects().then(setAtlasProjects, () => {
      setEditing(null);
      setErr("Atlas projects couldn't be read.");
    });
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
            ) : editing === `a${p.id}` && atlas ? (
              <LinkAtlasForm project={p} atlasProjects={atlasProjects} onLink={(id) => atlas.link(p.id, id)} onCancel={done} />
            ) : (
              <>
                <span className="name">
                  {p.name} {p.archived && <span className="muted small">archived</span>}
                  {atlas?.linkedProjects.includes(p.id) && <span className="muted small">linked to Atlas</span>}
                </span>
                {atlas && !atlas.linkedProjects.includes(p.id) && (
                  <button type="button" className="link" aria-label={`Link ${p.name} to Atlas`} onClick={() => startLinking(p)}>
                    Link to Atlas
                  </button>
                )}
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
