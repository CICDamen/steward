import type { AuditPage, AuditSummary, SessionTrace, Verification, WindowName } from "./audit.js";
import type { DraftRun, DraftsLatest, HomeContext, Message, StyleMemory, StyleRule, Thread } from "./types.js";

async function ok(res: Response): Promise<void> {
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
  return (await res.json()) as T;
}
const post = (path: string, body?: unknown) =>
  fetch(path, {
    method: "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

export const api = {
  home: () => fetch("/api/home").then((r) => json<HomeContext>(r)),
  threads: () => fetch("/api/threads").then((r) => json<{ threads: Thread[] }>(r)),
  thread: (id: string) => fetch(`/api/threads/${id}`).then((r) => json<{ thread: Thread; messages: Message[] }>(r)),
  newThread: () => post("/api/threads").then((r) => json<{ thread: Thread }>(r)),
  briefToday: () => fetch("/api/briefs/today").then((r) => json<{ date: string; status: string; threadId: string | null }>(r)),
  retryBrief: () => post("/api/briefs/today/retry").then((r) => json<{ date: string; status: string; threadId: string | null }>(r)),
  conflictsToday: () => fetch("/api/conflicts/today").then((r) => json<{ date: string; conflicts: import("./types.js").ConflictPair[] }>(r)),
  vapidKey: () => fetch("/api/push/vapid-public-key").then((r) => json<{ publicKey: string }>(r)),
  devices: () => fetch("/api/push/devices").then((r) => json<{ devices: import("./types.js").Device[] }>(r)),
  addDevice: (sub: PushSubscriptionJSON) => post("/api/push/devices", sub).then((r) => json<{ device: import("./types.js").Device }>(r)),
  removeDevice: (id: string) => fetch(`/api/push/devices/${id}`, { method: "DELETE" }),
  testPush: () => post("/api/push/test").then((r) => json<unknown>(r)),
  auditEvents: (query: string) => fetch(`/api/audit/events?${query}`).then((r) => json<AuditPage>(r)),
  auditSummary: (window: WindowName) => fetch(`/api/audit/summary?window=${window}`).then((r) => json<AuditSummary>(r)),
  auditSession: (id: string) => fetch(`/api/audit/sessions/${encodeURIComponent(id)}`).then((r) => json<SessionTrace>(r)),
  auditVerify: () => fetch("/api/audit/verify").then((r) => json<Verification>(r)),
  auditUnseen: () => fetch("/api/audit/unseen").then((r) => json<{ since: string; refusals: number }>(r)),
  auditSeen: () => post("/api/audit/seen").then((r) => json<{ since: string }>(r)),
  auditExportUrl: (query: string) => `/api/audit/export?${query}`,
  draftsLatest: () => fetch("/api/drafts/latest").then((r) => json<DraftsLatest>(r)),
  draftRun: (id: string) => fetch(`/api/drafts/runs/${encodeURIComponent(id)}`).then((r) => json<DraftRun>(r)),
  runDraftsNow: () => post("/api/drafts/run").then((r) => json<{ started: boolean }>(r)),
  draftFeedback: (itemId: number, text: string) => post(`/api/drafts/items/${itemId}/feedback`, { text }).then((r) => json<StyleRule>(r)),
  style: () => fetch("/api/style").then((r) => json<StyleMemory>(r)),
  addRule: (text: string) => post("/api/style/rules", { text }).then((r) => json<StyleRule>(r)),
  updateRule: (id: number, text: string) =>
    fetch(`/api/style/rules/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }).then((r) =>
      json<StyleRule>(r),
    ),
  deleteRule: (id: number) => fetch(`/api/style/rules/${id}`, { method: "DELETE" }).then(ok),
  deleteExample: (id: number) => fetch(`/api/style/examples/${id}`, { method: "DELETE" }).then(ok),
  acceptProposal: (id: number, text?: string) => post(`/api/style/proposals/${id}/accept`, text === undefined ? {} : { text }).then((r) => json<StyleRule>(r)),
  rejectProposal: (id: number) => post(`/api/style/proposals/${id}/reject`).then(ok),
};

export type StreamEvent =
  | { event: "text"; data: { delta: string } }
  | { event: "tool"; data: { id: string; name: string; label: string; icon: string } }
  | { event: "tool_result"; data: { id: string; ok: boolean } }
  | { event: "done"; data: { message: Message } }
  | { event: "error"; data: { kind: string; retryable: boolean; message: Message } };

/** Parses a text/event-stream body into events. */
export async function* readSSE(res: Response): AsyncGenerator<StreamEvent> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length) yield { event, data: JSON.parse(data.join("\n")) } as StreamEvent;
    }
  }
}

/** Sends a message (or retries) and yields the reply stream. */
export async function* send(threadId: string, text: string | null): AsyncGenerator<StreamEvent> {
  const res = text === null ? await post(`/api/threads/${threadId}/retry`) : await post(`/api/threads/${threadId}/messages`, { text });
  if (!res.ok || !res.headers.get("content-type")?.includes("text/event-stream")) {
    throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  yield* readSSE(res);
}
