import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dragKind } from "../drop.js";
import { BLOCKS_PROBLEM, acceptFiles, base64Of, blocksProblemText, bookingUrl, dueText, emptyDraft, filterQuery, fitWithin, groupByWhen, groupTasks, minutesText, parseFilters, pasteForCapture } from "../tasks.js";
import type { Label, PlannedTime, Project, Task } from "../types.js";
import { PlanForMe, SlotList } from "./BookTime.js";
import { TimeBlocksSection } from "./Settings.js";
import { CaptureDialog, CaptureInputView, CaptureReview } from "./Capture.js";
import { TaskForm } from "./TaskForm.js";
import { TaskManage } from "./TaskManage.js";
import { Skeleton } from "./Skeleton.js";
import { BlocksLine, MoreMenu, QuickAdd, TaskFilterBar, TaskGroups } from "./Tasks.js";

const noop = () => {};
const later = async () => {};
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replace(/\s+/g, " ").trim();

const TODAY = "2027-01-04";
const projects: Project[] = [
  { id: 1, name: "Garden", archived: false },
  { id: 2, name: "House", archived: false },
  { id: 3, name: "Old", archived: true },
];
const labels: Label[] = [
  { id: 1, name: "waiting", color: "orange" },
  { id: 2, name: "phone", color: "blue" },
];
const task = (id: string, extra: Partial<Task> = {}): Task => ({ ...emptyDraft(), id, title: `Task ${id}`, status: "todo", createdAt: 0, updatedAt: 0, doneAt: null, ...extra });
const groups = (tasks: Task[], filtered = false, byProject = false) =>
  html(<TaskGroups tasks={tasks} today={TODAY} projects={projects} labels={labels} filtered={filtered} byProject={byProject} onToggle={noop} onOpen={noop} onBook={noop} />);

describe("task list", () => {
  it("groups by project with No project last, and keeps the server's order inside a group", () => {
    const tasks = [task("a", { projectId: 2 }), task("b"), task("c", { projectId: 1 }), task("d", { projectId: 2 })];
    expect(groupTasks(tasks, projects).map((g) => [g.name, g.tasks.map((t) => t.id)])).toEqual([
      ["Garden", ["c"]],
      ["House", ["a", "d"]],
      ["No project", ["b"]],
    ]);
    expect(text(groups(tasks, false, true))).toMatch(/Garden 1 Task c House 2 Task a Task d No project 1 Task b/);
  });

  it("groups by when tasks are due by default, naming the project on the row", () => {
    const due = (id: string, dueDate: string | null, extra: Partial<Task> = {}) => task(id, { dueDate, ...extra });
    const tasks = [due("a", "2027-01-03"), due("b", TODAY, { projectId: 1 }), due("c", "2027-01-11"), due("d", "2027-01-12"), due("e", null)];
    expect(groupByWhen(tasks, TODAY).map((g) => [g.name, g.tasks.map((t) => t.id)])).toEqual([
      ["Overdue", ["a"]],
      ["Today", ["b"]],
      ["Next 7 days", ["c"]],
      ["Later", ["d"]],
      ["No date", ["e"]],
    ]);
    expect(groupByWhen([due("a", "2027-01-03", { status: "done" })], TODAY).map((g) => g.name)).toEqual(["Done"]);
    expect(text(groups(tasks))).toContain("Today 1 Task b Garden Today");
  });

  it("offers to book time for open tasks only", () => {
    expect(groups([task("a")])).toContain('aria-label="Book time for Task a"');
    expect(groups([task("a", { status: "done" })])).not.toContain("Book time");
  });

  it("says overdue in words as well as colour, counting from the server's today", () => {
    expect(dueText("2027-01-03", TODAY)).toEqual({ text: "Overdue, Sun 3 Jan", overdue: true });
    expect(dueText("2026-12-31", TODAY).text).toMatch(/^Overdue, Thu,? 31 Dec 2026$/);
    expect(dueText(TODAY, TODAY)).toEqual({ text: "Today", overdue: false });
    expect(dueText("2027-01-05", TODAY).text).toBe("Tomorrow");
    expect(dueText("2027-01-08", TODAY).text).toMatch(/^Fri,? 8 Jan$/);
    expect(groups([task("a", { dueDate: "2027-01-03" })])).toMatch(/<span class="overdue">Overdue, Sun,? 3 Jan<\/span>/);
    expect(groups([task("a", { dueDate: "2027-01-03", status: "done" })])).not.toMatch(/overdue/i);
  });

  it("shows priority, estimate and labels, and names each button after its task", () => {
    const h = groups([task("a", { priority: "high", estimateMinutes: 90, labelIds: [2], status: "in_progress" })]);
    expect(text(h)).toContain("In progress High 1 h 30 min phone");
    expect(h).toContain('aria-label="Finish Task a"');
    expect(groups([task("a", { status: "done" })])).toContain('aria-label="Reopen Task a"');
    expect(minutesText(45)).toBe("45 min");
    expect(minutesText(120)).toBe("2 h");
  });

  it("explains an empty list", () => {
    expect(text(groups([]))).toContain("No open tasks.");
    expect(groups([])).toContain('class="empty-state"');
    expect(text(groups([], true))).toBe("No tasks match these filters.");
    expect(text(groups([], true))).toBe("No tasks match these filters.");
  });
});

describe("task filters", () => {
  it("survive a reload through the address, and drop values that make no sense", () => {
    const f = { project: "2", label: "1", status: "done", group: "project" };
    expect(filterQuery(f)).toBe("?project=2&label=1&status=done&group=project");
    expect(parseFilters(filterQuery(f))).toEqual(f);
    expect(parseFilters("?project=none")).toEqual({ project: "none", label: "", status: "", group: "" });
    expect(parseFilters("?project=x&label=-1&status=later&group=x")).toEqual({ project: "", label: "", status: "", group: "" });
    expect(filterQuery(parseFilters(""))).toBe("");
  });

  it("show the chosen values, and an archived project only when it is chosen", () => {
    const bar = (search: string) => html(<TaskFilterBar filters={parseFilters(search)} projects={projects} labels={labels} onChange={noop} />);
    expect(bar("?project=2")).toMatch(/aria-label="Project"[^>]*><span class="select-value">House/);
    expect(bar("")).not.toContain("Old");
    expect(bar("?project=3")).toContain("Old");
    // Each chip names its current value, and marks one that narrows the list.
    const chips = [...bar("?project=2&group=project").matchAll(/class="filter-chip[^"]*"[^>]*><span class="select-value">([^<]*)/g)].map((m) => m[1]);
    expect(chips).toEqual(["House", "All labels", "Open", "By project"]);
    expect(bar("?project=2")).toMatch(/class="filter-chip active"[^>]*><span class="select-value">House/);
    expect(bar("")).not.toContain("active");
  });
});

describe("task form", () => {
  const form = (t: Task | null, projectId: number | null = null) =>
    html(<TaskForm task={t} projectId={projectId} projects={projects} labels={labels} onSave={later} onDelete={later} onClose={noop} />);

  it("has every field, and Delete only for an existing task", () => {
    const h = form(task("a", { notes: "side door", projectId: 2, dueDate: "2027-01-08", priority: "urgent", labelIds: [1], estimateMinutes: 30 }));
    expect(h).toContain('value="Task a"');
    expect(h).toContain("side door");
    expect(h).toMatch(/Project<button[^>]*role="combobox"[^>]*><span class="select-value">House/);
    expect(h).toContain('value="2027-01-08"');
    expect(h).toMatch(/Priority<button[^>]*><span class="select-value">Urgent/);
    expect(h).toMatch(/aria-pressed="true"><span class="label-dot" data-color="orange"><\/span>waiting/);
    expect(h).toMatch(/aria-pressed="false"><span class="label-dot" data-color="blue"><\/span>phone/);
    expect(h).toContain('value="30"');
    expect(text(h)).toContain("Status");
    expect(text(h)).toContain("Delete");
    expect(text(form(null))).not.toContain("Delete");
  });

  it("invites a dropped image on a new task only when it can take one", () => {
    const h = html(<TaskForm task={null} projects={projects} labels={labels} onCapture={noop} onSave={later} onDelete={later} onClose={noop} />);
    expect(text(h)).toContain("Drag an image or text here to create tasks from it");
    expect(text(form(null))).not.toContain("Drag an image");
  });

  it("starts a new task in the project the list is filtered on", () => {
    expect(form(null, 1)).toMatch(/Project<button[^>]*><span class="select-value">Garden/);
  });

  it("is a dialog, so single-key shortcuts are off while it is open", () => {
    expect(form(null)).toMatch(/^<dialog class="modal[ "]/);
  });
});

describe("block time", () => {
  const slot = (start: string, end: string) => ({ start: `2027-01-${start}:00+01:00`, end: `2027-01-${end}:00+01:00` });
  const row = (planned: PlannedTime, extra: Partial<Task> = {}) =>
    text(
      html(
        <TaskGroups
          tasks={[task("a", { blockTime: true, ...extra })]}
          today={TODAY}
          projects={projects}
          labels={labels}
          filtered={false}
          timeBlocks={{ outcome: "ok", reason: null, tasks: { a: planned } }}
          onToggle={noop}
          onOpen={noop}
          onBook={noop}
        />,
      ),
    );
  const plan = (t: Task, planned?: PlannedTime) => text(html(<PlanForMe task={t} planned={planned} today={TODAY} onPlan={later} />));

  it("shows the next planned time and how many more there are", () => {
    const blocks = [slot("05T09:00", "05T11:00"), slot("06T09:00", "06T11:00"), slot("07T09:00", "07T11:00")];
    expect(row({ blocks, note: null })).toMatch(/Planned: \S.* 09:00.*11:00 and 2 more/);
    expect(row({ blocks, note: null }, { status: "done" })).not.toContain("Planned");
  });

  it("says what is wrong with a plan", () => {
    expect(row({ blocks: [slot("05T09:00", "05T10:00")], note: "late" })).toContain("Doesn't fit before the due date");
    expect(row({ blocks: [], note: "no_slot" })).toContain("No free time found");
    expect(row({ blocks: [], note: "used_up" })).toContain("Planned time used");
  });

  it("offers the switch only while time blocking is on", () => {
    const form = (canBlock: boolean) => html(<TaskForm task={task("a")} projectId={null} projects={projects} labels={labels} canBlock={canBlock} onSave={later} onDelete={later} onClose={noop} />);
    expect(text(form(true))).toContain("Block time");
    expect(text(form(false))).not.toContain("Block time");
    // The explanation sits behind an info button beside the checkbox, folded.
    expect(form(true)).toMatch(/Block time<\/span><\/label><button type="button" class="icon-btn info-btn" aria-label="About blocking time"[^>]*aria-expanded="false"/);
    expect(form(true)).toMatch(/hidden="">steward plans this time/);
  });

  it("offers to plan, to stop, and to add time once it is used", () => {
    expect(plan(task("a"))).toMatch(/Plan it for me .*30 min in total/);
    // The explanation sits behind an info button beside "Plan it for me", folded.
    const planHtml = html(<PlanForMe task={task("a")} planned={undefined} today={TODAY} onPlan={later} />);
    expect(planHtml).toMatch(/Plan it for me<\/button><button type="button" class="icon-btn info-btn" aria-label="About planning"[^>]*aria-expanded="false"/);
    expect(planHtml).toMatch(/hidden="">steward puts a private event/);
    const plannedHtml = html(<PlanForMe task={task("a", { blockTime: true })} planned={undefined} today={TODAY} onPlan={later} />);
    expect(plannedHtml).toMatch(/Stop planning<\/button><\/div><button type="button" class="icon-btn info-btn" aria-label="About moving the time"[^>]*aria-expanded="false"/);
    expect(plannedHtml).toMatch(/hidden="">Drag the event in Google Calendar/);
    expect(plan(task("a", { blockTime: true }))).toContain("looking for time");
    const used = plan(task("a", { blockTime: true, estimateMinutes: 60 }), { blocks: [], note: "used_up" });
    expect(used).toContain("Add 30 minutes");
    expect(used).toContain("Stop planning");
  });

  it("offers to remove all blocks only when there are any", () => {
    expect(text(html(<TimeBlocksSection upcoming={2} onRemove={later} />))).toContain("Remove all future blocks");
    expect(html(<TimeBlocksSection upcoming={0} onRemove={later} />)).not.toContain("<button");
  });
});

describe("project and label management", () => {
  it("offers rename and archive or restore, and edit and delete", () => {
    const actions = { addProject: later, updateProject: later, addLabel: later, updateLabel: later, deleteLabel: later };
    const h = html(<TaskManage projects={projects} labels={labels} actions={actions} onClose={noop} />);
    for (const name of ["Rename House", "Archive House", "Restore Old", "Edit waiting", "Delete waiting"]) expect(h).toContain(`aria-label="${name}"`);
  });
});

describe("pasting on the page", () => {
  const el = (tagName: string) => ({ tagName }) as unknown as Element;
  const data = (t: string, files: File[] = []) => ({ files: files as unknown as FileList, getData: () => t });
  const png = new File(["x"], "shot.png", { type: "image/png" });

  it("opens the capture box with the text or the image", () => {
    expect(pasteForCapture(el("BODY"), false, data("buy paint"))).toEqual({ text: "buy paint", files: [] });
    expect(pasteForCapture(null, false, data("shot.png", [png]))).toEqual({ text: "", files: [png] });
  });

  it("leaves a paste into a field, an open dialog and an empty clipboard alone", () => {
    expect(pasteForCapture(el("TEXTAREA"), false, data("notes"))).toBeNull();
    expect(pasteForCapture(el("BODY"), true, data("notes"))).toBeNull();
    expect(pasteForCapture(el("BODY"), false, data("  "))).toBeNull();
    expect(pasteForCapture(el("BODY"), false, null)).toBeNull();
  });
});

describe("dropping", () => {
  it("takes files and text from elsewhere, and leaves what I drag inside steward alone", () => {
    expect(dragKind(["Files", "text/plain"], false)).toBe("files");
    expect(dragKind(["text/plain", "text/html"], false)).toBe("text");
    expect(dragKind(["text/plain"], true)).toBeNull();
    expect(dragKind(["application/x-thing"], false)).toBeNull();
    expect(dragKind(undefined, false)).toBeNull();
  });
});

describe("capture", () => {
  const image = { id: "i1", name: "shot.png", dataUrl: "data:image/png;base64,AAAA" };
  const input = (extra: object = {}) =>
    html(<CaptureInputView text="" images={[]} error={null} busy={false} onText={noop} onFiles={noop} onRemoveImage={noop} onSubmit={noop} onManual={noop} {...extra} />);

  it("keeps the text and images next to the reason when a run fails, and offers adding by hand", () => {
    const h = input({ text: "call the notary", images: [image], error: "Steward could not reach the model." });
    expect(h).toContain("call the notary</textarea>");
    expect(h).toContain('alt="shot.png"');
    expect(text(h)).toContain("Steward could not reach the model. Add a task by hand");
    expect(h).toMatch(/<button type="submit">Make tasks/);
  });

  it("can't be sent empty or twice", () => {
    expect(input()).toMatch(/<button type="submit" disabled="">Make tasks/);
    expect(input({ text: "x", busy: true })).toMatch(/<button type="submit" disabled="">Reading…/);
  });

  it("is a dialog that opens with the pasted text", () => {
    const h = html(<CaptureDialog initial={{ text: "buy paint", files: [] }} projects={projects} labels={labels} onSave={later} onManual={noop} onClose={noop} />);
    expect(h).toMatch(/^<dialog class="modal full-screen"/);
    expect(h).toContain("buy paint</textarea>");
  });

  it("refuses other file types and a sixth image, and says why", () => {
    const f = (type: string) => ({ type });
    expect(acceptFiles([f("application/pdf")], 0)).toEqual({ accepted: [], error: "Only JPEG, PNG, GIF and WebP images work here." });
    expect(acceptFiles([f("image/png"), f("image/png")], 4)).toEqual({ accepted: [f("image/png")], error: "The limit is 5 images." });
    expect(acceptFiles([f("image/webp")], 0)).toEqual({ accepted: [f("image/webp")], error: null });
  });

  it("scales large images down and leaves small ones", () => {
    expect(fitWithin(5152, 2000)).toEqual({ width: 2576, height: 1000 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10_000, 1)).toEqual({ width: 2576, height: 1 });
    expect(base64Of(image.dataUrl)).toBe("AAAA");
  });

  it("shows every draft for review with its estimate as a suggestion", () => {
    const review = (n: number) =>
      html(
        <CaptureReview
          drafts={Array.from({ length: n }, (_, i) => ({ ...emptyDraft(), key: `k${i}`, title: `Draft ${i}`, estimateMinutes: i === 0 ? 20 : null }))}
          projects={projects}
          labels={labels}
          error={null}
          busy={false}
          onChange={noop}
          onSave={noop}
          onBack={noop}
        />,
      );
    expect(text(review(3))).toContain("Save 3 tasks");
    expect(review(3).match(/Minutes \(suggested\)/g)).toHaveLength(1);
    expect(review(3)).toContain('aria-label="Remove Draft 2"');
    expect(text(review(1))).toContain("Save task");
    expect(text(review(0))).toBe("No tasks were found. Back");
  });
});

describe("booking time", () => {
  const slots = [
    { start: "2027-01-04T14:00:00+01:00", end: "2027-01-04T15:00:00+01:00" },
    { start: "2027-01-05T09:00:00+01:00", end: "2027-01-05T10:00:00+01:00" },
  ];
  const list = (extra: object = {}) => html(<SlotList title="Paint & sand" slots={slots} failed={false} today={TODAY} dueDate={null} {...extra} />);

  it("opens Google Calendar with the title and time, and nothing else from the task", () => {
    const u = new URL(bookingUrl("Paint & sand", slots[0]));
    expect(u.origin + u.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(Object.fromEntries(u.searchParams)).toEqual({ action: "TEMPLATE", text: "Paint & sand", dates: "20270104T130000Z/20270104T140000Z" });
    expect(new URL(bookingUrl("x")).searchParams.has("dates")).toBe(false);
  });

  it("lists the free times and says which are after the due date", () => {
    expect(text(list())).toBe("Today 14:00–15:00 Tomorrow 09:00–10:00");
    expect(text(list({ dueDate: TODAY }))).toBe("Today 14:00–15:00 Tomorrow 09:00–10:00 after the due date");
    expect(text(list({ dueDate: "2027-01-03" }))).not.toContain("after the due date");
  });

  it("still lets me book when there is no free time or no calendar", () => {
    expect(text(list({ slots: [] }))).toContain("No free time of this length");
    expect(text(list({ slots: null, failed: true }))).toBe("Your calendar could not be read. Pick a time in Google Calendar");
    expect(text(list({ slots: null }))).toBe("Looking for free time…");
  });

  it("adds a task from its title", () => {
    expect(html(<QuickAdd onAdd={later} />)).toContain('<input data-task-add="true" aria-label="Add a task"');
    // The round + beside the box opens the full form, when the page offers it.
    expect(html(<QuickAdd onAdd={later} />)).not.toContain("New task");
    expect(html(<QuickAdd onAdd={later} onNew={noop} />)).toContain('aria-label="New task"');
  });

  it("outlines the page while it loads, and still says Loading to a screen reader", () => {
    const h = html(<Skeleton kind="list" />);
    expect(h).toContain('role="status"');
    expect(text(h)).toBe("Loading…");
    expect(h.match(/class="skeleton-row"/g)).toHaveLength(5);
  });

  it("draws each row as a body over a swipe layer that only appears mid-swipe", () => {
    const h = groups([task("a")]);
    expect(h).toContain('<li class="task"><div class="task-body">');
    expect(h).not.toContain("task-swipe");
  });

  it("gives a dialog a handle to drag it down by, shown on phones only", () => {
    expect(html(<TaskManage projects={projects} labels={labels} actions={{} as never} onClose={noop} />)).toContain('<div class="sheet-grabber" aria-hidden="true">');
  });

  it("opens the task form as a full-screen page on phones, with no handle to drag", () => {
    const h = html(<TaskForm task={null} projects={projects} labels={labels} onSave={later} onDelete={later} onClose={noop} />);
    expect(h).toContain('<dialog class="modal full-screen"');
    expect(h).not.toContain("sheet-grabber");
  });

  it("lights up a task just added, and only that one", () => {
    const h = html(<TaskGroups tasks={[task("a"), task("b")]} today={TODAY} projects={projects} labels={labels} filtered={false} freshId="b" onToggle={noop} onOpen={noop} onBook={noop} />);
    expect(h.match(/class="task fresh"/g)).toHaveLength(1);
    expect(h.indexOf('class="task fresh"')).toBeGreaterThan(h.indexOf("Task a"));
  });

  it("keeps less used actions behind a closed ⋯ menu", () => {
    const h = html(<MoreMenu label="More task actions" items={[["Projects and labels", noop]]} />);
    expect(h).toContain('aria-label="More task actions" aria-haspopup="menu" aria-expanded="false"');
    expect(h).not.toContain("Projects and labels");
  });
});

describe("time blocking problem", () => {
  it("says Google needs a new sign-in and how to fix it", () => {
    const t = text(html(<BlocksLine status={{ outcome: "calendar_error", reason: "auth_expired", tasks: {} }} />));
    expect(t).toBe("Google needs a new sign-in, so planned times may be out of date. Run auth:google on your laptop and update the gateway-google Secret.");
  });

  it("says when steward couldn't reach its gateway", () => {
    expect(blocksProblemText({ outcome: "calendar_error", reason: "gateway_unreachable", tasks: {} })).toMatch(/^steward couldn't reach its gateway/);
  });

  it("names the cause of a failed write too", () => {
    expect(blocksProblemText({ outcome: "write_error", reason: "auth_expired", tasks: {} })).toMatch(/^Google needs a new sign-in/);
  });

  it("falls back to the general text when the cause is unknown", () => {
    expect(blocksProblemText({ outcome: "calendar_error", reason: null, tasks: {} })).toBe(BLOCKS_PROBLEM.calendar_error);
    expect(blocksProblemText({ outcome: "write_error", reason: null, tasks: {} })).toBe(BLOCKS_PROBLEM.write_error);
  });

  it("shows nothing after a good check, or while time blocking is off", () => {
    expect(html(<BlocksLine status={{ outcome: "ok", reason: null, tasks: {} }} />)).toBe("");
    expect(html(<BlocksLine status={null} />)).toBe("");
  });
});
