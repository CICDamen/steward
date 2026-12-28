import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { MIGRATIONS, migrate, openDb } from "./db.js";
import { createStore } from "./store.js";

describe("app database", () => {
  it("creates the tables once", () => {
    const db = openDb(":memory:");
    migrate(db);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(["threads", "messages", "briefs", "conflict_notifications", "preferences", "agent_runs", "agent_events", "job_runs"]));
    expect(db.prepare("SELECT count(*) n FROM schema_migrations").get()).toEqual({ n: 3 });
  });

  it("adds the tools column to a database created before it existed", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    db.exec(MIGRATIONS[0]!);
    db.prepare("INSERT INTO schema_migrations VALUES (1, 'x')").run();
    db.prepare("INSERT INTO threads (id, kind, created_at, updated_at) VALUES ('t', 'chat', 0, 0)").run();
    db.prepare("INSERT INTO messages (thread_id, role, content, created_at) VALUES ('t', 'assistant', 'old reply', 0)").run();
    migrate(db);
    const s = createStore(db);
    expect(s.messages("t")).toEqual([{ id: 1, threadId: "t", role: "assistant", content: "old reply", createdAt: 0 }]);
  });

  it("round-trips the tools an assistant reply used", () => {
    const s = createStore(openDb(":memory:"));
    const t = s.createThread("chat");
    const tools = [
      { name: "calendar_events", ok: true },
      { name: "gmail_recent_important", ok: false },
    ];
    expect(s.addMessage(t.id, "assistant", "Standup at 09:30.", tools).tools).toEqual(tools);
    s.addMessage(t.id, "assistant", "No tools.");
    const [withTools, without] = s.messages(t.id);
    expect(withTools!.tools).toEqual(tools);
    expect(without).not.toHaveProperty("tools");
  });

  it("allows one brief per local date", () => {
    const db = openDb(":memory:");
    const ins = db.prepare("INSERT INTO briefs (local_date, status, created_at) VALUES (?, 'ready', 0)");
    ins.run("2026-12-25");
    expect(() => ins.run("2026-12-25")).toThrow(/UNIQUE|PRIMARY KEY/);
  });

  it("dedupes conflict notifications per date and pair", () => {
    const db = openDb(":memory:");
    const ins = db.prepare("INSERT INTO conflict_notifications (local_date, pair_key, notified_at) VALUES (?, ?, 0)");
    ins.run("2026-12-25", "a|b");
    expect(() => ins.run("2026-12-25", "a|b")).toThrow();
    ins.run("2026-12-26", "a|b");
  });

  it("stores threads and messages in order and cascades deletes", () => {
    const db = openDb(":memory:");
    const s = createStore(db);
    const t = s.createThread("chat");
    s.addMessage(t.id, "user", "what's next?");
    s.addMessage(t.id, "assistant", "Standup at 09:30.");
    s.setSdkSession(t.id, "sess-1");
    expect(s.messages(t.id).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(s.getThread(t.id)?.sdkSessionId).toBe("sess-1");
    db.prepare("DELETE FROM threads WHERE id = ?").run(t.id);
    expect(s.messages(t.id)).toEqual([]);
  });
});
