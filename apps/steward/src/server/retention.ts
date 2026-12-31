import { readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DB } from "./db.js";

export interface RetentionResult {
  messages: number;
  threads: number;
  sessionsReset: number;
  sessionFiles: number;
}

function* jsonlFiles(dir: string): Generator<string> {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonlFiles(p);
    else if (e.isFile() && e.name.endsWith(".jsonl")) yield p;
  }
}

export interface RetentionPeriods {
  /** Messages, briefs and emptied threads. */
  chatDays: number;
  /** Agent session transcripts; a value above chatDays acts as chatDays. */
  transcriptDays: number;
}

/**
 * Deletes chat content: messages (and briefs, which are messages) and emptied threads older than
 * `chatDays`, and the agent's session transcripts. A thread loses its SDK session when it has been
 * quiet for `transcriptDays`, or was started before the chat cutoff: the transcript holds its whole
 * history, so a thread in daily use would otherwise keep tool results past `chatDays`. Its next turn
 * starts a fresh session from the thread's messages. Any transcript file not written to since the
 * transcript cutoff goes too, including those of runs that have no thread.
 */
export function runRetention(db: DB, claudeConfigDir: string, periods: RetentionPeriods, now: number = Date.now()): RetentionResult {
  const cutoff = now - periods.chatDays * 86_400_000;
  const transcriptCutoff = now - Math.min(periods.transcriptDays, periods.chatDays) * 86_400_000;
  const res = db.transaction(() => {
    const messages = db.prepare("DELETE FROM messages WHERE created_at < ?").run(cutoff).changes;
    const staleWhere = "sdk_session_id IS NOT NULL AND (updated_at < ? OR created_at < ?)";
    const stale = db
      .prepare(`SELECT id, sdk_session_id FROM threads WHERE ${staleWhere}`)
      .all(transcriptCutoff, cutoff) as { id: string; sdk_session_id: string }[];
    db.prepare(`UPDATE threads SET sdk_session_id = NULL WHERE ${staleWhere}`).run(transcriptCutoff, cutoff);
    const threads = db
      .prepare("DELETE FROM threads WHERE updated_at < ? AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = threads.id)")
      .run(cutoff).changes;
    db.prepare("DELETE FROM conflict_notifications WHERE notified_at < ?").run(cutoff);
    return { messages, threads, staleSessions: stale.map((s) => s.sdk_session_id) };
  })();

  const reset = new Set(res.staleSessions);
  let sessionFiles = 0;
  for (const f of jsonlFiles(join(claudeConfigDir, "projects"))) {
    const sessionId = f.slice(f.lastIndexOf("/") + 1, -".jsonl".length);
    if (reset.has(sessionId) || statSync(f).mtimeMs < transcriptCutoff) {
      rmSync(f, { force: true });
      sessionFiles++;
    }
  }
  return { messages: res.messages, threads: res.threads, sessionsReset: reset.size, sessionFiles };
}
