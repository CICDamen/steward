// Mutation test for the proved modules: each mutant breaks the implementation in a
// generated Dafny file (generated code + proof additions) and must make Dafny fail.
// A surviving mutant means no contract pins that behavior. A mutant is one or more
// [from, to] replacements, each of which must match exactly once.
// Usage: node scripts/mutate.mjs   (needs `dafny` on PATH)
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

const policyMutants = [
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
].map(([name, from, to]) => [name, [[from, to]]]);

const SEND_CHECK = 'if ((((((((((((StringIndexOf(url, "/send") >= 0)';
const POST_DRAFTS = 'if (url == "https://gmail.googleapis.com/gmail/v1/users/me/drafts") then';
const B = "https://gmail.googleapis.com/gmail/v1/users/me/";

const mailGuardMutants = [
  ["allow drafts/send", [[SEND_CHECK, "if (((((((((((false"], [POST_DRAFTS, `if (url == "${B}drafts" || url == "${B}drafts/send") then`]]],
  ["allow messages/send", [[SEND_CHECK, "if (((((((((((false"], [POST_DRAFTS, `if (url == "${B}drafts" || url == "${B}messages/send") then`]]],
  ["allow DELETE on a draft", [["if (method_ == \"PUT\") then", "if ((method_ == \"PUT\") || (method_ == \"DELETE\")) then"]]],
  ["accept % in an ID", [["(c == 45)) || (c == 95))", "(c == 45)) || (c == 95)) || (c == 37)"]]],
  ["accept a trailing path segment", [["if ((n < |rest|) && ((rest[n] as int) == 63)) then", "if (n < |rest|) then"]]],
  ["drop the steward-draft-ID check", [["if !(containsFrom(stewardDraftIds, draftId, 0)) then", "if false then"]]],
  ["add a recipient that isn't a participant", [["(keepFrom(msg.to, me, to, 0) + keepFrom(msg.cc, me, to, 0))", "(keepFrom(msg.to, me, to, 0) + keepFrom(msg.cc, me, to, 0) + [\"x@evil.example\"])"]]],
  ["keep my own address in To", [["      var to := keepFrom(primary, me, [], 0);", "      var to := keepFrom(primary, [], [], 0);"]]],
  ["ignore Reply-To", [["var primary := (if (|msg.replyTo| > 0) then msg.replyTo else msg.from);", "var primary := msg.from;"]]],
  ["allow CR/LF in the subject", [["(hasCrLfFrom(msg.subject, 0) || hasCrLfFrom(msg.messageId, 0))", "(false || hasCrLfFrom(msg.messageId, 0))"]]],
  ["take the thread ID from the wrong field", [["ReplyEnvelope(true, EnvelopeReason.ok, msg.threadId, msg.messageId,", "ReplyEnvelope(true, EnvelopeReason.ok, msg.messageId, msg.messageId,"]]],
  ["always add Re:", [["(if hasRe then msg.subject else (\"Re: \" + msg.subject))", "(\"Re: \" + msg.subject)"]]],
  ["skip the edit-hash comparison", [["if ((record.exists_ && state.recordedDraftExists) && (state.recordedDraftHash != record.contentHash)) then", "if false then"]]],
  ["replace at a draft ID other than the recorded one", [["DraftDecision(DraftAction.replace, DraftReason.ok, record.draftId)", "DraftDecision(DraftAction.replace, DraftReason.ok, \"other\")"]]],
  ["redraft a message already answered", [["if (record.exists_ && (record.answeredMessageId == state.newestMessageId)) then", "if false then"]]],
  ["touch a thread with someone else's draft", [["if state.otherDraftInThread then", "if false then"]]],
];

const calendarGuardMutants = [
  ["change or delete any event", [["if !(hasBlockIdFrom(blockEventIds, eventId, 0)) then", "if false then"]]],
  ["change or delete without sendUpdates=none", [["(url != ((eventPrefix + eventId) + \"?sendUpdates=none\"))", "(url != (eventPrefix + eventId))"]]],
  ["create without sendUpdates=none", [["if (url == \"https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none\") then", "if (url == \"https://www.googleapis.com/calendar/v3/calendars/primary/events\") then"]]],
  ["create with sendUpdates=all", [["if (url == \"https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none\") then", "if (url == \"https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all\") then"]]],
  ["create on another calendar", [["if (url == \"https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none\") then", "if (url == \"https://www.googleapis.com/calendar/v3/calendars/other/events?sendUpdates=none\") then"]]],
  ["allow PUT", [["if ((method_ == \"PATCH\") || (method_ == \"DELETE\")) then", "if ((method_ == \"PATCH\") || (method_ == \"DELETE\") || (method_ == \"PUT\")) then"]]],
  ["report a delete as an update", [["else CalendarRoute.event_delete)", "else CalendarRoute.event_update)"]]],
  ["accept % in an event ID", [["((c >= 97) && (c <= 118))", "((c >= 97) && (c <= 118)) || (c == 37)"]]],
  ["accept a slash in a calendar ID", [["(c == 95)) || (c == 37))", "(c == 95)) || (c == 37)) || (c == 47)"]]],
  ["accept dot segments in a calendar ID", [["((calendarId == \"\") || isPathTrick(calendarId))", "(calendarId == \"\")"]]],
  ["read any path below a calendar", [["+ \"/events?\"))) then", "+ \"/\"))) then"], ["|((calendarPrefix + calendarId) + \"/events?\")|]", "|((calendarPrefix + calendarId) + \"/\")|]"], ["(|url| >= |((calendarPrefix + calendarId) + \"/events?\")|", "(|url| >= |((calendarPrefix + calendarId) + \"/\")|"]]],
  ["read one event with a trailing path", [["(url == (eventPrefix + eventId))", "true"]]],
];

const targets = [
  ["policy.dfy", policyMutants],
  ["mail-guard.dfy", mailGuardMutants],
  ["calendar-guard.dfy", calendarGuardMutants],
];

const dir = mkdtempSync(join(tmpdir(), "policy-mutants-"));
const env = { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: "1" };
let survivors = 0;
let killed = 0;

const jobs = [];
for (const [fileName, mutants] of targets) {
  const src = readFileSync(new URL(`../src/${fileName}`, import.meta.url), "utf8");
  for (const [name, edits] of mutants) {
    let mutated = src;
    let ok = true;
    for (const [from, to] of edits) {
      const count = mutated.split(from).length - 1;
      if (count !== 1) {
        console.error(`ERROR  ${fileName}: ${name}: pattern found ${count} times (expected 1)`);
        process.exitCode = 2;
        ok = false;
        break;
      }
      mutated = mutated.replace(from, to);
    }
    jobs.push({ fileName, name, mutated: ok ? mutated : null });
  }
}

async function check({ fileName, name, mutated }, index) {
  if (mutated === null) return;
  const file = join(dir, `mutant-${index}.dfy`);
  writeFileSync(file, mutated);
  const { code, out } = await new Promise((resolve, reject) => {
    const p = spawn("dafny", ["verify", "--cores", "1", file], { env });
    let text = "";
    p.stdout.on("data", (d) => (text += d));
    p.stderr.on("data", (d) => (text += d));
    p.on("error", reject);
    p.on("close", (c) => resolve({ code: c, out: text }));
  });
  if (code === 0) {
    survivors++;
    console.log(`SURVIVED  ${fileName}: ${name}`);
  } else if (!/verifier finished with \d+ verified, [1-9]\d* error/.test(out)) {
    // Killed by a parse or resolution error, not by a proof: the mutant is invalid.
    console.error(`INVALID   ${fileName}: ${name}\n${out}`);
    process.exitCode = 2;
  } else {
    killed++;
    console.log(`killed    ${fileName}: ${name}`);
  }
}

// A few at a time: each Dafny run keeps about one core busy.
const queue = jobs.entries();
await Promise.all(
  Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (const [index, job] of queue) await check(job, index);
  }),
);
console.log(`${killed}/${jobs.length} mutants killed`);
if (survivors > 0) process.exitCode = 1;
