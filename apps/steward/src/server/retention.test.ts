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

    const r = runRetention(db, dir, { chatDays: 90, transcriptDays: 90 }, NOW);
    expect(r).toEqual({ messages: 2, threads: 1, sessionsReset: 2, sessionFiles: 3 });
    expect(store.getThread(old.id)).toBeNull();
    expect(store.messages(longLived.id).map((m) => m.content)).toEqual(["new part"]);
    expect(store.getThread(longLived.id)!.sdkSessionId).toBeNull();
    expect(store.messages(recent.id)).toHaveLength(1);
    expect(store.getThread(recent.id)!.sdkSessionId).toBe("sess-recent");
    expect([fOld, fLong, fRecent, fOrphan].map(existsSync)).toEqual([false, false, true, false]);
  });

  describe("transcripts", () => {
    const setup = () => {
      const db = openDb(":memory:");
      let clock = NOW;
      const store = createStore(db, () => clock);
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
      /** A chat thread started `startedDays` ago whose last turn was `lastDays` ago, with its transcript file. */
      const thread = (session: string, startedDays: number, lastDays: number) => {
        clock = NOW - startedDays * DAY;
        const t = store.createThread("chat");
        store.addMessage(t.id, "user", `${session} first`);
        clock = NOW - lastDays * DAY;
        store.addMessage(t.id, "assistant", `${session} last`);
        store.setSdkSession(t.id, session);
        return { id: t.id, file: file(session, lastDays) };
      };
      return { db, store, dir, file, thread };
    };

    it("deletes the transcript of a thread quiet for longer than transcriptDays, keeping its messages", () => {
      const s = setup();
      const quiet = s.thread("sess-quiet", 15, 15);
      const r = runRetention(s.db, s.dir, { chatDays: 90, transcriptDays: 14 }, NOW);
      expect(r).toMatchObject({ messages: 0, threads: 0, sessionsReset: 1, sessionFiles: 1 });
      expect(s.store.getThread(quiet.id)!.sdkSessionId).toBeNull();
      expect(s.store.messages(quiet.id).map((m) => m.content)).toEqual(["sess-quiet first", "sess-quiet last"]);
      expect(existsSync(quiet.file)).toBe(false);
    });

    it("keeps the transcript of a thread started long ago but used yesterday", () => {
      const s = setup();
      const inUse = s.thread("sess-in-use", 30, 1);
      runRetention(s.db, s.dir, { chatDays: 90, transcriptDays: 14 }, NOW);
      expect(s.store.getThread(inUse.id)!.sdkSessionId).toBe("sess-in-use");
      expect(existsSync(inUse.file)).toBe(true);
    });

    it("treats transcriptDays above chatDays as chatDays", () => {
      const s = setup();
      const quiet = s.thread("sess-quiet", 40, 40);
      const fresh = s.thread("sess-fresh", 20, 20);
      runRetention(s.db, s.dir, { chatDays: 30, transcriptDays: 60 }, NOW);
      expect(s.store.getThread(quiet.id)).toBeNull(); // its messages are past chatDays, so the thread goes too
      expect(existsSync(quiet.file)).toBe(false);
      expect(s.store.getThread(fresh.id)!.sdkSessionId).toBe("sess-fresh");
      expect(existsSync(fresh.file)).toBe(true);
    });

    it("deletes transcripts with no thread once they are older than the transcript cutoff", () => {
      const s = setup();
      const oldOrphan = s.file("drafts-run-old", 15);
      const newOrphan = s.file("drafts-run-new", 13);
      const r = runRetention(s.db, s.dir, { chatDays: 90, transcriptDays: 14 }, NOW);
      expect(r.sessionFiles).toBe(1);
      expect([oldOrphan, newOrphan].map(existsSync)).toEqual([false, true]);
    });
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
    runRetention(db, mkdtempSync(join(tmpdir(), "claude-cfg-")), { chatDays: 90, transcriptDays: 90 }, NOW);
    expect(store.getThread(t.id)).toBeNull();
    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect([count("agent_runs"), count("agent_events"), count("job_runs")]).toEqual([1, 1, 1]);
  });
});
