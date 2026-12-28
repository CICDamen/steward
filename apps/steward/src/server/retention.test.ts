import { mkdirSync, mkdtempSync, existsSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuditLog } from "./audit/log.js";
import { openDb } from "./db.js";
import { runRetention } from "./retention.js";
import { createStore } from "./store.js";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-25T03:00:00Z");

describe("retention", () => {
  it("deletes only content older than the retention period", () => {
    const db = openDb(":memory:");
    let clock = NOW - 91 * DAY;
    const store = createStore(db, () => clock);
    const old = store.createThread("chat");
    store.addMessage(old.id, "user", "ancient question");
    store.setSdkSession(old.id, "sess-old");
    const longLived = store.createThread("chat");
    store.addMessage(longLived.id, "user", "old part");
    store.setSdkSession(longLived.id, "sess-long");
    clock = NOW - 89 * DAY;
    const recent = store.createThread("brief");
    store.addMessage(recent.id, "brief", "{}");
    store.setSdkSession(recent.id, "sess-recent");
    clock = NOW - DAY;
    store.addMessage(longLived.id, "user", "new part");

    const dir = mkdtempSync(join(tmpdir(), "claude-cfg-"));
    const proj = join(dir, "projects", "-data-work");
    mkdirSync(proj, { recursive: true });
    const file = (id: string, ageDays: number) => {
      const f = join(proj, `${id}.jsonl`);
      writeFileSync(f, "{}\n");
      const t = new Date(NOW - ageDays * DAY);
      utimesSync(f, t, t);
      return f;
    };
    const fOld = file("sess-old", 91);
    const fLong = file("sess-long", 1); // recently used, but holds 91-day-old history
    const fRecent = file("sess-recent", 89);
    const fOrphan = file("sess-orphan", 120);

    const r = runRetention(db, dir, 90, NOW);
    expect(r).toEqual({ messages: 2, threads: 1, sessionsReset: 2, sessionFiles: 3 });
    expect(store.getThread(old.id)).toBeNull();
    expect(store.messages(longLived.id).map((m) => m.content)).toEqual(["new part"]);
    expect(store.getThread(longLived.id)!.sdkSessionId).toBeNull();
    expect(store.messages(recent.id)).toHaveLength(1);
    expect(store.getThread(recent.id)!.sdkSessionId).toBe("sess-recent");
    expect([fOld, fLong, fRecent, fOrphan].map(existsSync)).toEqual([false, false, true, false]);
  });

  it("leaves the audit trail alone", () => {
    const db = openDb(":memory:");
    const store = createStore(db, () => NOW - 200 * DAY);
    const audit = createAuditLog(db, () => NOW - 200 * DAY);
    const t = store.createThread("chat");
    store.addMessage(t.id, "user", "old");
    const run = audit.openRun({ trigger: "chat", sessionId: t.id, threadId: t.id, model: "m" });
    audit.toolUse(run, t.id, "calendar_events");
    audit.closeRun(run, { outcome: "ok" });
    audit.closeJob(audit.openJob("retention"), "ok");
    runRetention(db, mkdtempSync(join(tmpdir(), "claude-cfg-")), 90, NOW);
    expect(store.getThread(t.id)).toBeNull();
    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect([count("agent_runs"), count("agent_events"), count("job_runs")]).toEqual([1, 1, 1]);
  });
});
