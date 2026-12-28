import type { DraftRecord } from "@steward/policy";
import type { DB } from "../../db.js";

/** What steward stored about the last draft it wrote in one thread. No content: ids and a hash only. */
export interface StoredDraft {
  threadId: string;
  answeredMessageId: string;
  draftId: string;
  contentHash: string;
  createdAt: string;
  resolved: boolean;
}

interface Row {
  thread_id: string;
  answered_message_id: string;
  draft_id: string;
  content_hash: string;
  created_at: string;
  resolved: number;
}

const toStored = (r: Row): StoredDraft => ({
  threadId: r.thread_id,
  answeredMessageId: r.answered_message_id,
  draftId: r.draft_id,
  contentHash: r.content_hash,
  createdAt: r.created_at,
  resolved: r.resolved === 1,
});

/** The gateway's record of steward's drafts: the mail guard's draft-ID set and the replacement decision's input. */
export function createDraftStore(db: DB, now: () => number = Date.now) {
  const ids = db.prepare("SELECT draft_id FROM reply_drafts");
  const one = db.prepare("SELECT * FROM reply_drafts WHERE thread_id = ?");
  const open = db.prepare("SELECT * FROM reply_drafts WHERE resolved = 0 ORDER BY created_at");
  const upsert = db.prepare(
    `INSERT INTO reply_drafts (thread_id, answered_message_id, draft_id, content_hash, created_at, resolved)
     VALUES (@threadId, @answeredMessageId, @draftId, @contentHash, @createdAt, 0)
     ON CONFLICT(thread_id) DO UPDATE SET answered_message_id = excluded.answered_message_id,
       draft_id = excluded.draft_id, content_hash = excluded.content_hash,
       created_at = excluded.created_at, resolved = 0`,
  );
  const resolve = db.prepare("UPDATE reply_drafts SET resolved = 1 WHERE thread_id = ?");
  return {
    /** Every draft ID steward wrote: the only drafts the mail guard lets it update. */
    draftIds: (): string[] => (ids.all() as { draft_id: string }[]).map((r) => r.draft_id),
    get(threadId: string): StoredDraft | undefined {
      const r = one.get(threadId) as Row | undefined;
      return r && toStored(r);
    },
    /** The record in the shape `decideDraft` takes. */
    record(threadId: string): DraftRecord {
      const r = this.get(threadId);
      return r
        ? { exists: true, answeredMessageId: r.answeredMessageId, draftId: r.draftId, contentHash: r.contentHash }
        : { exists: false, answeredMessageId: "", draftId: "", contentHash: "" };
    },
    save(d: Omit<StoredDraft, "createdAt" | "resolved">): void {
      upsert.run({ ...d, createdAt: new Date(now()).toISOString() });
    },
    unresolved: (): StoredDraft[] => (open.all() as Row[]).map(toStored),
    markResolved(threadId: string): void {
      resolve.run(threadId);
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;
