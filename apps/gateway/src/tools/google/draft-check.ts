import type { GmailApi, RawMessagePart } from "./adapters.js";
import { bodyHash, plainTextOf } from "./mime.js";

export interface DraftRecordRow {
  thread_id: string;
  draft_id: string;
  content_hash: string;
}

export type DraftCheck = "match" | "differs" | "gone" | "error";

/**
 * Compares each recorded draft's hash with the hash of the draft as Gmail returns it now. On a draft
 * nobody has touched, "differs" means steward's edit detection would treat it as edited.
 */
export async function checkDrafts(rows: DraftRecordRow[], api: Pick<GmailApi, "getDraftMessage">): Promise<{ threadId: string; result: DraftCheck }[]> {
  const out: { threadId: string; result: DraftCheck }[] = [];
  for (const r of rows) {
    try {
      const msg = await api.getDraftMessage(r.draft_id);
      out.push({ threadId: r.thread_id, result: bodyHash(plainTextOf(msg.payload)) === r.content_hash ? "match" : "differs" });
    } catch (e) {
      const status = (e as { status?: number; code?: number | string }).status ?? (e as { code?: unknown }).code;
      out.push({ threadId: r.thread_id, result: status === 404 || status === "not_found" ? "gone" : "error" });
    }
  }
  return out;
}

const KEPT_HEADERS = new Set(["content-type", "content-transfer-encoding"]);

/** The MIME structure and body data of a draft, without addresses, subject or other headers. */
export function redactPayload(part: RawMessagePart | undefined): RawMessagePart {
  if (!part) return {};
  const out: RawMessagePart = {};
  if (part.mimeType) out.mimeType = part.mimeType;
  const headers = (part.headers ?? []).filter((h) => KEPT_HEADERS.has((h.name ?? "").toLowerCase()));
  if (headers.length > 0) out.headers = headers;
  if (part.body) out.body = { ...(part.body.size !== undefined ? { size: part.body.size } : {}), ...(part.body.data ? { data: part.body.data } : {}) };
  if (part.parts) out.parts = part.parts.map(redactPayload);
  return out;
}
