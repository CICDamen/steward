import { randomUUID } from "node:crypto";
import { z } from "zod";
import { type AgentRuntime, queryOptions } from "./agent/options.js";
import { type QueryFn, runTurn } from "./agent/runner.js";
import type { AuditLog } from "./audit/log.js";
import { recordRun } from "./audit/record.js";
import type { DB } from "./db.js";
import type { GatewayClient } from "./gateway.js";
import { styleLearningPrompt } from "./prompts.js";
import { RULE_MAX_CHARS, type StyleStore } from "./style.js";

export const LearnedRules = z.object({
  rules: z.array(z.string().max(RULE_MAX_CHARS)).max(3).describe("Proposed general style rules; empty if none."),
});

const learnedRulesSchema: Record<string, unknown> = (() => {
  const { $schema: _drop, ...schema } = z.toJSONSchema(LearnedRules, { target: "draft-07" }) as Record<string, unknown>;
  return { $schema: "http://json-schema.org/draft-07/schema#", ...schema };
})();

const SentReply = z.union([
  z.object({ replied: z.literal(false) }),
  z.object({ replied: z.literal(true), sentAt: z.string(), text: z.string() }),
]);

/** Text compared for "sent unchanged": line endings, trailing spaces and blank-line runs don't count as edits. */
export function comparable(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A proposal may not name an address or a link: style rules are about wording, never about where mail goes. */
export function acceptableProposal(text: string): boolean {
  return !/@|https?:\/\/|www\.|\b(bcc|cc)\b/i.test(text);
}

export interface LearnDeps {
  db: DB;
  style: StyleStore;
  gateway: GatewayClient;
  audit: AuditLog;
  runtime: AgentRuntime;
  queryFn: QueryFn;
  now?: () => number;
  log?: (msg: string) => void;
}

export interface LearnResult {
  checked: number;
  accepted: number;
  edited: number;
  expired: number;
  proposals: number;
}

interface OpenDraft {
  id: number;
  thread_id: string;
  body: string | null;
  created_at: number;
}

/**
 * The learning step (design D9): for each draft still waiting, ask the gateway (no model) whether I
 * replied. A reply identical to the draft counts as accepted. A different one is stored as an example,
 * and a tool-less model call turns the pair into proposals, which wait for my decision. Nothing here
 * writes a rule.
 */
export async function learnFromSent(deps: LearnDeps): Promise<LearnResult> {
  const { db, style, gateway } = deps;
  const now = deps.now ?? Date.now;
  const config = deps.runtime.config;
  const result: LearnResult = { checked: 0, accepted: 0, edited: 0, expired: 0, proposals: 0 };
  const open = db
    .prepare("SELECT id, thread_id, body, created_at FROM draft_items WHERE channel = 'mail' AND outcome <> 'skipped' AND sent_state IS NULL ORDER BY id")
    .all() as OpenDraft[];
  const setState = db.prepare("UPDATE draft_items SET sent_state = ? WHERE id = ?");
  const maxAge = config.drafts.threadMaxAgeDays * 86_400_000;
  const session = `style:${randomUUID()}`;

  for (const d of open) {
    if (now() - d.created_at > maxAge) {
      setState.run("expired", d.id);
      result.expired++;
      continue;
    }
    const res = await gateway.callTool(session, "gmail_sent_reply", { threadId: d.thread_id });
    const sent = res.ok ? SentReply.safeParse(res.data) : null;
    if (!sent?.success) {
      deps.log?.(`learn: sent reply for draft ${d.id} could not be read`);
      continue;
    }
    result.checked++;
    if (!sent.data.replied) continue;
    const draft = d.body ?? "";
    const mine = sent.data.text;
    if (comparable(draft) === comparable(mine)) {
      setState.run("accepted", d.id);
      result.accepted++;
      continue;
    }
    const example = db.transaction(() => {
      setState.run("edited", d.id);
      return style.addExample(d.id, draft, mine);
    })();
    result.edited++;
    for (const text of await propose(deps, draft, mine, d.id)) {
      if (acceptableProposal(text) && style.addProposal(text, { exampleId: example.id, draftItemId: d.id })) result.proposals++;
    }
  }
  return result;
}

/** One tool-less model call with only the pair and the current rules. */
async function propose(deps: LearnDeps, draft: string, sent: string, draftItemId: number): Promise<string[]> {
  const config = deps.runtime.config;
  const session = `style:${randomUUID()}`;
  const rules = deps.style.rules().map((r) => `- ${r.text}`);
  const prompt = `Current rules:
${rules.length > 0 ? rules.join("\n") : "(none)"}

steward's draft:
<<<
${draft}
>>>

What I sent:
<<<
${sent}
>>>`;
  const turn = recordRun(
    deps.audit,
    { trigger: "style", sessionId: session, threadId: null, model: config.model.id },
    (onRefusal) =>
      runTurn(
        deps.queryFn,
        prompt,
        queryOptions(deps.runtime, { threadId: session, systemPrompt: styleLearningPrompt(), outputSchema: learnedRulesSchema, onRefusal, noTools: true, ephemeral: true }),
      ),
    deps.log,
  );
  for await (const ev of turn) {
    if (ev.type === "error") {
      deps.log?.(`learn: proposals for draft ${draftItemId} failed (${ev.kind})`);
      return [];
    }
    if (ev.type === "done") {
      const out = LearnedRules.safeParse(ev.structured);
      return out.success ? out.data.rules : [];
    }
  }
  return [];
}
