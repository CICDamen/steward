import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { GENESIS_HASH, audit, auditRows, chainHash, migrate, openDb, verifyChain } from "./db.js";

describe("gateway database", () => {
  it("keeps audit_log append-only", () => {
    const db = openDb(":memory:");
    audit(db, { kind: "tool_call", sessionId: "s1", tool: "t", decision: "allow", reason: "allowed", tainted: false });
    expect(() => db.prepare("UPDATE audit_log SET decision = 'deny'").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM audit_log").run()).toThrow(/append-only/);
    expect(auditRows(db)).toHaveLength(1);
    expect(auditRows(db)[0]).toMatchObject({ decision: "allow", tainted: 0 });
  });

  it("applies migrations once", () => {
    const db = openDb(":memory:");
    migrate(db);
    migrate(db);
    expect(db.prepare("SELECT count(*) AS n FROM schema_migrations").get()).toEqual({ n: 4 });
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
      (r) => r.name,
    );
    expect(tables).toEqual(
      expect.arrayContaining(["audit_log", "sessions", "approvals", "push_subscriptions", "audit_chain", "reply_drafts"]),
    );
  });

  it("keeps no mail content in reply_drafts: ids, a hash and bookkeeping only", () => {
    const db = openDb(":memory:");
    const columns = (db.prepare("PRAGMA table_info(reply_drafts)").all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(["thread_id", "answered_message_id", "draft_id", "content_hash", "created_at", "resolved"]);
  });

  it("backfills the chain for records written before it existed", () => {
    const db = new Database(":memory:");
    migrate(db, 1);
    const ins = db.prepare("INSERT INTO audit_log (ts, kind, tool, decision) VALUES (?, 'tool_call', ?, 'allow')");
    ins.run("2026-12-01T00:00:00.000Z", "a");
    ins.run("2026-12-01T00:00:01.000Z", "b");
    migrate(db);
    const chain = db.prepare("SELECT * FROM audit_chain ORDER BY audit_id").all() as { audit_id: number; prev_hash: string; hash: string }[];
    expect(chain.map((c) => c.audit_id)).toEqual([1, 2]);
    expect(chain[0]!.prev_hash).toBe(GENESIS_HASH);
    expect(chain[1]!.prev_hash).toBe(chain[0]!.hash);
    expect(verifyChain(db)).toEqual({ ok: true, count: 2 });
    audit(db, { kind: "push_sent" });
    expect(verifyChain(db)).toEqual({ ok: true, count: 3 });
  });

  it("keeps audit_chain append-only", () => {
    const db = openDb(":memory:");
    audit(db, { kind: "push_sent" });
    expect(() => db.prepare("UPDATE audit_chain SET hash = 'x'").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM audit_chain").run()).toThrow(/append-only/);
  });

  it("links each new record to the previous hash, also inside an outer transaction", () => {
    const db = openDb(":memory:");
    const first = audit(db, { kind: "tool_call", tool: "t", decision: "allow" });
    const second = db.transaction(() => audit(db, { kind: "tool_outcome", tool: "t", outcome: "ok" }))();
    const rows = db.prepare("SELECT * FROM audit_chain ORDER BY audit_id").all() as { audit_id: number; prev_hash: string; hash: string }[];
    expect(rows.map((r) => r.audit_id)).toEqual([first, second]);
    expect(rows[1]!.prev_hash).toBe(rows[0]!.hash);
    expect(rows[1]!.hash).toBe(chainHash(rows[0]!.hash, auditRows(db)[1]!));
  });

  it("reports the first record whose hash no longer matches", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 4; i++) audit(db, { kind: "tool_call", tool: `t${i}`, decision: "allow" });
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET decision = 'deny' WHERE id = 3").run();
    expect(verifyChain(db)).toEqual({ ok: false, count: 2, firstBadId: 3 });
  });

  it("reports a removed record", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 3; i++) audit(db, { kind: "push_sent" });
    db.pragma("foreign_keys = OFF"); // the chain's foreign key blocks this delete too
    db.exec("DROP TRIGGER audit_log_no_delete");
    db.prepare("DELETE FROM audit_log WHERE id = 3").run();
    expect(verifyChain(db)).toMatchObject({ ok: false, firstBadId: 3 });
  });
});
