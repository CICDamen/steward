// Design D3: only route handlers for my requests may create approvals. Background code (the scheduler,
// planner, sync and capture modules) must not be able to reach `user-action.ts`, which an approval
// needs, through any chain of runtime imports. Type-only imports don't count: they vanish at build.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SERVER = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(SERVER, "..");
const USER_ACTION = join(SERVER, "user-action.ts");
const BACKGROUND = /(^|[-/])(scheduler|planner|sync|capture)[^/]*\.ts$/;

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function runtimeImports(file: string): string[] {
  const out: string[] = [];
  for (const m of readFileSync(file, "utf8").matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2];
    if (!spec?.startsWith(".")) continue;
    const base = resolve(dirname(file), spec).replace(/\.js$/, "");
    for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
      try {
        readFileSync(candidate);
        out.push(candidate);
        break;
      } catch {
        // try the next extension
      }
    }
  }
  return out;
}

/** The import chain from `file` to `target`, or undefined when there is none. */
function chainTo(file: string, target: string, seen = new Set<string>()): string[] | undefined {
  if (file === target) return [file];
  if (seen.has(file)) return undefined;
  seen.add(file);
  for (const next of runtimeImports(file)) {
    const rest = chainTo(next, target, seen);
    if (rest) return [file, ...rest];
  }
  return undefined;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("approval boundary", () => {
  const background = sources(SRC).filter((f) => BACKGROUND.test(relative(SRC, f)));

  it("finds the background modules it guards", () => {
    const names = background.map((f) => relative(SRC, f));
    expect(names).toEqual(expect.arrayContaining(["server/scheduler.ts", "server/capture.ts"]));
  });

  it("follows runtime imports and skips type-only ones", () => {
    expect(chainTo(join(SERVER, "capture.ts"), join(SERVER, "tasks.ts"))).toBeDefined();
    // gateway.ts names UserAction in its types only.
    expect(chainTo(join(SERVER, "gateway.ts"), USER_ACTION)).toBeUndefined();
  });

  it("keeps the scheduler, planner, sync and capture modules from reaching user-action.ts", () => {
    for (const file of background) {
      const chain = chainTo(file, USER_ACTION);
      expect(chain?.map((f) => relative(SRC, f)).join(" -> "), relative(SRC, file)).toBeUndefined();
    }
  });
});
