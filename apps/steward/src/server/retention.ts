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

/**
 * Deletes chat content older than `days`: messages (and briefs, which are messages), emptied threads,
 * and the agent's session transcripts. A thread that is older than the cutoff loses its SDK session,
 * because the transcript holds its whole history; its next turn starts a fresh session.
 */
export function runRetention(db: DB, claudeConfigDir: string, days: number, now: number = Date.now()): RetentionResult {
  const cutoff = now - days * 86_400_000;
  const res = db.transaction(() => {
    const messages = db.prepare("DELETE FROM messages WHERE created_at < ?").run(cutoff).changes;
    const stale = db
      .prepare("SELECT id, sdk_session_id FROM threads WHERE created_at < ? AND sdk_session_id IS NOT NULL")
      .all(cutoff) as { id: string; sdk_session_id: string }[];
    db.prepare("UPDATE threads SET sdk_session_id = NULL WHERE created_at < ?").run(cutoff);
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
    if (reset.has(sessionId) || statSync(f).mtimeMs < cutoff) {
      rmSync(f, { force: true });
      sessionFiles++;
    }
  }
  return { messages: res.messages, threads: res.threads, sessionsReset: reset.size, sessionFiles };
}
