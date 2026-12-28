import type { DB } from "./db.js";

export type ThreadKind = "chat" | "brief";
export type Role = "user" | "assistant" | "brief" | "error";

export interface Thread {
  id: string;
  kind: ThreadKind;
  title: string;
  sdkSessionId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ToolUse {
  name: string;
  ok: boolean;
}

export interface Message {
  id: number;
  threadId: string;
  role: Role;
  content: string;
  createdAt: number;
  tools?: ToolUse[];
}

function parseTools(raw: string | null): ToolUse[] | undefined {
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) && v.length ? (v as ToolUse[]) : undefined;
  } catch {
    return undefined;
  }
}

interface ThreadRow {
  id: string;
  kind: ThreadKind;
  title: string;
  sdk_session_id: string | null;
  created_at: number;
  updated_at: number;
}

const toThread = (r: ThreadRow): Thread => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  sdkSessionId: r.sdk_session_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Data access for chat threads and messages. */
export function createStore(db: DB, now: () => number = Date.now) {
  return {
    createThread(kind: ThreadKind, title = "", id: string = crypto.randomUUID()): Thread {
      const t = now();
      db.prepare("INSERT INTO threads (id, kind, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, kind, title, t, t);
      return { id, kind, title, sdkSessionId: null, createdAt: t, updatedAt: t };
    },
    getThread(id: string): Thread | null {
      const r = db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as ThreadRow | undefined;
      return r ? toThread(r) : null;
    },
    /** Most recently used first. */
    listThreads(kind: ThreadKind, limit = 50): Thread[] {
      return (db.prepare("SELECT * FROM threads WHERE kind = ? ORDER BY updated_at DESC LIMIT ?").all(kind, limit) as ThreadRow[]).map(toThread);
    },
    setSdkSession(threadId: string, sessionId: string): void {
      db.prepare("UPDATE threads SET sdk_session_id = ?, updated_at = ? WHERE id = ?").run(sessionId, now(), threadId);
    },
    setTitleIfEmpty(threadId: string, title: string): void {
      db.prepare("UPDATE threads SET title = ? WHERE id = ? AND title = ''").run(title.slice(0, 80), threadId);
    },
    addMessage(threadId: string, role: Role, content: string, tools: ToolUse[] = []): Message {
      const t = now();
      const r = db
        .prepare("INSERT INTO messages (thread_id, role, content, created_at, tools) VALUES (?, ?, ?, ?, ?)")
        .run(threadId, role, content, t, tools.length ? JSON.stringify(tools) : null);
      db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(t, threadId);
      const msg: Message = { id: Number(r.lastInsertRowid), threadId, role, content, createdAt: t };
      if (tools.length) msg.tools = tools;
      return msg;
    },
    messages(threadId: string): Message[] {
      return (
        db.prepare("SELECT id, thread_id, role, content, created_at, tools FROM messages WHERE thread_id = ? ORDER BY id").all(threadId) as {
          id: number;
          thread_id: string;
          role: Role;
          content: string;
          created_at: number;
          tools: string | null;
        }[]
      ).map((m) => {
        const msg: Message = { id: m.id, threadId: m.thread_id, role: m.role, content: m.content, createdAt: m.created_at };
        const tools = parseTools(m.tools);
        if (tools) msg.tools = tools;
        return msg;
      });
    },
  };
}

export type Store = ReturnType<typeof createStore>;
