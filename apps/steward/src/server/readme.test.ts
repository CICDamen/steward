import { readFileSync } from "node:fs";
import { parseConfig } from "@steward/config";
import { describe, expect, it } from "vitest";

const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");

describe("README", () => {
  it("documents exactly the drafts config keys the schema has", () => {
    const config = parseConfig({ gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } });
    const documented = [...readme.matchAll(/^\| `drafts\.(\w+)` \|/gm)].map((m) => m[1]).sort();
    expect(documented).toEqual(Object.keys(config.drafts).sort());
  });
});
