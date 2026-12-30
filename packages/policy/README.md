# @steward/policy

Three proved modules the gateway depends on. Their guarantees are proved with
[LemmaScript](https://github.com/midspiral/LemmaScript) and Dafny, not just tested.

- **The action policy** (`decide()`): the gateway calls it before every tool call. It returns
  `allow`, `deny` or `needs_approval` and the session's updated taint state.
- **The mail guard** (`gateGmailRequest()`, `buildReplyEnvelope()`, `decideDraft()`): the gateway's
  Gmail client depends on it. It's what keeps steward from sending mail. See [Mail guard](#mail-guard).
- **The calendar guard** (`gateCalendarRequest()`): every request to Google Calendar passes it. It's what limits steward
  to its own time blocks. See [Calendar guard](#calendar-guard).

## Model

- **Deny by default.** An unregistered tool, or arguments that failed the tool's schema, is denied.
- **Action classes.** Every tool declares one of `read`, `write_internal`, `send`, `delete`, `pay`.
  `send`, `delete` and `pay` always need an approval. A `write_internal` tool marked
  `outboundCapable` needs one once the session is tainted.
- **Taint.** A tool marked `untrusted` (mail, chat, calendar text) taints the session when it is
  allowed. Taint never clears.
- **Approvals.** An approval is bound to one session, one tool and the hash of the exact arguments.
  It is used at most once (`consumed`) and expires (`expiresAt`, epoch ms, valid while `now < expiresAt`).
  The gateway persists the consumption that `decide` reports.
- **Inputs, not ambient state.** The clock (`now`), the registry, the session and the approvals are
  parameters. Argument validation and hashing happen in the gateway (`apps/gateway/src/canonical.ts`),
  so `decide` only compares an opaque hash string.

Approvals come only from my own actions in the app. The gateway creates one on `POST /approvals`,
which only the app's token reaches and which accepts only app-only tools, so the agent and the
scheduler never get one. `decide` doesn't know where an approval came from: a `needs_approval` with
no matching approval is a refusal, whoever made the call.

## Proved invariants

Each `//@ ensures` clause on `decide` in [src/policy.ts](src/policy.ts) carries its invariant as a comment.
The contracts quantify over the inputs directly instead of calling the implementation's helpers, so a bug
in a helper can't hide inside the spec.

| # | Invariant | Status |
| :- | :- | :- |
| I1 | Unknown tool or invalid arguments ⇒ `deny` | proved |
| I2 | An outbound call is `allow`ed only if an unconsumed, unexpired approval for this session, tool and argument hash exists, and the returned `consumedApprovalId` is that approval's | proved |
| I3 | Taint is monotone, set by any allowed untrusted call, unchanged by refusals, and comes only from untrusted tools | proved |
| I4 | A known, valid call that needs no approval is allowed and consumes nothing; only an allowed call consumes | proved |
| I5 | `deny` ⇔ the reason is `unknown_tool` or `invalid_arguments` | proved |

**Spec strength.** `pnpm mutate` breaks the implementation in 16 ways (for example, ignoring expiry, the
session or the argument hash, dropping `pay` from the outbound classes, or never tainting). Each mutant
must make the proof fail. All 16 are killed.

**Trusted.** The proof covers `decide` and its helpers as written. These are trusted, with tests:
the LemmaScript translation to Dafny, the gateway's argument validation and canonical hashing, and the
gateway persisting taint and consumption correctly.

## Mail guard

The gateway's Google token holds `gmail.compose`, which can create drafts but can also send. Google has
no draft-only scope, and `decide()` sees tool names, never the HTTP requests a tool makes. So the guard
checks every Gmail request itself, in [src/mail-guard.ts](src/mail-guard.ts):

- **`gateGmailRequest(method, url, stewardDraftIds)`** checks the exact method and URL the HTTP layer is
  about to send. It allows only reads (list and get messages, threads and drafts), draft create, and
  draft update for a draft steward wrote. IDs in a path must be `[A-Za-z0-9_-]+`. Any other method,
  host, user, path or query placement is denied.
- **`buildReplyEnvelope(msg, me)`** builds a reply-all envelope from the thread's newest message: To is
  its Reply-To (or From), Cc its other To and Cc addresses, minus my own. The agent's draft text is not
  an input, so it can't change a recipient or a header.
- **`decideDraft(record, state)`** decides `create`, `replace` or `skip` for a thread, so a draft I've
  edited is never overwritten.

| # | Invariant | Status |
| :- | :- | :- |
| G1 | An allowed request is one allowlisted route on `https://gmail.googleapis.com/gmail/v1/users/me/`, with a well-formed ID | proved |
| G2 | Only GET, POST and PUT are allowed; no send, import, trash, modify, delete, settings, label, upload or watch endpoint ever is; every allowed write is a draft create or an update of a steward draft | proved |
| G3 | A PUT is allowed only for a steward draft ID | proved |
| G4 | Recipients are participants of the newest message, never me, at least one, and every eligible participant is included | proved |
| G5 | Thread ID, `In-Reply-To`, `References` and subject come from the newest message | proved |
| G6 | No CR or LF in any header value; each recipient is one bare address | proved |
| G7 | `replace` only for an unchanged steward draft answering an older message, at its recorded ID; never a second draft beside steward's; a thread with someone else's draft is skipped | proved |

**Spec strength.** `pnpm mutate` includes 16 mail-guard mutants, among them allowing `drafts/send` or
`messages/send`, accepting `%` in an ID, dropping the steward-draft check, adding a recipient, ignoring
Reply-To and skipping the edit-hash comparison. All 16 are killed.

**Trusted, with tests in the gateway:** the address parser that turns header values into bare
addresses, the MIME encoder, the normalisation behind the draft content hash, and the wiring that
sends every Gmail request through the gate. The gate sees only the method and the URL, so the
transport also refuses method-override headers.

## Calendar guard

The scope that lets steward create events, `calendar.events.owned`, also lets it change every event on calendars I own.
`gateCalendarRequest(method, url, blockEventIds)`, in [src/calendar-guard.ts](src/calendar-guard.ts), narrows that to:

| Request | Allowed when |
| :- | :- |
| List events | GET on one calendar's `/events`, without a dot segment or an encoded dot or slash in the calendar ID |
| Read one event | GET on my primary calendar, with no query |
| Create an event | POST to exactly `primary/events?sendUpdates=none` |
| Change or delete an event | PATCH or DELETE to exactly `primary/events/<id>?sendUpdates=none`, for an ID in `blockEventIds` |

| # | Invariant | Status |
| :- | :- | :- |
| C1 | An allowed request is one of these routes on `https://www.googleapis.com/calendar/v3/`, with a well-formed ID | proved |
| C2 | Every allowed write is on my primary calendar | proved |
| C3 | A change or delete is allowed only for an event steward created | proved |
| C4 | Every allowed write carries exactly `sendUpdates=none`, so nobody is notified | proved |

**Spec strength.** `pnpm mutate` includes 12 calendar-guard mutants, among them dropping the event ID check, dropping
`sendUpdates=none` and writing to another calendar. All 12 are killed.

**Trusted, with tests in the gateway:** the event's content (private, no guests), the record of which events steward
created, and the wiring that sends every Calendar request through the gate.

## Rules for this package

To stay inside what LemmaScript translates faithfully (lint enforces most of these):

- no imports, classes, exceptions, `async`, `new`, `Date`, `Math` or `process`
- plain records, string-literal unions and arrays
- no closures: scans are written as index recursion with `//@ decreases`, because PDD Kit's
  Lean translation refuses closures that capture parameters
- no `"none"` in a string-literal union: LemmaScript 0.6.24 emits it as `None`, which doesn't
  match the generated datatype member, so Dafny rejects the file

## Files

| File | What it is |
| :- | :- |
| `src/policy.ts` | The source of truth: code plus `//@` contracts |
| `src/policy.dfy.gen` | Generated Dafny. Always regenerable; never edit |
| `src/policy.dfy` | Generated Dafny plus proof additions (induction steps). Must differ from `.dfy.gen` only by additions |
| `src/mail-guard.ts` | The mail guard: code plus `//@` contracts |
| `src/mail-guard.dfy.gen`, `src/mail-guard.dfy` | Its generated Dafny, and the same plus proof additions |
| `src/calendar-guard.ts`, `src/calendar-guard.dfy.gen`, `src/calendar-guard.dfy` | The calendar guard, and its Dafny files as above |
| `scripts/mutate.mjs` | Mutation test of every module's specs |

## Running the proofs

Needs [Dafny 4.11.0](https://github.com/dafny-lang/dafny/releases/tag/v4.11.0) on `PATH`. The release zip bundles Z3.
Without ICU installed, set `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1`.

```sh
pnpm --filter @steward/policy verify   # lsc check --backend=dafny on every module: regenerate and prove
pnpm --filter @steward/policy mutate   # every mutant must be killed
pnpm --filter @steward/policy test     # scenario and property tests
```

After changing a proved module, run `verify`. If the generated code changed, carry the proof additions
over into the matching `.dfy` (LemmaScript's three-way merge does this with `lsc regen --backend=dafny`)
and commit all three files. CI fails when the committed Dafny is out of date or a proof breaks.
