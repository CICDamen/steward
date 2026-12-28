# Design

## Context

See proposal.md for motivation. Constraints this design works within:

- **No narrower scope exists.** Google has no scope that creates drafts but can't send. `gmail.compose` allows `drafts.create`, `drafts.update`, `drafts.send` and `messages.send`. The guarantee that steward never sends must therefore come from the gateway's own code.
- **`decide()` is the proved policy, and it works at tool level.** It sees tool names and action classes, never the HTTP requests a tool's handler makes. A handler that calls `messages.send` while its tool is declared `write_internal` passes the policy. `decide()` can't close that gap, so a second proved layer closes it at the HTTP boundary.
- **Every drafting run is tainted.** The candidates and thread tools return untrusted content, so a run is tainted before it writes anything. Under the current policy, a tainted session can't call an outbound-capable tool without an approval, and no approval channel exists.
- **The gateway may not persist Workspace content** (`workspace-reads`). It may store hashes and IDs.
- **Gmail access today** goes through `@googleapis/gmail` (`apps/gateway/src/tools/google/adapters.ts`), with read-only scopes checked by `apps/gateway/src/cli/scopes.ts`.

## Goals / Non-Goals

**Goals:**
- Make "never sends" a proved property of the code that talks to Gmail, so a bug or a mislabelled tool can't break it.
- Leave `decide()` and its proofs unchanged.
- Treat any future move toward sending as a deliberate change to a proved invariant, never a side effect.

**Non-Goals:**
- Proving the MIME encoder, the address parser, the googleapis library or Gmail itself. These stay trusted, backed by tests (see Risks).
- Defending against a compromised gateway process. The guard protects against bugs and model behaviour, not against an attacker who can run code in the gateway.

## Decisions

### D1. The draft tool is `write_internal` and not outbound-capable

A draft stays in my mailbox until I press Send, so nothing leaves steward when it's written. That makes `write_internal` without `outboundCapable` the honest declaration, and the tool can run in a tainted session without an approval.

The risk taint exists to stop is still real here: a malicious email steering what gets written. It's handled where it can actually be enforced:
- the agent can't choose recipients, the thread, the subject or attachments (D5)
- a draft I've edited is never overwritten (D6)
- I read every draft before sending

**Alternative considered:** marking the tool outbound-capable and adding an approval channel. That's rejected because every run is tainted, so every draft would need an approval before it exists. That approval would be a second review of the same text I review in Gmail anyway.

### D2. A second proved module: `mail-guard`, next to `decide()`

The guard lives in `packages/policy/src/mail-guard.ts`. It follows the same rules as `policy.ts`:
- no imports, classes, closures, `Date` or `Math`
- index recursion with `//@ decreases`
- `//@ ensures` contracts that quantify over the inputs directly

It has its own generated `.dfy.gen` and `.dfy`. `verify` and `mutate` cover both files, and the CI `verify-policy` check covers both too.

**Alternative considered:** a new `packages/mail-guard`. That's rejected because it would duplicate the LemmaScript setup, the Dafny CI job and the mutation tooling for no gain. The two modules are independent: neither imports the other.

It exports three functions:

| Function | Input | Output | Invariants |
| :- | :- | :- | :- |
| `gateGmailRequest` | method, raw URL string, steward draft ID set | `allow` or `deny` with reason | G1 allowlist, G2 no send/import/insert/delete/trash/modify/settings, G3 updates only for steward drafts |
| `buildReplyEnvelope` | newest message's parsed headers (ID, thread ID, subject, From, Reply-To, To, Cc, References), my addresses | envelope, or a refusal reason | G4 recipients ⊆ participants minus me, G5 thread and reply headers from the newest message, G6 no CR/LF in any header value |
| `decideDraft` | stored record (or none), current draft state (missing, or a content hash), thread's newest message ID | `create`, `replace(draftId)` or `skip(reason)` | G7 replace only for an unchanged steward draft, at its recorded ID |

### D3. The gate checks the raw URL, not a parsed request

If the gate took a parsed `{resource, action}`, a bug in the parser would sit outside the proof. So `gateGmailRequest` takes the exact method and URL the HTTP layer is about to send, and matches them itself:
- the scheme and host must be exactly `https://gmail.googleapis.com`, and the path must begin with `/gmail/v1/users/me/`
- the rest of the path must match one allowlisted shape, with ID segments limited to `[A-Za-z0-9_-]+`
- any `%`, `..`, empty segment or trailing segment is denied
- a query string is allowed only on GET

The allowlist:

| Method | Path after `/gmail/v1/users/me/` |
| :- | :- |
| GET | `messages`, `messages/{id}`, `threads/{id}`, `drafts`, `drafts/{id}` |
| POST | `drafts` |
| PUT | `drafts/{id}`, where `{id}` is in the steward draft ID set |

Anything under `/upload/`, every `send` path, `batchModify`, `import`, `insert`, `trash`, `settings/*` and `labels` is denied because it's absent from the allowlist. G2 still states the denials explicitly, so a mutant that adds one of them to the allowlist breaks a contract.

### D4. One guarded transport for all Gmail traffic

All Gmail calls, reads included, go through a single guarded fetch:
- it calls `gateGmailRequest` with the final method and URL
- on `deny`, or when the request carries a method-override header (`X-HTTP-Method-Override`, `X-HTTP-Method`, `X-Method-Override`), it throws before any network I/O. The gate sees only the method and URL, so a header that changes how Google interprets the method must never be sent, and the tool layer audits that throw as `mail_guard_denied`
- on `allow` it delegates to the real fetch

The Gmail client is constructed in exactly one place with this transport. The OAuth token refresh to `oauth2.googleapis.com` goes through the auth client's own transport and isn't Gmail traffic, so it isn't gated.

Task 2.1 confirmed this works. `@googleapis/gmail` takes a custom `fetchImplementation` on the Gmail client, and the guarded fetch sees the final method and the full URL, query string included. The OAuth token refresh goes through the auth client's own transport, not the guarded one. So no hand-written REST client is needed. The client is built with `retryConfig: { noResponseRetries: 0 }`: a refused request has no response, and without this the HTTP client would retry it, recording one denial per attempt. Retries of 429 and 5xx responses still happen.

A guard denial is audited as `egress_refused` with reason `mail_guard_denied` and detail `gmail <method> <gate reason>`, never the URL. That way the Activity console shows it as a refusal without changes.

A CI test enforces that the guard is the only path:
- it fails if `gmail_v1.Gmail`, `new Gmail(` or a raw `gmail.googleapis.com` URL appears outside the guarded-transport module
- it fails if any gateway source mentions `messages.send` or `drafts.send`

### D5. The envelope is built by the gateway; the agent supplies only body text

`gmail_draft_reply` takes `{threadId, answersMessageId, body}`, and its zod schema is strict, so any extra field is denied as `invalid_arguments` by `decide()`. The handler then:
1. Fetches the thread's metadata through the guarded transport. If the newest message ID ≠ `answersMessageId`, it skips with "thread changed".
2. Parses the address headers (trusted parser, tested), and calls `buildReplyEnvelope`.
3. Calls `decideDraft` (D6).
4. Encodes MIME: headers from the envelope, and a single `text/plain; charset=UTF-8` part with the body base64-encoded so body text can't produce MIME structure.
5. Creates or updates the draft through the guarded transport, then stores the record.

The recipients are reply-all to the newest message, minus my addresses. My addresses are the account's primary address plus aliases from config, because reading send-as aliases would need a settings scope.

### D6. Draft records and edit detection

A new gateway table, `reply_drafts`, holds:
- thread ID
- answered message ID
- draft ID
- the SHA-256 of the normalised body steward wrote
- created time
- a resolved flag

It holds no content, which is consistent with the no-caching rule. `decideDraft` compares the stored hash with the hash of the draft's current body, read through `drafts.get`. A 404 means the draft was deleted.

Normalisation means decoding the MIME body, converting CRLF to LF and trimming trailing whitespace, so Gmail's re-encoding doesn't count as my edit. If Gmail's round-trip turns out to alter the body more than that, every draft would look edited and never be replaced. That fails safe, and the tests in task 3.4 catch it.

The steward draft ID set for G3 is the set of draft IDs in `reply_drafts`.

### D7. A per-run draft cap, enforced in the gateway

The agent is told the cap, but the gateway enforces it. The draft tool counts `created` and `replaced` outcomes per session and refuses once the configured cap is reached, with reason "cap reached". So a looping or injected agent can't flood my Drafts folder.

### D8. Shape of the drafting run

The drafting run reuses the scheduler (croner, with an IANA zone and no catch-up) and a lock that prevents overlapping runs. It's an agent run with:
- the candidates, thread read and draft reply tools
- the style rules and examples injected into the prompt by the steward app. That makes memory read-only by construction, because no memory tool exists.
- structured output, as the morning brief uses: one entry per candidate, with its outcome, reason and draft link

The steward app stores that output as the run summary, plus each draft's body for learning (D9). This is steward-authored text in steward's own DB, under the 90-day retention.

### D9. Learning from sent replies

Learning runs at the start of each drafting run, before candidates are fetched, as a separate session:
1. For each unresolved draft record, the scheduler calls the sent reply tool through the gateway, with no model involved.
2. If I replied, the app compares my text with the stored draft body. If they're identical, the draft is accepted as-is. If they differ, the pair is stored as an example.
3. A model call with no tools gets only that pair and the current rules. It returns proposed rules as structured output, and the app stores them as pending.

No step of this writes an active rule. The inputs are text I wrote and text steward wrote, so an instruction in someone else's mail could reach it only by first being echoed into a draft. Even then it ends as a proposal I have to accept.

### D10. Scope change and consent

`GOOGLE_SCOPES` adds `gmail.compose`, and `unexpectedScopes` allows it. Any other Gmail write scope, such as `gmail.send` or `gmail.modify`, still makes the consent helper refuse the grant. This needs a re-consent and a Secret update (Migration).

## Risks / Trade-offs

- **[Risk] A trusted component outside the proof is wrong.** That covers the MIME encoder, the address parser, the URL that gaxios builds, and the wiring of the guarded transport. → Mitigations:
  - the gate sees the final URL, so a library bug can't route around it
  - the envelope encoder gets round-trip tests: encode, parse, and check the headers and single part
  - the CI test from D4 checks that the guard is the only path
- **[Risk] The token holds `gmail.compose`.** Code that bypasses the gateway's transport could send. → Mitigations:
  - the credential exists only in the gateway pod
  - the D4 CI test
  - the network policy, which already limits who can reach the gateway
- **[Risk] Prompt injection shapes a draft's text.** For example, an email gets the agent to paste content from another thread. → Mitigations:
  - recipients are fixed to that thread's participants
  - drafts are never sent automatically
  - I review every draft
  - the run summary shows what was drafted
- **[Risk] The model misjudges "explicitly asks me".** → Mitigations: skipped threads are listed with reasons, and the filter can be tuned from what I see.
- **[Trade-off] Reply-all** can include more people than a plain reply. I chose it because it matches what most threads need. A style rule can't change recipients, so if I want a narrower reply, I edit the draft myself.
- **[Trade-off] Hash-based edit detection** fails safe: when in doubt, it treats the draft as edited and leaves it alone.

## Migration Plan

1. Merge the guard with its proofs and the guarded transport, with the draft tool registered but drafting disabled in config (`drafts.enabled: false`).
2. Re-run `auth:google` with the new scope and replace the `gateway-google` Secret.
3. Give the gateway pod the `steward-owner` Secret (my addresses), enable drafting in the homelab ConfigMap, then watch the first runs in Activity and check edit detection against real drafts with `check:drafts`.

Rollback: set `drafts.enabled: false`. Revoking the compose scope means re-consenting with the old scope list. Existing drafts stay in Gmail as ordinary drafts.

## Open Questions

- **Where the 14-day maximum thread age and the body truncation length are set.** Config defaults, tunable after the first week.
- **Whether `drafts_ready` should be quiet during focus blocks in the calendar.** This can follow later without changing these specs.
