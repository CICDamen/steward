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
  `
  -- Reply drafting: one row per run, and one item per candidate thread it looked at.
  CREATE TABLE draft_runs (
    id            TEXT    PRIMARY KEY,
    trigger       TEXT    NOT NULL CHECK (trigger IN ('schedule', 'manual')),
    started_at    INTEGER NOT NULL,
    finished_at   INTEGER,
    status        TEXT    NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
    error         TEXT    CHECK (error IN ('mail_unreadable', 'model_auth', 'failed'))
  );
  CREATE INDEX draft_runs_started ON draft_runs (started_at DESC);

  CREATE TABLE draft_items (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id        TEXT    NOT NULL REFERENCES draft_runs (id) ON DELETE CASCADE,
    thread_id     TEXT    NOT NULL,
    message_id    TEXT    NOT NULL,           -- the message the run answered
    sender        TEXT    NOT NULL,
    subject       TEXT    NOT NULL,
    received_at   TEXT    NOT NULL,
    outcome       TEXT    NOT NULL CHECK (outcome IN ('created', 'replaced', 'skipped')),
    reason        TEXT    NOT NULL DEFAULT '',
    link          TEXT,
    body          TEXT,                       -- steward's draft text, for learning
    -- What became of the draft: sent as written, sent after my edits, overtaken by a newer draft,
    -- or no reply seen within the thread age limit. NULL while unknown.
    sent_state    TEXT    CHECK (sent_state IN ('accepted', 'edited', 'superseded', 'expired')),
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX draft_items_run ON draft_items (run_id, id);
  CREATE INDEX draft_items_open ON draft_items (thread_id) WHERE outcome <> 'skipped' AND sent_state IS NULL;

  -- Allow the drafting run and the style learning call in the audit tables (rebuilt: CHECKs can't be altered).
  CREATE TABLE agent_runs_next (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    id            TEXT    NOT NULL UNIQUE,
    trigger       TEXT    NOT NULL CHECK (trigger IN ('chat', 'chat_retry', 'brief', 'drafts', 'style')),
    session_id    TEXT    NOT NULL,
    thread_id     TEXT,
    model         TEXT    NOT NULL,
    resumed       INTEGER NOT NULL DEFAULT 0,
    started_at    TEXT    NOT NULL,
    ended_at      TEXT,
    outcome       TEXT    CHECK (outcome IN ('ok', 'error', 'aborted')),
    error_kind    TEXT,
    tokens_in     INTEGER,
    tokens_out    INTEGER,
    cache_read    INTEGER,
    cache_write   INTEGER,
    cost_usd      REAL,
    cost_reported_usd REAL,
    turns         INTEGER,
    tool_calls    INTEGER
  );
  INSERT INTO agent_runs_next SELECT * FROM agent_runs;
  DROP TABLE agent_runs;
  ALTER TABLE agent_runs_next RENAME TO agent_runs;
  CREATE INDEX agent_runs_started ON agent_runs (started_at);
  CREATE INDEX agent_runs_session ON agent_runs (session_id);
  CREATE INDEX agent_runs_ended ON agent_runs (ended_at);
  CREATE TRIGGER agent_runs_no_delete BEFORE DELETE ON agent_runs
    BEGIN SELECT RAISE(ABORT, 'agent_runs is append-only'); END;
  CREATE TRIGGER agent_runs_close_once BEFORE UPDATE ON agent_runs
    WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.outcome IS NULL
      OR NEW.seq IS NOT OLD.seq OR NEW.id IS NOT OLD.id OR NEW.trigger IS NOT OLD.trigger
      OR NEW.session_id IS NOT OLD.session_id OR NEW.thread_id IS NOT OLD.thread_id
      OR NEW.model IS NOT OLD.model OR NEW.resumed IS NOT OLD.resumed OR NEW.started_at IS NOT OLD.started_at
    BEGIN SELECT RAISE(ABORT, 'agent_runs is append-only'); END;

  CREATE TABLE job_runs_next (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    id            TEXT    NOT NULL UNIQUE,
    job           TEXT    NOT NULL CHECK (job IN ('brief', 'conflict_check', 'retention', 'drafts')),
    session_id    TEXT,
    started_at    TEXT    NOT NULL,
    ended_at      TEXT,
    outcome       TEXT    CHECK (outcome IN ('ok', 'error', 'aborted')),
    detail        TEXT
  );
  INSERT INTO job_runs_next SELECT * FROM job_runs;
  DROP TABLE job_runs;
  ALTER TABLE job_runs_next RENAME TO job_runs;
  CREATE INDEX job_runs_started ON job_runs (started_at);
  CREATE INDEX job_runs_ended ON job_runs (ended_at);
  CREATE TRIGGER job_runs_no_delete BEFORE DELETE ON job_runs
    BEGIN SELECT RAISE(ABORT, 'job_runs is append-only'); END;
  CREATE TRIGGER job_runs_close_once BEFORE UPDATE ON job_runs
    WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.outcome IS NULL
      OR NEW.seq IS NOT OLD.seq OR NEW.id IS NOT OLD.id OR NEW.job IS NOT OLD.job
      OR NEW.session_id IS NOT OLD.session_id OR NEW.started_at IS NOT OLD.started_at
    BEGIN SELECT RAISE(ABORT, 'job_runs is append-only'); END;
  `,
  `
  -- Writing-style memory. Rules are used for drafting; proposals wait for my decision.
  CREATE TABLE style_rules (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    text          TEXT    NOT NULL,
    source        TEXT    NOT NULL CHECK (source IN ('manual', 'feedback', 'proposal')),
    draft_item_id INTEGER,                    -- the draft feedback or a proposal came from; no FK, drafts expire
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  );

  -- Pairs of steward's draft and the text I sent, when they differ.
  CREATE TABLE style_examples (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_item_id INTEGER,
    draft         TEXT    NOT NULL,
    sent          TEXT    NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX style_examples_created ON style_examples (created_at DESC);

  CREATE TABLE style_proposals (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    text          TEXT    NOT NULL,
    example_id    INTEGER REFERENCES style_examples (id) ON DELETE SET NULL,
    draft_item_id INTEGER,
    status        TEXT    NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
    created_at    INTEGER NOT NULL,
    decided_at    INTEGER
  );

  -- Normalised text of every rejected proposal, kept after the proposal itself expires so it isn't proposed again.
  CREATE TABLE style_rejected (
    text_key      TEXT    PRIMARY KEY,
    rejected_at   INTEGER NOT NULL
  );
  `,
  `
  -- My tasks. name_key is the lower-cased name: names are unique ignoring case, in any script.
  CREATE TABLE projects (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    name_key      TEXT    NOT NULL UNIQUE,
    archived      INTEGER NOT NULL DEFAULT 0,
    atlas_project_id TEXT UNIQUE,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE labels (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    name_key      TEXT    NOT NULL UNIQUE,
    color         TEXT    NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE tasks (
    id            TEXT    PRIMARY KEY,        -- UUID
    title         TEXT    NOT NULL CHECK (trim(title) <> ''),
    notes         TEXT    NOT NULL DEFAULT '',
    status        TEXT    NOT NULL CHECK (status IN ('todo', 'in_progress', 'done')),
    project_id    INTEGER REFERENCES projects (id),
    due_date      TEXT,                       -- YYYY-MM-DD
    priority      TEXT    CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    estimate_min  INTEGER CHECK (estimate_min > 0),
    block_time    INTEGER NOT NULL DEFAULT 0, -- 1: plan calendar time for it
    share         INTEGER NOT NULL DEFAULT 0, -- 1: on the Atlas project board
    origin        TEXT    NOT NULL DEFAULT 'steward' CHECK (origin IN ('steward', 'atlas')),
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    done_at       INTEGER
  );
  CREATE INDEX tasks_status ON tasks (status);
  CREATE INDEX tasks_project ON tasks (project_id);
  CREATE TABLE task_labels (
    task_id       TEXT    NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    label_id      INTEGER NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, label_id)
  );
  CREATE INDEX task_labels_label ON task_labels (label_id);
  `,
  `
  -- Allow capture runs, time block checks and Atlas syncs in the audit tables (rebuilt: CHECKs can't be altered).
  CREATE TABLE agent_runs_next (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    id            TEXT    NOT NULL UNIQUE,
    trigger       TEXT    NOT NULL CHECK (trigger IN ('chat', 'chat_retry', 'brief', 'drafts', 'style', 'capture')),
    session_id    TEXT    NOT NULL,
    thread_id     TEXT,
    model         TEXT    NOT NULL,
    resumed       INTEGER NOT NULL DEFAULT 0,
    started_at    TEXT    NOT NULL,
    ended_at      TEXT,
    outcome       TEXT    CHECK (outcome IN ('ok', 'error', 'aborted')),
    error_kind    TEXT,
    tokens_in     INTEGER,
    tokens_out    INTEGER,
    cache_read    INTEGER,
    cache_write   INTEGER,
    cost_usd      REAL,
    cost_reported_usd REAL,
    turns         INTEGER,
    tool_calls    INTEGER
  );
  INSERT INTO agent_runs_next SELECT * FROM agent_runs;
  DROP TABLE agent_runs;
  ALTER TABLE agent_runs_next RENAME TO agent_runs;
  CREATE INDEX agent_runs_started ON agent_runs (started_at);
  CREATE INDEX agent_runs_session ON agent_runs (session_id);
  CREATE INDEX agent_runs_ended ON agent_runs (ended_at);
  CREATE TRIGGER agent_runs_no_delete BEFORE DELETE ON agent_runs
    BEGIN SELECT RAISE(ABORT, 'agent_runs is append-only'); END;
  CREATE TRIGGER agent_runs_close_once BEFORE UPDATE ON agent_runs
    WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.outcome IS NULL
      OR NEW.seq IS NOT OLD.seq OR NEW.id IS NOT OLD.id OR NEW.trigger IS NOT OLD.trigger
      OR NEW.session_id IS NOT OLD.session_id OR NEW.thread_id IS NOT OLD.thread_id
      OR NEW.model IS NOT OLD.model OR NEW.resumed IS NOT OLD.resumed OR NEW.started_at IS NOT OLD.started_at
    BEGIN SELECT RAISE(ABORT, 'agent_runs is append-only'); END;

  CREATE TABLE job_runs_next (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    id            TEXT    NOT NULL UNIQUE,
    job           TEXT    NOT NULL CHECK (job IN ('brief', 'conflict_check', 'retention', 'drafts', 'time_blocks', 'atlas_sync')),
    session_id    TEXT,
    started_at    TEXT    NOT NULL,
    ended_at      TEXT,
    outcome       TEXT    CHECK (outcome IN ('ok', 'error', 'aborted')),
    detail        TEXT
  );
  INSERT INTO job_runs_next SELECT * FROM job_runs;
  DROP TABLE job_runs;
  ALTER TABLE job_runs_next RENAME TO job_runs;
  CREATE INDEX job_runs_started ON job_runs (started_at);
  CREATE INDEX job_runs_ended ON job_runs (ended_at);
  CREATE TRIGGER job_runs_no_delete BEFORE DELETE ON job_runs
    BEGIN SELECT RAISE(ABORT, 'job_runs is append-only'); END;
  CREATE TRIGGER job_runs_close_once BEFORE UPDATE ON job_runs
    WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.outcome IS NULL
      OR NEW.seq IS NOT OLD.seq OR NEW.id IS NOT OLD.id OR NEW.job IS NOT OLD.job
      OR NEW.session_id IS NOT OLD.session_id OR NEW.started_at IS NOT OLD.started_at
    BEGIN SELECT RAISE(ABORT, 'job_runs is append-only'); END;
  `,
  `
  -- Google Chat replies are stored next to the mail drafts. chat_state is NULL when a run left Chat out.
  ALTER TABLE draft_items ADD COLUMN channel TEXT NOT NULL DEFAULT 'mail' CHECK (channel IN ('mail', 'chat'));
  ALTER TABLE draft_runs ADD COLUMN chat_state TEXT CHECK (chat_state IN ('ok', 'unreadable', 'no_self', 'failed'));
  CREATE INDEX draft_items_message ON draft_items (channel, message_id);
  `,
  `
  -- Calendar time for tasks. No foreign key: a deleted task's blocks still have to leave the calendar.
  CREATE TABLE task_blocks (
    id            TEXT    PRIMARY KEY,        -- UUID, also the gateway's block ID
    task_id       TEXT    NOT NULL,
    start_at      INTEGER NOT NULL,           -- epoch ms
    end_at        INTEGER NOT NULL CHECK (end_at > start_at),
    title         TEXT    NOT NULL,           -- the event's title
    pinned        INTEGER NOT NULL DEFAULT 0, -- 1: I chose this time in Google Calendar
    state         TEXT    NOT NULL CHECK (state IN ('pending', 'placed', 'removing'))
  );
  CREATE INDEX task_blocks_task ON task_blocks (task_id);
  `,
  `
  -- Tasks linked to Atlas. synced holds the field values both sides agreed on at the last sync, so
  -- a change on either side shows as a difference from it (Atlas gives no change time).
  CREATE TABLE atlas_links (
    task_id          TEXT    PRIMARY KEY REFERENCES tasks (id),
    atlas_task_id    TEXT    UNIQUE,          -- NULL until a shared task is created on the board
    atlas_project_id TEXT,                    -- NULL for a Personal Task
    synced           TEXT    NOT NULL,        -- JSON: the last synced title, notes, status, due date, priority
    state            TEXT    NOT NULL CHECK (state IN ('synced', 'not_synced', 'gone')),
    error            TEXT    CHECK (error IN ('auth_expired', 'not_found', 'not_allowed', 'rejected', 'unexpected_result', 'unavailable', 'approval_required')),
    replaced         TEXT,                    -- JSON: my values an Atlas change won over
    synced_at        INTEGER                  -- epoch ms of the last sync that reached Atlas
  );
  CREATE INDEX atlas_links_project ON atlas_links (atlas_project_id);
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
