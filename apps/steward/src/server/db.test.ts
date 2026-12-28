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
    expect(tables).toEqual(expect.arrayContaining(["draft_runs", "draft_items", "style_rules", "style_examples", "style_proposals", "style_rejected"]));
    expect(tables).not.toContain("agent_runs_next");
    expect(tables).not.toContain("job_runs_next");
    expect(db.prepare("SELECT count(*) n FROM schema_migrations").get()).toEqual({ n: MIGRATIONS.length });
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

  it("keeps the audit trail when it widens the run and job names, and keeps it append-only", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    MIGRATIONS.slice(0, 3).forEach((sql, i) => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations VALUES (?, 'x')").run(i + 1);
    });
    db.prepare("INSERT INTO agent_runs (id, trigger, session_id, model, started_at) VALUES ('r1', 'brief', 's', 'm', 't')").run();
    db.prepare("INSERT INTO job_runs (id, job, started_at) VALUES ('j1', 'retention', 't')").run();
    migrate(db);
    expect(db.prepare("SELECT seq, id, trigger FROM agent_runs").all()).toEqual([{ seq: 1, id: "r1", trigger: "brief" }]);
    expect(db.prepare("SELECT seq, id, job FROM job_runs").all()).toEqual([{ seq: 1, id: "j1", job: "retention" }]);
    db.prepare("INSERT INTO agent_runs (id, trigger, session_id, model, started_at) VALUES ('r2', 'drafts', 's', 'm', 't')").run();
    db.prepare("INSERT INTO agent_runs (id, trigger, session_id, model, started_at) VALUES ('r3', 'style', 's', 'm', 't')").run();
    db.prepare("INSERT INTO job_runs (id, job, started_at) VALUES ('j2', 'drafts', 't')").run();
    expect(() => db.prepare("INSERT INTO agent_runs (id, trigger, session_id, model, started_at) VALUES ('r4', 'other', 's', 'm', 't')").run()).toThrow(/CHECK/);
    expect(() => db.prepare("DELETE FROM agent_runs").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM job_runs").run()).toThrow(/append-only/);
    expect(() => db.prepare("UPDATE agent_runs SET trigger = 'chat' WHERE id = 'r1'").run()).toThrow(/append-only/);
    db.prepare("UPDATE job_runs SET ended_at = 'u', outcome = 'ok' WHERE id = 'j2'").run();
    expect(() => db.prepare("UPDATE job_runs SET detail = 'x' WHERE id = 'j2'").run()).toThrow(/append-only/);
  });

  it("deletes a run's items with the run", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO draft_runs (id, trigger, started_at, status) VALUES ('d1', 'manual', 0, 'ok')").run();
    db.prepare(
      "INSERT INTO draft_items (run_id, thread_id, message_id, sender, subject, received_at, outcome, created_at) VALUES ('d1', 't', 'm', 'a', 's', 'r', 'skipped', 0)",
    ).run();
    db.prepare("DELETE FROM draft_runs").run();
    expect(db.prepare("SELECT count(*) n FROM draft_items").get()).toEqual({ n: 0 });
  });
});
