# Tasks

## 1. Proved mail guard (contract-first)

- [x] 1.1 Write the types and signatures for `gateGmailRequest`, `buildReplyEnvelope` and `decideDraft` in `packages/policy/src/mail-guard.ts`. Add `//@ ensures` contracts for G1–G7 from design D2 and D3, each quantifying over the inputs directly, with stub bodies. Verify that `lsc gen` translates the file without unsupported constructs, and that I approve the contracts as matching the `mail-guard` spec.
- [x] 1.2 Implement the three functions and their proof additions until `lsc check --backend=dafny` proves G1–G7. Extend the package's `verify` script to cover `mail-guard.ts`. Verify `pnpm --filter @steward/policy verify` passes, and record any invariant that stays unproved, with its reason, in `packages/policy/README.md`.
- [x] 1.3 Extend `scripts/mutate.mjs` with mail-guard mutants, at least:
  - allow `drafts/send`
  - allow `messages/send`
  - accept `%` in the path
  - drop the steward-draft-ID check on PUT
  - add a recipient that isn't a participant
  - keep my own address in the recipients
  - allow CR/LF in the subject
  - take the thread ID from the wrong message
  - skip the edit-hash comparison
  - replace at a draft ID other than the recorded one

  Verify `pnpm --filter @steward/policy mutate` kills every mutant.
- [x] 1.4 Write scenario tests for every `mail-guard` scenario (allowed create, the send variants, the other writes, a foreign draft ID, the path tricks, reply-all, Reply-To, no recipients left, crafted subject, edited, foreign, deleted and untouched drafts), plus fast-check property tests mirroring G1–G7. Verify `pnpm --filter @steward/policy test` passes.
- [x] 1.5 Document the mail guard in `packages/policy/README.md`: its model, an invariant table with proof status, the trusted components (address parser, MIME encoder, transport wiring) and how to run it. Verify the documented commands run as written, and that CI's `verify-policy` check runs the new proofs.

## 2. Guarded Gmail transport

- [x] 2.1 Spike: check whether the `@googleapis/gmail` client can take a custom fetch or transport, so that every Gmail request passes through it and the OAuth token refresh does not. Record the result and the chosen approach (injected transport, or a thin REST client) in design.md D4. Verify with a test that captures the final method and URL of a `messages.list` call through the custom transport.
- [x] 2.2 Implement the guarded transport. It calls `gateGmailRequest` with the final method and URL, throws a `mail_guard_denied` error before any network I/O on deny or when the request carries a method-override header (`X-HTTP-Method-Override`, `X-HTTP-Method`, `X-Method-Override`), since the gate sees only the method and URL, and gets the steward draft ID set from the `reply_drafts` table. Move the existing Gmail reads onto it. Verify:
  - a test where a forced `drafts/send` request makes no network call and writes an audit record with reason `mail_guard_denied`
  - a test where an allowed `POST drafts` carrying `X-HTTP-Method-Override` is refused with no network call
  - `gmail_recent_important` tests still pass
- [x] 2.3 Add the CI guard test from D4. It fails when a Gmail client is constructed or `gmail.googleapis.com` appears outside the transport module, and when `messages.send` or `drafts.send` appears in gateway source. Verify it fails on a deliberately added `messages.send` call and passes without it.
- [x] 2.4 Add `gmail.compose` to `GOOGLE_SCOPES`, and allow it in `unexpectedScopes`, while still refusing `gmail.send`, `gmail.modify` and every other write scope. Verify that `scopes.test.ts` covers the compose-allowed and send-refused cases.

## 3. Gateway mail tools

- [x] 3.1 Add the `reply_drafts` migration: thread ID, answered message ID, draft ID, content hash, created time and resolved flag, with no content columns. Verify with a migration test and a schema check that the table has no body or address columns.
- [x] 3.2 Implement the reply candidates tool: a window search, To/Cc membership against my configured addresses, a check that the newest message isn't from me, and @-tag detection. It returns no bodies and is marked untrusted. Verify with fixture tests for the Cc, last-message-mine, not-addressed-to-me and @-tag scenarios.
- [x] 3.3 Implement the thread read tool: plain text, newest last, quote stripping, truncation, no attachments, and the maximum-age check. Verify with fixture tests for a normal read, an out-of-window thread (no body request made), and no label or read-state change.
- [x] 3.4 Implement `gmail_draft_reply` per design D5 and D6:
  - a strict schema
  - a stale-thread check
  - envelope building through the guard, address parsing and MIME encoding
  - `decideDraft`, create or update, and the record write
  - body normalisation and hashing

  Verify:
  - MIME round-trip tests (headers match the envelope, exactly one text part)
  - a test that the hash of a body read back from a recorded Gmail `drafts.get` fixture matches the hash at creation
  - tests for an extra recipient field being denied as `invalid_arguments`, and for "thread changed"
- [x] 3.5 Enforce the per-session draft cap in the draft tool (D7). Verify that a test with cap 2 refuses the third draft with reason "cap reached".
- [x] 3.6 Implement the sent reply tool. It returns only my first message after the answered message, with quotes stripped, and is marked untrusted. Verify with fixture tests for "I replied" (other people's text excluded) and "not replied yet".
- [x] 3.7 Register all four tools in `buildTools` with honest declarations: the three readers are `read` and untrusted, and the draft tool is `write_internal` and not outbound-capable. Verify that a registry test asserts these declarations and that no Gmail tool has class `send`.
- [x] 3.8 Add the `drafts_ready` push template. Verify that a push test shows its fixed text and that free-text fields are still refused.
- [x] 3.9 Update `apps/gateway/README.md` (tools table, the guarded transport, the `reply_drafts` table, scopes) and the root README's capabilities section. Verify that the tool table matches `buildTools`.

## 4. Drafting run in the app

- [x] 4.1 Add the `drafts` config section: `enabled` (default false), weekday times, window hours, max drafts per run, number of examples in the prompt, and my addresses and name for To/Cc and @-tag matching. Verify that config tests reject invalid times and a missing address list when drafting is enabled.
- [x] 4.2 Schedule drafting runs on weekdays at the configured times, with no catch-up and a lock against overlapping runs, plus a "Run now" endpoint and button. Verify scheduler tests for a weekday run, no weekend run, no catch-up after a restart, and "Run now" refused while a run is in progress.
- [x] 4.3 Implement the drafting agent run:
  - the prompt holds the explicit-request rule, the language rule, the style rules and the recent examples
  - the tools are the candidates, thread read and draft reply tools
  - structured output gives each candidate's outcome, reason and link

  Verify with a run against stubbed gateway tools that produces the "question to me", "request aimed at someone else" and "informational" outcomes.
- [x] 4.4 Store run summaries and draft bodies, with 90-day retention, and send `drafts_ready` only when a run made at least one draft. Verify tests for a summary with drafts and skips, a failed candidate search, and a quiet run that sends no push.
- [x] 4.5 Build the run summary view: draft entries with sender, subject and Gmail link, skip entries with reasons, a failure state, and a feedback box per draft. Open it from the `drafts_ready` push. Verify with a component test and by checking that tapping the push opens the latest summary.

## 5. Writing-style memory

- [x] 5.1 Add memory storage: rules with a source link, example pairs, and proposals with pending, accepted and rejected states. Examples and rejected proposals are kept for 90 days. Verify with migration tests and a retention job test (a 91-day-old example is deleted and rules are unchanged).
- [x] 5.2 Save draft feedback straight away as a rule linked to its draft. Verify that a test shows the rule exists and links back to the draft.
- [x] 5.3 Implement the learning step from D9: check unresolved records through the sent reply tool, mark identical replies accepted, store differing pairs as examples, and make a tool-less model call that returns proposals. Rejected proposal text is never proposed again. Verify with tests for an edited send creating an example and a proposal, an unchanged send creating neither, and a rejected text not coming back.
- [x] 5.4 Build the style memory screen: list, add, edit and delete rules; delete examples; accept, edit-then-accept or reject proposals. Verify with component tests, and with a test that a pending proposal is absent from the next run's prompt while an accepted one is present.
- [x] 5.5 Document drafting and memory in `apps/steward/README.md`: schedule, config, what's learned and from where, and how to turn it off. Verify that the documented config keys match the schema.

## 6. Rollout

- [x] 6.1 Re-run `auth:google` with the new scope and replace the `gateway-google` Secret in the `steward` namespace. Verify that the stored grant's scopes are the expected set and that the consent helper reports no unexpected scope.
- [x] 6.2 Give the gateway pod the `steward-owner` Secret, then enable `drafts.enabled` in the homelab ConfigMap. Verify, over one weekday, that the three runs appear in Activity, that drafts show up in Gmail in the right threads with the right recipients, and that the audit log has no allowed Gmail request outside the allowlist. After a run, verify with `check:drafts` in the gateway pod that every untouched draft reports `match`.
- [ ] 6.3 Replace the synthetic `drafts.get` fixture in `mime.test.ts` with the `--fixture` output of a test draft.

## Workflow follow-up

- Archive the change after the first week of runs looks right, and sync the specs.
