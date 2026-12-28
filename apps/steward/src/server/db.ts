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
  -- Audit trail of the agent on this side of the gateway. No content: codes, names and figures only.
  CREATE TABLE agent_runs (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    id            TEXT    NOT NULL UNIQUE,
    trigger       TEXT    NOT NULL CHECK (trigger IN ('chat', 'chat_retry', 'brief')),
    session_id    TEXT    NOT NULL,           -- gateway session (X-Steward-Session)
    thread_id     TEXT,                       -- no foreign key: runs outlive retention
    model         TEXT    NOT NULL,
    resumed       INTEGER NOT NULL DEFAULT 0, -- continued an earlier SDK session
    started_at    TEXT    NOT NULL,           -- ISO 8601 UTC
    ended_at      TEXT,
    outcome       TEXT    CHECK (outcome IN ('ok', 'error', 'aborted')),
    error_kind    TEXT,
    tokens_in     INTEGER,
    tokens_out    INTEGER,
    cache_read    INTEGER,
    cache_write   INTEGER,
    cost_usd      REAL,                       -- this run's share of the SDK's cumulative estimate
    cost_reported_usd REAL,                   -- the SDK's cumulative estimate for the session
    turns         INTEGER,
    tool_calls    INTEGER
  );
  CREATE INDEX agent_runs_started ON agent_runs (started_at);
  CREATE INDEX agent_runs_session ON agent_runs (session_id);
  CREATE INDEX agent_runs_ended ON agent_runs (ended_at);

  CREATE TABLE agent_events (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    ts            TEXT    NOT NULL,
    type          TEXT    NOT NULL CHECK (type IN ('tool_use', 'refusal')),
    run_id        TEXT    NOT NULL,
    session_id    TEXT    NOT NULL,
    tool          TEXT    NOT NULL,
    source        TEXT    CHECK (source IN ('guard', 'sdk_permission')),
    reason        TEXT
  );
  CREATE INDEX agent_events_ts ON agent_events (ts);
  CREATE INDEX agent_events_session ON agent_events (session_id);

  CREATE TABLE job_runs (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    id            TEXT    NOT NULL UNIQUE,
    job           TEXT    NOT NULL CHECK (job IN ('brief', 'conflict_check', 'retention')),
    session_id    TEXT,
    started_at    TEXT    NOT NULL,
    ended_at      TEXT,
    outcome       TEXT    CHECK (outcome IN ('ok', 'error', 'aborted')),
    detail        TEXT                        -- fixed code, e.g. calendar_error
  );
  CREATE INDEX job_runs_started ON job_runs (started_at);
  CREATE INDEX job_runs_ended ON job_runs (ended_at);

  CREATE TRIGGER agent_events_no_update BEFORE UPDATE ON agent_events
    BEGIN SELECT RAISE(ABORT, 'agent_events is append-only'); END;
  CREATE TRIGGER agent_events_no_delete BEFORE DELETE ON agent_events
    BEGIN SELECT RAISE(ABORT, 'agent_events is append-only'); END;
  CREATE TRIGGER agent_runs_no_delete BEFORE DELETE ON agent_runs
    BEGIN SELECT RAISE(ABORT, 'agent_runs is append-only'); END;
  CREATE TRIGGER job_runs_no_delete BEFORE DELETE ON job_runs
    BEGIN SELECT RAISE(ABORT, 'job_runs is append-only'); END;
  -- An open record may be closed once; nothing else about it may change.
  CREATE TRIGGER agent_runs_close_once BEFORE UPDATE ON agent_runs
    WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.outcome IS NULL
      OR NEW.seq IS NOT OLD.seq OR NEW.id IS NOT OLD.id OR NEW.trigger IS NOT OLD.trigger
      OR NEW.session_id IS NOT OLD.session_id OR NEW.thread_id IS NOT OLD.thread_id
      OR NEW.model IS NOT OLD.model OR NEW.resumed IS NOT OLD.resumed OR NEW.started_at IS NOT OLD.started_at
    BEGIN SELECT RAISE(ABORT, 'agent_runs is append-only'); END;
  CREATE TRIGGER job_runs_close_once BEFORE UPDATE ON job_runs
    WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.outcome IS NULL
      OR NEW.seq IS NOT OLD.seq OR NEW.id IS NOT OLD.id OR NEW.job IS NOT OLD.job
      OR NEW.session_id IS NOT OLD.session_id OR NEW.started_at IS NOT OLD.started_at
    BEGIN SELECT RAISE(ABORT, 'job_runs is append-only'); END;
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
