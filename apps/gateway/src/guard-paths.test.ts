import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Keeps the mail guard the only path to Gmail (add-reply-drafts design D4): a Gmail client is built
// only in the guarded transport, and no gateway code names a Gmail send call. Tests are exempt
// because they exercise the guard's refusals.

const SRC = new URL(".", import.meta.url).pathname;
const TRANSPORT = "tools/google/gmail-transport.ts";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && !e.name.endsWith(".d.ts") ? [p] : [];
  });
}

const files = sources(SRC).map((p) => ({ path: relative(SRC, p), text: readFileSync(p, "utf8") }));

function offenders(pattern: RegExp, allowed: string[] = []): string[] {
  return files.filter((f) => !allowed.includes(f.path) && pattern.test(f.text)).map((f) => f.path);
}

describe("the mail guard is the only path to Gmail", () => {
  it("scans the gateway's sources", () => {
    expect(files.map((f) => f.path)).toContain(TRANSPORT);
  });

  it("builds a Gmail client only in the guarded transport", () => {
    expect(offenders(/\bGmail\s*\(/, [TRANSPORT])).toEqual([]);
    expect(offenders(/from\s+["']googleapis["']/)).toEqual([]);
  });

  it("names Gmail's host only in the guarded transport", () => {
    expect(offenders(/gmail\.googleapis\.com/, [TRANSPORT])).toEqual([]);
  });

  it("never names a Gmail send call", () => {
    expect(offenders(/messages\s*\.\s*send|drafts\s*\.\s*send/)).toEqual([]);
  });
});
