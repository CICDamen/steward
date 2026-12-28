# Proposal

## Why

Replying to mail that asks something of me takes time I'd rather spend checking and sending. steward should prepare reply drafts a few times a day, in my own style, while still being unable to send anything. Drafting needs the first Gmail scope that can write, and Google offers no scope that creates drafts without also allowing sends. So "never sends" has to be a guarantee steward proves itself, not one Google enforces.

## What Changes

- **Scheduled reply drafting:** on weekdays at 08:30, 12:30 and 16:30 Europe/Amsterdam (configurable), plus a "Run now" button, the agent looks for mail that needs a reply and writes a draft for it in Gmail.
  - Candidates: threads with a message in the last 24h, where I'm in To or Cc and the newest message isn't from me.
  - The gateway flags whether the newest message @-tags me. The model drafts only if that message explicitly asks me for a reply, decision or action.
  - At most one draft per thread state (the thread's newest message). An untouched steward draft is replaced when a new message arrives. A draft I've edited is never touched.
  - A missed run is skipped, not caught up.
- **Draft constraints:** replies to an existing thread only. The gateway sets the recipients from the thread, and the agent supplies only the body text. No attachments.
- **Proved mail guard:** a new pure, formally verified module that the gateway's Gmail client must pass on every request. It allows only the fixed read endpoints and draft create/update, and never any send endpoint. It builds the reply envelope from the thread and decides whether an existing draft may be replaced. These are proved with LemmaScript and Dafny, with a mutation check, like `decide()`.
- **Run summary in the app:** each run lists the drafts it made (with links into Gmail) and the threads it skipped, with a reason, plus a feedback box per draft.
- **Writing-style memory:** readable rules and example pairs that the drafting run reads, editable in the app.
  - My feedback is stored straight away.
  - After I send a reply, steward compares its draft with what I sent and may propose a rule; I accept or reject it.
  - Tainted runs never write to memory.
- **Push:** a new content-free `drafts_ready` template, sent only when a run made at least one draft.
- **New Gmail read tool** for full thread text, needed to write a reply. It is untrusted and isn't cached.
- **BREAKING (scopes):** the Google grant adds `gmail.compose`, which ends "read-only scopes only" and needs a re-consent.

Out of scope: sending of any kind, including rule-based auto-send; an approval channel; seeding memory from the Sent folder; Chat replies.

## Capabilities

### New Capabilities

- `reply-drafts`: the scheduled drafting run, how it picks threads, one draft per thread state, the draft constraints, and the run summary with feedback.
- `mail-guard`: the proved pure functions the gateway's Gmail client depends on: the request gate (no send endpoint ever), the reply envelope (recipients and thread taken from the thread) and the draft replacement decision.
- `writing-style-memory`: the stored style rules and examples, how they're learned (direct feedback, and rules proposed from what I changed before sending, which I accept or reject), and the bar on writes from tainted runs.

### Modified Capabilities

- `workspace-reads`: the scope requirement allows `gmail.compose` for drafts only. Adds the thread read tool and the candidate-thread search.
- `proactive-notifications`: adds the `drafts_ready` template.

## Impact

- **Code:**
  - `packages/policy` gains the `mail-guard` module and its proofs (or a sibling package; see design)
  - `apps/gateway` gets the thread read, candidate search and draft tools, a guarded Gmail transport, draft bookkeeping, scopes and push templates
  - `apps/steward` gets the drafting schedule, run summaries, the feedback UI, the memory store and its UI, and the proposals queue
- **Policy:** `decide()` and its contracts stay unchanged. The draft tool is `write_internal` and not `outboundCapable`; design explains why that's safe.
- **Config:** a `drafts` section (schedule, window, max drafts per run, enabled).
- **Manual steps:** re-run the Google consent helper with the new scope and update the k8s Secret.
- **Risks I accept:**
  - A draft written from a malicious email may say something I wouldn't. I read every draft before sending.
  - `gmail.compose` in the gateway's token could send if the gateway's code were bypassed. The proved gate plus a test that no other Gmail call path exists is the mitigation.
