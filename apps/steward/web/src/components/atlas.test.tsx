import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { atlasSyncText, emptyDraft, parseFilters, replacedText } from "../tasks.js";
import type { AtlasLink, AtlasStatus, Label, Project, Task } from "../types.js";
import { AtlasTaskState, TaskForm } from "./TaskForm.js";
import { LinkAtlasForm, TaskManage, atlasProjectOptions } from "./TaskManage.js";
import { AtlasLine, TaskFilterBar, TaskGroups, statusFilterOptions } from "./Tasks.js";

const noop = () => {};
const later = async () => {};
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replace(/\s+/g, " ").trim();

const projects: Project[] = [
  { id: 1, name: "Acme", archived: false },
  { id: 2, name: "Home", archived: false },
];
const labels: Label[] = [];
const atlas: NonNullable<AtlasStatus> = { lastSyncAt: "2027-01-04T08:30:00Z", problem: null, linkedProjects: [1] };
const link = (extra: Partial<AtlasLink> = {}): AtlasLink => ({ state: "synced", error: null, replaced: {}, board: false, ...extra });
const task = (id: string, extra: Partial<Task> = {}): Task => ({ ...emptyDraft(), id, title: `Task ${id}`, status: "todo", createdAt: 0, updatedAt: 0, doneAt: null, ...extra });
const form = (t: Task | null, projectId: number | null = null, status: AtlasStatus = atlas) =>
  html(<TaskForm task={t} projectId={projectId} projects={projects} labels={labels} atlas={status} onSave={later} onDelete={later} onClose={noop} />);

describe("Atlas on the task list", () => {
  it("marks a task that isn't synced and one that is no longer mine", () => {
    const h = text(
      html(
        <TaskGroups
          tasks={[task("a", { atlas: link({ state: "not_synced", board: true }) }), task("b", { atlas: link({ state: "gone" }) }), task("c", { atlas: null })]}
          today="2027-01-04"
          projects={projects}
          labels={labels}
          filtered={false}
          onToggle={noop}
          onOpen={noop}
          onBook={noop}
        />,
      ),
    );
    expect(h).toContain("Task a Not synced");
    expect(h).toContain("Task b No longer yours in Atlas");
    expect(h).not.toMatch(/Task c (Not synced|No longer)/);
  });

  it("offers the tasks no longer mine in Atlas as a status filter only while Atlas sync is on", () => {
    const bar = (on: boolean) => html(<TaskFilterBar filters={parseFilters("")} projects={projects} labels={labels} atlas={on} onChange={noop} />);
    expect(statusFilterOptions(true)).toContainEqual(["gone", "No longer yours in Atlas"]);
    expect(statusFilterOptions(false).map(([v]) => v)).not.toContain("gone");
    expect(bar(true)).toMatch(/aria-label="Status"/);
    expect(parseFilters("?status=gone").status).toBe("gone");
  });

  it("says when it last synced", () => {
    expect(atlasSyncText("2027-01-04T08:30:00Z", null, "UTC")).toMatch(/^Last synced with Atlas: Mon,? 08:30\.$/);
    expect(atlasSyncText(null, null)).toBe("Not synced with Atlas yet.");
    expect(html(<AtlasLine status={atlas} />)).toContain('class="muted small"');
  });

  it("says Atlas needs a new sign-in, that tasks keep working, and when the last good sync was", () => {
    const h = text(html(<AtlasLine status={{ ...atlas, problem: "auth_expired" }} />));
    expect(h).toMatch(/^Atlas needs a new sign-in\. Run auth:atlas .*Tasks keep working in steward meanwhile\. Last synced with Atlas:/);
    expect(html(<AtlasLine status={{ ...atlas, problem: "unavailable" }} />)).toContain('role="alert"');
  });

  it("offers Sync now, also after a failed sync, and only when the page can sync", () => {
    expect(text(html(<AtlasLine status={atlas} onSync={later} />))).toMatch(/Last synced with Atlas: .* Sync now$/);
    expect(text(html(<AtlasLine status={{ ...atlas, problem: "unavailable" }} onSync={later} />))).toMatch(/Sync now$/);
    expect(html(<AtlasLine status={atlas} />)).not.toContain("Sync now");
  });
});

describe("share to Atlas board", () => {
  it("is offered, off, with the team warning, for a task in a linked project", () => {
    const h = form(null, 1);
    expect(text(h)).toContain("Share to Atlas board The project team sees this task, and every change you save to it, in Atlas.");
    expect(h).toMatch(/<input type="checkbox"\/><span>Share to Atlas board/);
  });

  it("isn't offered without a project, in an unlinked project, while sync is off, or once linked", () => {
    expect(form(null)).not.toContain("Share to Atlas board");
    expect(form(null, 2)).not.toContain("Share to Atlas board");
    expect(form(null, 1, null)).not.toContain("Share to Atlas board");
    expect(form(task("a", { projectId: 1, atlas: link({ board: true }) }))).not.toContain("Share to Atlas board");
  });
});

describe("a linked task", () => {
  it("offers no delete, and says to mark it done", () => {
    const h = text(form(task("a", { atlas: link() })));
    expect(h).not.toContain("Delete");
    expect(h).toContain("Linked to Atlas: mark it done instead of deleting.");
    expect(text(form(task("b", { atlas: null })))).toContain("Delete");
  });

  it("keeps a board task in its project and says the team sees changes", () => {
    const h = form(task("a", { projectId: 1, atlas: link({ board: true }) }));
    expect(h).toMatch(/Project<button[^>]*disabled=""/);
    expect(text(h)).toContain("On the Atlas board: the project team sees this task and every change you save to it.");
  });

  it("shows Not synced with what to do and Retry", () => {
    const state = (l: AtlasLink) => text(html(<AtlasTaskState task={task("a", { atlas: l })} onRetry={later} />));
    expect(state(link({ state: "not_synced", error: "not_allowed", board: true }))).toBe(
      "On the Atlas board: the project team sees this task and every change you save to it. Not synced. Atlas didn't allow the change. Allow AI tools to edit your tasks in Atlas under Settings, Connected apps, then tap Retry. Retry",
    );
    expect(state(link({ state: "not_synced", error: "auth_expired" }))).toMatch(/^Not synced\. Atlas needs a new sign-in\..* Retry$/);
  });

  it("shows the value of mine that a change in Atlas replaced", () => {
    const l = link({ replaced: { title: "My title", dueDate: null, priority: "high" } });
    expect(replacedText(l)).toEqual(["Atlas changed the title. Yours was: My title", "Atlas changed the due date. Yours was: empty", "Atlas changed the priority. Yours was: High"]);
    expect(text(html(<AtlasTaskState task={task("a", { atlas: l })} />))).toContain("Atlas changed the title. Yours was: My title");
  });

  it("says when it is no longer mine", () => {
    expect(text(html(<AtlasTaskState task={task("a", { atlas: link({ state: "gone" }) })} />))).toBe("No longer yours in Atlas. It stays here, without its planned time.");
  });
});

describe("linking a project", () => {
  const actions = { addProject: later, updateProject: later, addLabel: later, updateLabel: later, deleteLabel: later };
  const linking = { linkedProjects: [1], projects: async () => [], link: later };

  it("is offered for unlinked projects while Atlas sync is on", () => {
    const h = text(html(<TaskManage projects={projects} labels={labels} actions={actions} atlas={linking} onClose={noop} />));
    expect(h).toContain("Acme linked to Atlas");
    expect(h).toContain("Home Link to Atlas");
    expect(h.match(/Link to Atlas/g)).toHaveLength(1);
    expect(html(<TaskManage projects={projects} labels={labels} actions={actions} onClose={noop} />)).not.toContain("Atlas");
  });

  it("lists the Atlas projects not linked yet, and says shared tasks stay a choice", () => {
    const h = html(
      <LinkAtlasForm
        project={projects[1]!}
        atlasProjects={[
          { id: "x", name: "Acme rollout", linkedTo: 1 },
          { id: "y", name: "Home move", linkedTo: null },
        ]}
        onLink={later}
        onCancel={noop}
      />,
    );
    expect(atlasProjectOptions([
      { id: "x", name: "Acme rollout", linkedTo: 1 },
      { id: "y", name: "Home move", linkedTo: null },
    ])).toEqual([["", "Choose a project"], ["y", "Home move"]]);
    expect(atlasProjectOptions([{ id: "x", name: "Acme rollout", linkedTo: 1 }])[0]).toEqual(["", "No Atlas project left to link"]);
    expect(atlasProjectOptions(null)).toEqual([["", "Reading Atlas…"]]);
    expect(h).not.toContain("Acme rollout");
    expect(text(h)).toContain("Tasks already in Home stay in steward until you share one.");
    expect(html(<LinkAtlasForm project={projects[1]!} atlasProjects={null} onLink={later} onCancel={noop} />)).toContain("Reading Atlas");
  });
});
