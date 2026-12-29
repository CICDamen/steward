import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

describe("styles", () => {
  it("turns off animation when the device asks for reduced motion", () => {
    const block = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(block).toMatch(/animation:\s*none\s*!important/);
    expect(block).toMatch(/transition:\s*none\s*!important/);
  });

  it("defines a dark palette and loads nothing from another origin", () => {
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)/);
    expect(css).not.toMatch(/@import|url\(\s*["']?https?:/);
  });

  it("colours the browser's bars with the page background in each mode", () => {
    const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    expect(page).toContain('<meta name="theme-color" content="#f6f7f9" media="(prefers-color-scheme: light)" />');
    expect(page).toContain('<meta name="theme-color" content="#0e1014" media="(prefers-color-scheme: dark)" />');
    expect(css).toMatch(/--surface-0: #f6f7f9;/);
    expect(css).toMatch(/--surface-0: #0e1014;/);
  });

  it("hides focus rings after a tap, last so it wins over the others", () => {
    const rule = 'html[data-input="pointer"] .filter-chip:has(select:focus-visible) { outline: none; }';
    expect(css).toContain(rule);
    expect(css.lastIndexOf(":focus-visible")).toBeLessThan(css.indexOf(rule) + rule.length);
  });

  it("keeps tap targets at 44px", () => {
    expect(css).toMatch(/--tap:\s*44px/);
  });
});
