import { describe, expect, it } from "vitest";
import { audit, auditRows, migrate, openDb } from "./db.js";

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
    expect(db.prepare("SELECT count(*) AS n FROM schema_migrations").get()).toEqual({ n: 1 });
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
      (r) => r.name,
    );
    expect(tables).toEqual(expect.arrayContaining(["audit_log", "sessions", "approvals", "push_subscriptions"]));
  });
});
