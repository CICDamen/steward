import Database from "better-sqlite3";

export type DB = Database.Database;

export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE threads (
    id              TEXT PRIMARY KEY,
    kind            TEXT NOT NULL CHECK (kind IN ('chat', 'brief')),
    title           TEXT NOT NULL DEFAULT '',
    sdk_session_id  TEXT,
    created_at      INTEGER NOT NULL,   -- epoch ms
    updated_at      INTEGER NOT NULL
  );
  CREATE INDEX threads_updated ON threads (updated_at DESC);

  CREATE TABLE messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id   TEXT NOT NULL REFERENCES threads (id) ON DELETE CASCADE,
    role        TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'brief', 'error')),
    content     TEXT NOT NULL,          -- text, or JSON for role = 'brief'
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX messages_thread ON messages (thread_id, id);
  CREATE INDEX messages_created ON messages (created_at);

  CREATE TABLE briefs (
    local_date  TEXT PRIMARY KEY,        -- YYYY-MM-DD in the configured zone: one brief per day
    thread_id   TEXT REFERENCES threads (id) ON DELETE SET NULL,
    status      TEXT NOT NULL CHECK (status IN ('ready', 'failed')),
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE conflict_notifications (
    local_date  TEXT NOT NULL,
    pair_key    TEXT NOT NULL,           -- sorted event ids joined with '|'
    notified_at INTEGER NOT NULL,
    PRIMARY KEY (local_date, pair_key)
  );

  CREATE TABLE preferences (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  `,
  `
  -- Tools used by an assistant turn: JSON [{"name": string, "ok": boolean}], in call order; NULL when none.
  ALTER TABLE messages ADD COLUMN tools TEXT;
  `,
];

export function migrate(db: DB): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set(
    (db.prepare("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version),
  );
  MIGRATIONS.forEach((sql, i) => {
    if (applied.has(i + 1)) return;
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(i + 1, new Date().toISOString());
    })();
  });
}

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}
