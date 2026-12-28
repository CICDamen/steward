import type { DB } from "./db.js";

export type RuleSource = "manual" | "feedback" | "proposal";
export type ProposalStatus = "pending" | "accepted" | "rejected";

export interface StyleRule {
  id: number;
  text: string;
  source: RuleSource;
  /** The draft the rule came from (feedback or an accepted proposal). */
  draftItemId: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface StyleExample {
  id: number;
  draftItemId: number | null;
  draft: string;
  sent: string;
  createdAt: number;
}

export interface StyleProposal {
  id: number;
  text: string;
  exampleId: number | null;
  draftItemId: number | null;
  status: ProposalStatus;
  createdAt: number;
  decidedAt: number | null;
}

export const RULE_MAX_CHARS = 300;

/** Comparison key for rule text: case, spacing and trailing punctuation don't make a rule new. */
export function textKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!;:,]+$/, "");
}

function cleanRule(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) throw new StyleError("empty");
  if (t.length > RULE_MAX_CHARS) throw new StyleError("too_long");
  return t;
}

export class StyleError extends Error {
  constructor(readonly code: "empty" | "too_long" | "not_found" | "not_pending") {
    super(code);
  }
}

const ruleRow = (r: Record<string, unknown>): StyleRule => ({
  id: r.id as number,
  text: r.text as string,
  source: r.source as RuleSource,
  draftItemId: (r.draft_item_id as number | null) ?? null,
  createdAt: r.created_at as number,
  updatedAt: r.updated_at as number,
});
const exampleRow = (r: Record<string, unknown>): StyleExample => ({
  id: r.id as number,
  draftItemId: (r.draft_item_id as number | null) ?? null,
  draft: r.draft as string,
  sent: r.sent as string,
  createdAt: r.created_at as number,
});
const proposalRow = (r: Record<string, unknown>): StyleProposal => ({
  id: r.id as number,
  text: r.text as string,
  exampleId: (r.example_id as number | null) ?? null,
  draftItemId: (r.draft_item_id as number | null) ?? null,
  status: r.status as ProposalStatus,
  createdAt: r.created_at as number,
  decidedAt: (r.decided_at as number | null) ?? null,
});

/**
 * Writing-style memory: rules (used for drafting), example pairs, and proposals that wait for my
 * decision. Only my actions in the app and the learning step write here; the drafting agent has no
 * way to.
 */
export function createStyleStore(db: DB, now: () => number = Date.now) {
  const getRule = (id: number) => db.prepare("SELECT * FROM style_rules WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  const insertRule = (text: string, source: RuleSource, draftItemId: number | null) => {
    const t = now();
    const r = db
      .prepare("INSERT INTO style_rules (text, source, draft_item_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(cleanRule(text), source, draftItemId, t, t);
    return ruleRow(getRule(Number(r.lastInsertRowid))!);
  };

  return {
    rules(): StyleRule[] {
      return (db.prepare("SELECT * FROM style_rules ORDER BY id").all() as Record<string, unknown>[]).map(ruleRow);
    },
    addRule(text: string): StyleRule {
      return insertRule(text, "manual", null);
    },
    /** Saves draft feedback as a rule, worded as typed, linked to its draft. */
    addFeedback(draftItemId: number, text: string): StyleRule {
      return insertRule(text, "feedback", draftItemId);
    },
    updateRule(id: number, text: string): StyleRule {
      const r = db.prepare("UPDATE style_rules SET text = ?, updated_at = ? WHERE id = ?").run(cleanRule(text), now(), id);
      if (r.changes === 0) throw new StyleError("not_found");
      return ruleRow(getRule(id)!);
    },
    deleteRule(id: number): boolean {
      return db.prepare("DELETE FROM style_rules WHERE id = ?").run(id).changes > 0;
    },

    /** Example pairs, newest first. */
    examples(limit = 1000): StyleExample[] {
      return (db.prepare("SELECT * FROM style_examples ORDER BY created_at DESC, id DESC LIMIT ?").all(limit) as Record<string, unknown>[]).map(
        exampleRow,
      );
    },
    addExample(draftItemId: number | null, draft: string, sent: string): StyleExample {
      const r = db
        .prepare("INSERT INTO style_examples (draft_item_id, draft, sent, created_at) VALUES (?, ?, ?, ?)")
        .run(draftItemId, draft, sent, now());
      return exampleRow(db.prepare("SELECT * FROM style_examples WHERE id = ?").get(Number(r.lastInsertRowid)) as Record<string, unknown>);
    },
    deleteExample(id: number): boolean {
      return db.prepare("DELETE FROM style_examples WHERE id = ?").run(id).changes > 0;
    },

    proposals(status?: ProposalStatus): StyleProposal[] {
      const rows = status
        ? db.prepare("SELECT * FROM style_proposals WHERE status = ? ORDER BY id").all(status)
        : db.prepare("SELECT * FROM style_proposals ORDER BY id").all();
      return (rows as Record<string, unknown>[]).map(proposalRow);
    },
    /**
     * Stores a proposal unless its text was rejected before, is already pending, or is already a
     * rule. Returns null when skipped.
     */
    addProposal(text: string, from: { exampleId?: number | null; draftItemId?: number | null } = {}): StyleProposal | null {
      let t: string;
      try {
        t = cleanRule(text);
      } catch {
        return null;
      }
      const key = textKey(t);
      if (db.prepare("SELECT 1 FROM style_rejected WHERE text_key = ?").get(key)) return null;
      const pending = db.prepare("SELECT text FROM style_proposals WHERE status = 'pending'").all() as { text: string }[];
      const rules = db.prepare("SELECT text FROM style_rules").all() as { text: string }[];
      if ([...pending, ...rules].some((r) => textKey(r.text) === key)) return null;
      const r = db
        .prepare("INSERT INTO style_proposals (text, example_id, draft_item_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
        .run(t, from.exampleId ?? null, from.draftItemId ?? null, now());
      return proposalRow(db.prepare("SELECT * FROM style_proposals WHERE id = ?").get(Number(r.lastInsertRowid)) as Record<string, unknown>);
    },
    /** Accepts a pending proposal, optionally with my edited wording, as a rule. */
    acceptProposal(id: number, text?: string): StyleRule {
      return db.transaction(() => {
        const p = db.prepare("SELECT * FROM style_proposals WHERE id = ?").get(id) as Record<string, unknown> | undefined;
        if (!p) throw new StyleError("not_found");
        if (p.status !== "pending") throw new StyleError("not_pending");
        const rule = insertRule(text ?? (p.text as string), "proposal", (p.draft_item_id as number | null) ?? null);
        db.prepare("UPDATE style_proposals SET status = 'accepted', decided_at = ? WHERE id = ?").run(now(), id);
        return rule;
      })();
    },
    /** Rejects a pending proposal; the same text is never proposed again. */
    rejectProposal(id: number): void {
      db.transaction(() => {
        const p = db.prepare("SELECT * FROM style_proposals WHERE id = ?").get(id) as Record<string, unknown> | undefined;
        if (!p) throw new StyleError("not_found");
        if (p.status !== "pending") throw new StyleError("not_pending");
        db.prepare("UPDATE style_proposals SET status = 'rejected', decided_at = ? WHERE id = ?").run(now(), id);
        db.prepare("INSERT OR IGNORE INTO style_rejected (text_key, rejected_at) VALUES (?, ?)").run(textKey(p.text as string), now());
      })();
    },

    /** What a drafting run gets: every rule, and the most recent example pairs. Never proposals. */
    forPrompt(examples: number): { rules: string[]; examples: { draft: string; sent: string }[] } {
      return {
        rules: this.rules().map((r) => r.text),
        examples: this.examples(examples).map((e) => ({ draft: e.draft, sent: e.sent })),
      };
    },
  };
}

export type StyleStore = ReturnType<typeof createStyleStore>;

/** Deletes example pairs and decided-rejected proposals older than `days`. Rules are kept until I delete them. */
export function pruneStyle(db: DB, days: number, now: number = Date.now()): { examples: number; proposals: number } {
  const cutoff = now - days * 86_400_000;
  return db.transaction(() => ({
    examples: db.prepare("DELETE FROM style_examples WHERE created_at < ?").run(cutoff).changes,
    proposals: db.prepare("DELETE FROM style_proposals WHERE status = 'rejected' AND coalesce(decided_at, created_at) < ?").run(cutoff).changes,
  }))();
}
