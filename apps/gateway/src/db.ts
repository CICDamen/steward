import { createHash } from "node:crypto";
import Database from "better-sqlite3";

export type DB = Database.Database;

/** A migration step: plain SQL, or a function for steps that need code (e.g. backfills). */
type Migration = string | ((db: DB) => void);

/** Ordered migrations; never edit a shipped entry, append a new one. */
const MIGRATIONS: readonly Migration[] = [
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
  (db) => {
    db.exec(`
      CREATE TABLE audit_chain (
        audit_id    INTEGER PRIMARY KEY REFERENCES audit_log(id),
        prev_hash   TEXT    NOT NULL,
        hash        TEXT    NOT NULL
      );
      CREATE TRIGGER audit_chain_no_update BEFORE UPDATE ON audit_chain
        BEGIN SELECT RAISE(ABORT, 'audit_chain is append-only'); END;
      CREATE TRIGGER audit_chain_no_delete BEFORE DELETE ON audit_chain
        BEGIN SELECT RAISE(ABORT, 'audit_chain is append-only'); END;
      CREATE INDEX audit_log_ts ON audit_log (ts);
      CREATE INDEX audit_log_session ON audit_log (session_id);
    `);
    const insert = db.prepare("INSERT INTO audit_chain (audit_id, prev_hash, hash) VALUES (?, ?, ?)");
    let prev = GENESIS_HASH;
    // One-time backfill; better-sqlite3 cannot write while an iterator is open, so read all rows first.
    for (const row of db.prepare("SELECT * FROM audit_log ORDER BY id").all() as AuditRow[]) {
      const hash = chainHash(prev, row);
      insert.run(row.id, prev, hash);
      prev = hash;
    }
  },
  `
  CREATE TABLE reply_drafts (
    thread_id           TEXT    PRIMARY KEY,
    answered_message_id TEXT    NOT NULL,   -- the Gmail message the latest steward draft answered
    draft_id            TEXT    NOT NULL,
    content_hash        TEXT    NOT NULL,   -- sha256 of the normalised body steward wrote
    created_at          TEXT    NOT NULL,
    resolved            INTEGER NOT NULL DEFAULT 0  -- 1 once a reply I sent was checked for learning
  );
  `,
  `
  CREATE TABLE time_blocks (
    block_id    TEXT    PRIMARY KEY,
    event_id    TEXT    NOT NULL UNIQUE,    -- the only events the calendar guard lets steward change
    placed      INTEGER NOT NULL DEFAULT 0, -- 1 once Google confirmed the event
    created_at  TEXT    NOT NULL
  );
  `,
  `
  CREATE TABLE atlas_credential (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    secret_hash TEXT    NOT NULL,           -- sha256 of the Secret these tokens descend from
    client_id   TEXT    NOT NULL,
    tokens      TEXT,                       -- JSON OAuth tokens; NULL once Atlas refused them
    refreshed   INTEGER NOT NULL DEFAULT 0, -- 1 once Atlas rotated the Secret's tokens
    updated_at  TEXT    NOT NULL
  );
  `,
];

/** The previous hash of the first chain entry. */
export const GENESIS_HASH = "0".repeat(64);

const CHAIN_COLUMNS = [
  "id", "ts", "kind", "session_id", "tool", "args_hash", "decision", "reason", "tainted", "outcome", "detail",
] as const;

/** sha256 over the previous hash and every audit_log column, in a fixed order. */
export function chainHash(prevHash: string, row: AuditRow): string {
  return createHash("sha256")
    .update(prevHash)
    .update(JSON.stringify(CHAIN_COLUMNS.map((c) => row[c])))
    .digest("hex");
}

/** Applies pending migrations up to `target` (all by default; a lower target exists for tests). */
export function migrate(db: DB, target: number = MIGRATIONS.length): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const applied = new Set(
    (db.prepare("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version),
  );
  MIGRATIONS.forEach((sql, i) => {
    const version = i + 1;
    if (applied.has(version) || version > target) return;
    db.transaction(() => {
      if (typeof sql === "string") db.exec(sql);
      else sql(db);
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
  kind:
    | "tool_call"
    | "tool_outcome"
    | "request_rejected"
    | "egress_refused"
    | "approval_created"
    | "push_subscribed"
    | "push_unsubscribed"
    | "push_sent";
  sessionId?: string | null;
  tool?: string | null;
  argsHash?: string | null;
  decision?: "allow" | "deny" | "needs_approval" | "reject" | null;
  reason?: string | null;
  tainted?: boolean | null;
  outcome?: string | null;
  detail?: string | null;
}

const auditWriters = new WeakMap<DB, (r: AuditRecord, now: Date) => number>();

function writer(db: DB): (r: AuditRecord, now: Date) => number {
  let write = auditWriters.get(db);
  if (!write) {
    const insert = db.prepare(
      `INSERT INTO audit_log (ts, kind, session_id, tool, args_hash, decision, reason, tainted, outcome, detail)
       VALUES (@ts, @kind, @sessionId, @tool, @argsHash, @decision, @reason, @tainted, @outcome, @detail)`,
    );
    const row = db.prepare("SELECT * FROM audit_log WHERE id = ?");
    const head = db.prepare("SELECT hash FROM audit_chain ORDER BY audit_id DESC LIMIT 1");
    const link = db.prepare("INSERT INTO audit_chain (audit_id, prev_hash, hash) VALUES (?, ?, ?)");
    // Record and chain entry are written together; nests as a savepoint inside an outer transaction.
    write = db.transaction((r: AuditRecord, now: Date): number => {
      const id = Number(
        insert.run({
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
        }).lastInsertRowid,
      );
      const prev = (head.get() as { hash: string } | undefined)?.hash ?? GENESIS_HASH;
      link.run(id, prev, chainHash(prev, row.get(id) as AuditRow));
      return id;
    });
    auditWriters.set(db, write);
  }
  return write;
}

/** Appends one audit record and its hash-chain entry; returns the record ID. */
export function audit(db: DB, r: AuditRecord, now: Date = new Date()): number {
  return writer(db)(r, now);
}

export type ChainVerification = { ok: true; count: number } | { ok: false; count: number; firstBadId: number };

/** Walks the log and its chain in ID order; reports the first record whose link or hash does not match. */
export function verifyChain(db: DB): ChainVerification {
  const rows = db
    .prepare(
      `SELECT l.*, c.audit_id AS c_id, c.prev_hash AS c_prev, c.hash AS c_hash
       FROM audit_log l LEFT JOIN audit_chain c ON c.audit_id = l.id ORDER BY l.id`,
    )
    .iterate() as IterableIterator<AuditRow & { c_id: number | null; c_prev: string | null; c_hash: string | null }>;
  let prev = GENESIS_HASH;
  let count = 0;
  for (const r of rows) {
    if (r.c_id === null || r.c_prev !== prev || r.c_hash !== chainHash(prev, r)) {
      return { ok: false, count, firstBadId: r.id };
    }
    prev = r.c_hash;
    count++;
  }
  // A chain entry without its record means the record was removed.
  const orphan = db
    .prepare("SELECT min(audit_id) AS id FROM audit_chain WHERE audit_id NOT IN (SELECT id FROM audit_log)")
    .get() as { id: number | null };
  if (orphan.id !== null) return { ok: false, count, firstBadId: orphan.id };
  return { ok: true, count };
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
