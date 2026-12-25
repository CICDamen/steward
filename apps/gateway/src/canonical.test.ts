import { describe, expect, it } from "vitest";
import { argsHash, canonicalJson } from "./canonical.js";

describe("canonical argument hashing", () => {
  it("ignores key order at every depth", () => {
    const a = { to: "x@example.com", body: { b: 1, a: [1, { y: 2, x: 1 }] } };
    const b = { body: { a: [1, { x: 1, y: 2 }], b: 1 }, to: "x@example.com" };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(argsHash("gmail_send", a)).toBe(argsHash("gmail_send", b));
  });

  it("changes when any value changes", () => {
    const base = { to: "x@example.com", amount: 10, tags: ["a", "b"] };
    const h = argsHash("pay", base);
    expect(argsHash("pay", { ...base, to: "y@example.com" })).not.toBe(h);
    expect(argsHash("pay", { ...base, amount: 11 })).not.toBe(h);
    expect(argsHash("pay", { ...base, tags: ["b", "a"] })).not.toBe(h);
    expect(argsHash("pay", { ...base, extra: null })).not.toBe(h);
  });

  it("binds the tool name", () => {
    expect(argsHash("gmail_send", { a: 1 })).not.toBe(argsHash("gmail_delete", { a: 1 }));
  });

  it("distinguishes types that JSON-look alike", () => {
    expect(argsHash("t", { n: 1 })).not.toBe(argsHash("t", { n: "1" }));
  });

  it("rejects non-JSON values", () => {
    expect(() => canonicalJson({ n: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalJson({ d: new Date(0) })).toThrow(TypeError);
    expect(() => canonicalJson({ f: () => 1 })).toThrow(TypeError);
  });
});
