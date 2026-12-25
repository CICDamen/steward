import Database from "better-sqlite3";

export type DB = Database.Database;

/** Ordered migrations; never edit a shipped entry, append a new one. */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          TEXT    NOT NULL,           -- ISO 8601, UTC
    kind        TEXT    NOT NULL,           -- tool_call | tool_outcome | request_rejected | egress_refused | push
    session_id  TEXT,
    tool        TEXT,
    args_hash   TEXT,
    decision    TEXT,                       -- allow | deny | needs_approval | reject
    reason      TEXT,
    tainted     INTEGER,                    -- session taint after the decision (0/1)
    outcome     TEXT,                       -- ok | error:<category>
    detail      TEXT                        -- non-sensitive detail, e.g. a refused egress host
  );
  CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
  CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

  CREATE TABLE sessions (
    id          TEXT    PRIMARY KEY,
    tainted     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL
  );

  CREATE TABLE approvals (
    id          TEXT    PRIMARY KEY,
    session_id  TEXT    NOT NULL,
    tool        TEXT    NOT NULL,
    args_hash   TEXT    NOT NULL,
    expires_at  INTEGER NOT NULL,           -- epoch ms
    consumed    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL
  );
  CREATE INDEX approvals_lookup ON approvals (session_id, tool, args_hash);

  CREATE TABLE push_subscriptions (
    id          TEXT    PRIMARY KEY,
    endpoint    TEXT    NOT NULL UNIQUE,
    p256dh      TEXT    NOT NULL,
    auth        TEXT    NOT NULL,
    created_at  TEXT    NOT NULL
  );
  `,
];

export function migrate(db: DB): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const applied = new Set(
    (db.prepare("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version),
  );
  MIGRATIONS.forEach((sql, i) => {
    const version = i + 1;
    if (applied.has(version)) return;
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
        version,
        new Date().toISOString(),
      );
    })();
  });
}

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

export interface AuditRecord {
  kind: "tool_call" | "tool_outcome" | "request_rejected" | "egress_refused" | "push_subscribed" | "push_unsubscribed" | "push_sent";
  sessionId?: string | null;
  tool?: string | null;
  argsHash?: string | null;
  decision?: "allow" | "deny" | "needs_approval" | "reject" | null;
  reason?: string | null;
  tainted?: boolean | null;
  outcome?: string | null;
  detail?: string | null;
}

export function audit(db: DB, r: AuditRecord, now: Date = new Date()): void {
  db.prepare(
    `INSERT INTO audit_log (ts, kind, session_id, tool, args_hash, decision, reason, tainted, outcome, detail)
     VALUES (@ts, @kind, @sessionId, @tool, @argsHash, @decision, @reason, @tainted, @outcome, @detail)`,
  ).run({
    ts: now.toISOString(),
    kind: r.kind,
    sessionId: r.sessionId ?? null,
    tool: r.tool ?? null,
    argsHash: r.argsHash ?? null,
    decision: r.decision ?? null,
    reason: r.reason ?? null,
    tainted: r.tainted == null ? null : r.tainted ? 1 : 0,
    outcome: r.outcome ?? null,
    detail: r.detail ?? null,
  });
}

export interface AuditRow {
  id: number;
  ts: string;
  kind: string;
  session_id: string | null;
  tool: string | null;
  args_hash: string | null;
  decision: string | null;
  reason: string | null;
  tainted: number | null;
  outcome: string | null;
  detail: string | null;
}

export function auditRows(db: DB): AuditRow[] {
  return db.prepare("SELECT * FROM audit_log ORDER BY id").all() as AuditRow[];
}
