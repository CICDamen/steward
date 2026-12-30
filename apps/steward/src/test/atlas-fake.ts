// Atlas behind the gateway's five app-only tools, in memory, for the Atlas sync tests. Writes follow
// Atlas: an external ID makes a repeated create an update, and a board write needs an approval for
// exactly its arguments, used once.
import type { GatewayClient, ToolResult } from "../server/gateway.js";

export const ME = "p-me";
/** Atlas names assignees by name, not people ID. */
export const ME_NAME = "Me";
export const BOARD = "proj-1";

export interface FakeTask {
  id: string;
  projectId: string | null;
  projectName: string | null;
  externalId: string | null;
  title: string;
  status: string;
  priority: string | null;
  dueDate: string | null;
  labels: string[];
  assignees: string[];
  notes: string | null;
}

export const personal = (id: string, over: Partial<FakeTask> = {}): FakeTask => ({
  id,
  projectId: null,
  projectName: null,
  externalId: null,
  title: `Personal ${id}`,
  status: "todo",
  priority: null,
  dueDate: null,
  labels: [],
  assignees: [],
  notes: null,
  ...over,
});

export const boardTask = (id: string, over: Partial<FakeTask> = {}): FakeTask => ({
  ...personal(id),
  projectId: BOARD,
  projectName: "Acme rollout",
  title: `Board ${id}`,
  status: "backlog",
  priority: "Medium",
  assignees: [ME_NAME],
  ...over,
});

const PROJECT = {
  id: BOARD,
  name: "Acme rollout",
  columns: [
    { key: "backlog", name: "Backlog", category: "todo" },
    { key: "doing", name: "Doing", category: "in_progress" },
    { key: "c-review", name: "Client review", category: "in_progress" },
    { key: "done", name: "Done", category: "done" },
  ],
  priorities: ["Low", "Medium", "High"],
  labels: ["client"],
  team: [
    { peopleId: ME, name: ME_NAME, email: "me@example.com" },
    { peopleId: "p-sam", name: "Sam", email: "sam@example.com" },
  ],
};

const READS = new Set(["atlas_my_tasks", "atlas_task", "atlas_projects"]);
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v);

export function fakeAtlas() {
  const atlas = {
    tasks: [] as FakeTask[],
    /** Tasks that left my list but still exist, by ID. */
    elsewhere: new Map<string, FakeTask>(),
    /** Answers a tool with this error message instead. */
    fail: {} as Record<string, string>,
    calls: [] as { session: string; name: string; args: Record<string, unknown> }[],
    approvals: [] as { session: string; name: string; key: string; used: boolean }[],
  };
  let nextId = 1;
  const find = (id: unknown) => atlas.tasks.find((x) => x.id === id) ?? atlas.elsewhere.get(id as string);
  const apply = (t: FakeTask, a: Record<string, unknown>) => {
    if (typeof a.title === "string") t.title = a.title;
    if ("notes" in a) t.notes = (a.notes as string | null) ?? null;
    if ("dueDate" in a) t.dueDate = a.dueDate as string | null;
    if ("priority" in a) t.priority = a.priority as string | null;
    if (typeof a.status === "string") t.status = a.status;
    if (a.done === true) t.status = "done";
    if (a.done === false) t.status = t.projectId ? "backlog" : "todo";
    if (Array.isArray(a.labels)) t.labels = (a.labels as { name: string }[]).map((l) => l.name);
    if (Array.isArray(a.assigneePeopleIds)) t.assignees = (a.assigneePeopleIds as string[]).map((id) => PROJECT.team.find((m) => m.peopleId === id)?.name ?? id);
  };

  const answer = (session: string, name: string, args: Record<string, unknown>): ToolResult => {
    if (atlas.fail[name]) return { ok: false, message: atlas.fail[name] };
    const strip = ({ notes: _, ...t }: FakeTask) => t;
    if (name === "atlas_my_tasks") return { ok: true, data: { tasks: atlas.tasks.map(strip) } };
    if (name === "atlas_projects" && !args.projectId) return { ok: true, data: { projects: [{ id: BOARD, name: PROJECT.name, accountName: null }, { id: "proj-2", name: "Internal", accountName: null }] } };
    if (name === "atlas_projects") return args.projectId === BOARD ? { ok: true, data: { project: PROJECT } } : { ok: false, message: "not_found: no" };
    if (name === "atlas_task") {
      const t = find(args.id);
      return t ? { ok: true, data: { task: t } } : { ok: false, message: "not_found: Atlas has no such task or project, or I can't see it." };
    }
    if (name === "atlas_personal_task_update") {
      const t = find(args.id);
      if (!t || t.projectId) return { ok: false, message: "not_found: Atlas has no such task or project, or I can't see it." };
      apply(t, args);
      return { ok: true, data: { id: t.id, created: false } };
    }
    if (name === "atlas_board_task_write") {
      const key = canonical({ tool: name, args });
      const approval = atlas.approvals.find((a) => !a.used && a.session === session && a.key === key);
      if (!approval) return { ok: false, message: "Approval required: no unused approval matches this exact change. The action was not performed." };
      approval.used = true;
      const existing = args.id ? find(args.id) : atlas.tasks.find((t) => t.externalId === args.externalId);
      if (existing) {
        apply(existing, args);
        return { ok: true, data: { id: existing.id, created: false } };
      }
      const t = boardTask(`new-${nextId++}`, { externalId: args.externalId as string, title: "", labels: [], assignees: [], priority: null, status: "backlog" });
      apply(t, args);
      atlas.tasks.push(t);
      return { ok: true, data: { id: t.id, created: true } };
    }
    return { ok: false, message: `unexpected tool ${name}` };
  };

  const gateway: GatewayClient = {
    callTool: () => Promise.reject(new Error("agent endpoint not used")),
    callAppTool: async (session, name, args) => {
      atlas.calls.push({ session, name, args });
      return answer(session, name, args);
    },
    approve: async (from, session, name, args) => {
      if (!(from?.request instanceof Request) || from.request.method === "GET") return { ok: false, message: "approvals come only from my own requests" };
      atlas.approvals.push({ session, name, key: canonical({ tool: name, args }), used: false });
      return { ok: true, approvalId: `ap-${atlas.approvals.length}`, expiresAt: "2027-01-04T10:00:00Z" };
    },
    pushRequest: () => Promise.reject(new Error("unused")),
    sendPush: async () => false,
    audit: () => Promise.reject(new Error("unused")),
  };
  const writes = () => atlas.calls.filter((c) => !READS.has(c.name));
  return { atlas, gateway, writes };
}
