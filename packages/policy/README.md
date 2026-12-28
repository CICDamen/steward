# @steward/policy

The action policy: one pure function, `decide()`, that the gateway calls before every tool call.
It returns `allow`, `deny` or `needs_approval` and the session's updated taint state.
Its guarantees are proved with [LemmaScript](https://github.com/midspiral/LemmaScript) and Dafny,
not just tested.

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

In milestone 1 there is no approval channel: the gateway treats `needs_approval` as a refusal.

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
| `scripts/mutate.mjs` | Mutation test of the spec |

## Running the proofs

Needs [Dafny 4.11.0](https://github.com/dafny-lang/dafny/releases/tag/v4.11.0) on `PATH`. The release zip bundles Z3.
Without ICU installed, set `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1`.

```sh
pnpm --filter @steward/policy verify   # lsc check --backend=dafny: regenerate and prove
pnpm --filter @steward/policy mutate   # every mutant must be killed
pnpm --filter @steward/policy test     # scenario and property tests
```

After changing `src/policy.ts`, run `verify`. If the generated code changed, carry the proof additions
over into `src/policy.dfy` (LemmaScript's three-way merge does this with `lsc regen --backend=dafny`)
and commit all three files. CI fails when the committed Dafny is out of date or a proof breaks.
