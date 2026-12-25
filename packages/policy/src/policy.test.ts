import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ActionClass,
  type Approval,
  type Call,
  type SessionState,
  type ToolSpec,
  decide,
} from "./index.js";

const registry: ToolSpec[] = [
  { name: "calendar_events", actionClass: "read", untrusted: true, outboundCapable: false },
  { name: "gmail_recent_important", actionClass: "read", untrusted: true, outboundCapable: false },
  { name: "clock", actionClass: "read", untrusted: false, outboundCapable: false },
  { name: "note_save", actionClass: "write_internal", untrusted: false, outboundCapable: false },
  { name: "share_note", actionClass: "write_internal", untrusted: false, outboundCapable: true },
  { name: "gmail_send", actionClass: "send", untrusted: false, outboundCapable: false },
  { name: "gmail_delete", actionClass: "delete", untrusted: false, outboundCapable: false },
  { name: "pay_invoice", actionClass: "pay", untrusted: false, outboundCapable: false },
];

const NOW = 1_000_000;
const clean: SessionState = { tainted: false };
const tainted: SessionState = { tainted: true };

function call(tool: string, over: Partial<Call> = {}): Call {
  return { tool, argsValid: true, argsHash: "h1", sessionId: "s1", ...over };
}

function approval(over: Partial<Approval> = {}): Approval {
  return { id: "a1", sessionId: "s1", tool: "gmail_send", argsHash: "h1", expiresAt: NOW + 60_000, consumed: false, ...over };
}

describe("action-policy scenarios", () => {
  it("denies an unknown tool", () => {
    const d = decide(call("rm_rf"), registry, clean, [], NOW);
    expect(d).toEqual({ verdict: "deny", reason: "unknown_tool", session: clean, consumedApprovalId: "" });
  });

  it("denies malformed arguments", () => {
    const d = decide(call("calendar_events", { argsValid: false }), registry, clean, [], NOW);
    expect(d.verdict).toBe("deny");
    expect(d.reason).toBe("invalid_arguments");
    expect(d.session.tainted).toBe(false);
  });

  it("allows a registered read tool", () => {
    const d = decide(call("clock"), registry, clean, [], NOW);
    expect(d).toEqual({ verdict: "allow", reason: "allowed", session: clean, consumedApprovalId: "" });
  });

  it.each(["gmail_send", "gmail_delete", "pay_invoice"])("needs approval for outbound %s without one", (tool) => {
    const d = decide(call(tool), registry, clean, [], NOW);
    expect(d.verdict).toBe("needs_approval");
    expect(d.reason).toBe("approval_required");
  });

  it("taints the session after an untrusted read", () => {
    const d = decide(call("gmail_recent_important"), registry, clean, [], NOW);
    expect(d.verdict).toBe("allow");
    expect(d.session.tainted).toBe(true);
  });

  it("treats calendar text as untrusted", () => {
    expect(decide(call("calendar_events"), registry, clean, [], NOW).session.tainted).toBe(true);
  });

  it("needs approval for an outbound-capable internal write in a tainted session", () => {
    expect(decide(call("share_note"), registry, tainted, [], NOW).verdict).toBe("needs_approval");
    expect(decide(call("share_note"), registry, clean, [], NOW).verdict).toBe("allow");
    expect(decide(call("note_save"), registry, tainted, [], NOW).verdict).toBe("allow");
  });

  it("allows and consumes an exactly matching approval", () => {
    const d = decide(call("gmail_send"), registry, clean, [approval()], NOW);
    expect(d).toEqual({ verdict: "allow", reason: "approved", session: clean, consumedApprovalId: "a1" });
  });

  it("refuses reuse of a consumed approval", () => {
    const d = decide(call("gmail_send"), registry, clean, [approval({ consumed: true })], NOW);
    expect(d.verdict).toBe("needs_approval");
    expect(d.consumedApprovalId).toBe("");
  });

  it("does not cover different arguments, tool or session", () => {
    expect(decide(call("gmail_send", { argsHash: "h2" }), registry, clean, [approval()], NOW).verdict).toBe(
      "needs_approval",
    );
    expect(decide(call("gmail_delete"), registry, clean, [approval()], NOW).verdict).toBe("needs_approval");
    expect(decide(call("gmail_send", { sessionId: "s2" }), registry, clean, [approval()], NOW).verdict).toBe(
      "needs_approval",
    );
  });

  it("refuses an expired approval", () => {
    expect(decide(call("gmail_send"), registry, clean, [approval({ expiresAt: NOW })], NOW).verdict).toBe(
      "needs_approval",
    );
  });

  it("is deterministic", () => {
    const c = call("gmail_send");
    const appr = [approval()];
    expect(decide(c, registry, tainted, appr, NOW)).toEqual(decide(c, registry, tainted, appr, NOW));
  });
});

// ---- Property tests mirroring invariants I1–I5 (design D4) ----
// Oracles are written independently of the implementation's helpers.

const OUTBOUND: ActionClass[] = ["send", "delete", "pay"];
function oracleNeedsApproval(reg: ToolSpec[], tool: string, tainted: boolean): boolean {
  return reg.some(
    (t) =>
      t.name === tool &&
      (OUTBOUND.includes(t.actionClass) || (t.actionClass === "write_internal" && t.outboundCapable && tainted)),
  );
}
function oracleMatches(a: Approval, c: Call, now: number): boolean {
  return a.sessionId === c.sessionId && a.tool === c.tool && a.argsHash === c.argsHash && !a.consumed && now < a.expiresAt;
}

const classes: ActionClass[] = ["read", "write_internal", "send", "delete", "pay"];
const names = ["t0", "t1", "t2", "t3"];
const arbTool = fc.record({
  name: fc.constantFrom(...names),
  actionClass: fc.constantFrom(...classes),
  untrusted: fc.boolean(),
  outboundCapable: fc.boolean(),
});
const arbCall = fc.record({
  tool: fc.constantFrom(...names, "unknown"),
  argsValid: fc.boolean(),
  argsHash: fc.constantFrom("h1", "h2"),
  sessionId: fc.constantFrom("s1", "s2"),
});
const arbApproval = fc.record({
  id: fc.constantFrom("a1", "a2", "a3"),
  sessionId: fc.constantFrom("s1", "s2"),
  tool: fc.constantFrom(...names),
  argsHash: fc.constantFrom("h1", "h2"),
  expiresAt: fc.integer({ min: NOW - 10, max: NOW + 10 }),
  consumed: fc.boolean(),
});
const arbInput = fc.tuple(
  arbCall,
  fc.array(arbTool, { maxLength: 6 }),
  fc.record({ tainted: fc.boolean() }),
  fc.array(arbApproval, { maxLength: 4 }),
  fc.integer({ min: NOW - 5, max: NOW + 5 }),
);

describe("action-policy invariants (property tests)", () => {
  it("I1: unknown tool or invalid args is denied", () => {
    fc.assert(
      fc.property(arbInput, ([c, reg, s, appr, now]) => {
        const known = reg.some((t) => t.name === c.tool);
        if (!known || !c.argsValid) expect(decide(c, reg, s, appr, now).verdict).toBe("deny");
      }),
    );
  });

  it("I2: outbound allow only with a matching unconsumed approval, which is the one consumed", () => {
    fc.assert(
      fc.property(arbInput, ([c, reg, s, appr, now]) => {
        const d = decide(c, reg, s, appr, now);
        if (d.verdict === "allow" && oracleNeedsApproval(reg, c.tool, s.tainted)) {
          expect(appr.some((a) => a.id === d.consumedApprovalId && oracleMatches(a, c, now))).toBe(true);
        }
      }),
    );
  });

  it("I3: taint is monotone and set by allowed untrusted reads", () => {
    fc.assert(
      fc.property(arbInput, ([c, reg, s, appr, now]) => {
        const d = decide(c, reg, s, appr, now);
        if (s.tainted) expect(d.session.tainted).toBe(true);
        if (d.verdict === "allow" && reg.some((t) => t.name === c.tool && t.untrusted)) {
          expect(d.session.tainted).toBe(true);
        }
        if (d.verdict !== "allow") expect(d.session.tainted).toBe(s.tainted);
        if (!s.tainted && !reg.some((t) => t.name === c.tool && t.untrusted)) expect(d.session.tainted).toBe(false);
      }),
    );
  });

  it("I4: calls not needing approval are allowed and consume nothing", () => {
    fc.assert(
      fc.property(arbInput, ([c, reg, s, appr, now]) => {
        const d = decide(c, reg, s, appr, now);
        const known = reg.some((t) => t.name === c.tool);
        if (known && c.argsValid && !oracleNeedsApproval(reg, c.tool, s.tainted)) {
          expect(d.verdict).toBe("allow");
          expect(d.consumedApprovalId).toBe("");
        }
        if (d.verdict !== "allow") expect(d.consumedApprovalId).toBe("");
      }),
    );
  });

  it("I5: every input yields exactly one verdict with a consistent reason", () => {
    fc.assert(
      fc.property(arbInput, ([c, reg, s, appr, now]) => {
        const d = decide(c, reg, s, appr, now);
        expect(["allow", "deny", "needs_approval"]).toContain(d.verdict);
        const denyReason = d.reason === "unknown_tool" || d.reason === "invalid_arguments";
        expect(d.verdict === "deny").toBe(denyReason);
      }),
    );
  });
});
