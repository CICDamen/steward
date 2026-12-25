// Mutation test for the policy spec: each mutant breaks the implementation in
// src/policy.dfy (generated code + proof additions) and must make Dafny fail.
// A surviving mutant means no contract pins that behavior.
// Usage: node scripts/mutate.mjs   (needs `dafny` on PATH)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const src = readFileSync(new URL("../src/policy.dfy", import.meta.url), "utf8");

const mutants = [
  ["skip unknown-tool denial", "if !(knownFrom(registry, call.tool, 0)) then", "if false then"],
  ["skip argument validation", "if !(call.argsValid) then", "if false then"],
  ["skip approval requirement", "if needsApprovalFrom(registry, call.tool, session.tainted, 0) then", "if false then"],
  ["never taint", "var tainted := (session.tainted || untrustedFrom(registry, call.tool, 0));", "var tainted := session.tainted;"],
  ["forget earlier taint", "var tainted := (session.tainted || untrustedFrom(registry, call.tool, 0));", "var tainted := untrustedFrom(registry, call.tool, 0);"],
  ["always taint", "var tainted := (session.tainted || untrustedFrom(registry, call.tool, 0));", "var tainted := true;"],
  ["accept consumed approvals", " && !(a.consumed))", ")"],
  ["accept expired approvals", " && (now < a.expiresAt))", ")"],
  ["accept approvals from another session", "((a.sessionId == call.sessionId) && (a.tool == call.tool))", "(a.tool == call.tool)"],
  ["accept approvals for another tool", "((a.sessionId == call.sessionId) && (a.tool == call.tool))", "(a.sessionId == call.sessionId)"],
  ["accept approvals for other arguments", " && (a.argsHash == call.argsHash))", ")"],
  ["pay is not outbound", "((c.send? || c.delete?) || c.pay?)", "(c.send? || c.delete?)"],
  ["outbound-capable write needs no approval when tainted", "((t.actionClass.write_internal? && t.outboundCapable) && tainted)", "false"],
  ["needs_approval taints the session", "Decision(Verdict.needs_approval, Reason.approval_required, session, \"\")", "Decision(Verdict.needs_approval, Reason.approval_required, SessionState(true), \"\")"],
  ["denial reason on an allowed call", "Decision(Verdict.allow, Reason.allowed, SessionState(tainted), \"\")", "Decision(Verdict.allow, Reason.unknown_tool, SessionState(tainted), \"\")"],
  ["consume an approval on a plain allow", "Decision(Verdict.allow, Reason.allowed, SessionState(tainted), \"\")", "Decision(Verdict.allow, Reason.allowed, SessionState(tainted), \"x\")"],
];

const dir = mkdtempSync(join(tmpdir(), "policy-mutants-"));
const env = { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: "1" };
let survivors = 0;
for (const [name, from, to] of mutants) {
  const count = src.split(from).length - 1;
  if (count !== 1) {
    console.error(`ERROR  ${name}: pattern found ${count} times (expected 1)`);
    process.exitCode = 2;
    continue;
  }
  const file = join(dir, "mutant.dfy");
  writeFileSync(file, src.replace(from, to));
  const r = spawnSync("dafny", ["verify", file], { encoding: "utf8", env });
  const out = `${r.stdout}${r.stderr}`;
  if (r.status === 0) {
    survivors++;
    console.log(`SURVIVED  ${name}`);
  } else if (!/verifier finished with \d+ verified, [1-9]\d* error/.test(out)) {
    // Killed by a parse or resolution error, not by a proof: the mutant is invalid.
    console.error(`INVALID   ${name}\n${out}`);
    process.exitCode = 2;
  } else {
    console.log(`killed    ${name}`);
  }
}
console.log(`${mutants.length - survivors}/${mutants.length} mutants killed`);
if (survivors > 0) process.exitCode = 1;
