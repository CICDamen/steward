import type { StewardConfig } from "@steward/config";
import { type Context, Hono } from "hono";
import { z } from "zod";
import type { DB } from "./db.js";
import { type DraftTrigger, draftItem, draftRun, latestDraftRun, recentDraftRuns, runningDraftRun } from "./drafts.js";
import { nextDraftRun } from "./scheduler.js";
import { RULE_MAX_CHARS, StyleError, type StyleStore } from "./style.js";

export interface DraftRouteDeps {
  db: DB;
  config: StewardConfig;
  style: StyleStore;
  /** Starts a drafting run, as the scheduler does. */
  draftsJob: (trigger: DraftTrigger) => Promise<unknown>;
}

const RuleText = z.strictObject({ text: z.string().min(1).max(RULE_MAX_CHARS) });
const AcceptBody = z.strictObject({ text: z.string().min(1).max(RULE_MAX_CHARS).optional() });

const id = (c: Context) => {
  const n = Number(c.req.param("id"));
  return Number.isInteger(n) && n > 0 ? n : null;
};

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T | null> {
  const parsed = schema.safeParse(await c.req.json().catch(() => ({})));
  return parsed.success ? parsed.data : null;
}

function styleError(c: Context, e: unknown) {
  if (!(e instanceof StyleError)) throw e;
  return c.json({ error: e.code }, e.code === "not_found" ? 404 : e.code === "not_pending" ? 409 : 400);
}

/** Reply-draft summaries, "Run now", draft feedback and the style memory screen (mounted under /api). */
export function draftRoutes(deps: DraftRouteDeps): Hono {
  const { db, style } = deps;
  const app = new Hono();

  app.get("/drafts/latest", (c) =>
    c.json({
      enabled: deps.config.drafts.enabled,
      running: runningDraftRun(db) !== null,
      run: latestDraftRun(db),
      nextRunAt: nextDraftRun(deps.config),
    }),
  );
  app.get("/drafts/runs", (c) => c.json({ runs: recentDraftRuns(db) }));
  app.get("/drafts/runs/:id", (c) => {
    const run = draftRun(db, c.req.param("id"));
    return run ? c.json(run) : c.json({ error: "not_found" }, 404);
  });
  /** Starts a run now, on any day. The client polls /drafts/latest for the result. */
  app.post("/drafts/run", (c) => {
    if (!deps.config.drafts.enabled) return c.json({ error: "drafting is off" }, 409);
    if (runningDraftRun(db)) return c.json({ error: "a run is in progress" }, 409);
    void deps.draftsJob("manual");
    return c.json({ started: true }, 202);
  });
  app.post("/drafts/items/:id/feedback", async (c) => {
    const itemId = id(c);
    const item = itemId === null ? null : draftItem(db, itemId);
    if (!item || item.outcome === "skipped") return c.json({ error: "not_found" }, 404);
    const b = await body(c, RuleText);
    if (!b) return c.json({ error: "invalid" }, 400);
    try {
      return c.json(style.addFeedback(item.id, b.text), 201);
    } catch (e) {
      return styleError(c, e);
    }
  });

  app.get("/style", (c) => c.json({ rules: style.rules(), examples: style.examples(), proposals: style.proposals("pending") }));
  /** How many proposals wait for a decision, for the navigation. */
  app.get("/style/pending", (c) => c.json({ count: style.proposals("pending").length }));
  app.post("/style/rules", async (c) => {
    const b = await body(c, RuleText);
    if (!b) return c.json({ error: "invalid" }, 400);
    try {
      return c.json(style.addRule(b.text), 201);
    } catch (e) {
      return styleError(c, e);
    }
  });
  app.put("/style/rules/:id", async (c) => {
    const ruleId = id(c);
    const b = await body(c, RuleText);
    if (ruleId === null || !b) return c.json({ error: "invalid" }, 400);
    try {
      return c.json(style.updateRule(ruleId, b.text));
    } catch (e) {
      return styleError(c, e);
    }
  });
  app.delete("/style/rules/:id", (c) => {
    const ruleId = id(c);
    return ruleId !== null && style.deleteRule(ruleId) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });
  app.delete("/style/examples/:id", (c) => {
    const exampleId = id(c);
    return exampleId !== null && style.deleteExample(exampleId) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });
  app.post("/style/proposals/:id/accept", async (c) => {
    const proposalId = id(c);
    const b = await body(c, AcceptBody);
    if (proposalId === null || !b) return c.json({ error: "invalid" }, 400);
    try {
      return c.json(style.acceptProposal(proposalId, b.text));
    } catch (e) {
      return styleError(c, e);
    }
  });
  app.post("/style/proposals/:id/reject", (c) => {
    const proposalId = id(c);
    if (proposalId === null) return c.json({ error: "invalid" }, 400);
    try {
      style.rejectProposal(proposalId);
      return c.body(null, 204);
    } catch (e) {
      return styleError(c, e);
    }
  });

  return app;
}
