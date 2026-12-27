import { describe, expect, it } from "vitest";
import { migrate, openDb } from "./db.js";
import { createStore } from "./store.js";

describe("app database", () => {
  it("creates the tables once", () => {
    const db = openDb(":memory:");
    migrate(db);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(["threads", "messages", "briefs", "conflict_notifications", "preferences", "agent_runs", "agent_events", "job_runs"]));
    expect(db.prepare("SELECT count(*) n FROM schema_migrations").get()).toEqual({ n: 2 });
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
