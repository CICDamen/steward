# Design

## Context

See proposal.md, Why. What is in place now:

- Every `query()` goes through `queryOptions` in `agent/options.ts`. The SDK writes a `.jsonl` transcript per session under the agent's config directory unless `persistSession` is false, which `queryOptions` sets for `ephemeral` turns. Only `capture.ts` uses `ephemeral` today.
- `chat.ts` resumes a thread's SDK session (`threads.sdk_session_id`) on each turn. `brief.ts` stores its session on the brief thread, so a question asked in that thread resumes it too. `drafts.ts`, `chat-drafts.ts` and `learn.ts` start a new session every run and never resume it.
- `runRetention(db, dir, days)` deletes messages older than `days`. It clears `sdk_session_id` on threads *created* before the cutoff and deletes those sessions' files, plus any `.jsonl` file whose mtime is older than the cutoff.
- When `sdk_session_id` is null, `chat.ts` starts a fresh session with only the new message. The agent sees nothing of the thread's history.
- The user's message is stored (`store.addMessage(..., "user", ...)`) before the turn starts.
- The gateway session ID is the thread ID, not the SDK session. A tainted thread stays tainted after its SDK session is reset.

## Goals / Non-Goals

**Goals:**
- No transcript on disk from runs that are never resumed.
- Email text in chat and brief transcripts lives at most `transcriptDays` after the thread was last used.

**Non-Goals:**
- Filtering tool results out of transcripts the SDK writes. The SDK has no hook for that, and editing its files would be fragile.
- Moving chat history out of SDK sessions altogether (always replaying from the database). That would lose tool results within a fresh conversation as well, and costs more tokens on every turn.

## Decisions

### D1: `ephemeral: true` for drafting, Chat drafting and learning
These three runs pass `ephemeral: true`, as capture already does. They already return everything steward keeps through structured output and the tool-result hooks, so a transcript adds nothing.
- Alternative: let retention delete their files after a day. Rejected: the email text would still sit on disk for that day for no use.

### D2: `retention.transcriptDays`, separate from `chatDays`
The config gains `retention.transcriptDays`, default 14. `runRetention` takes both periods. Messages, briefs and conflict notifications keep the `chatDays` cutoff. Session resets and transcript files use `min(transcriptDays, chatDays)`.
- Alternative: lower `chatDays` to 14. Rejected: it would delete the visible history too.
- Alternative: refuse a config where `transcriptDays` > `chatDays`. Rejected: a user lowering `chatDays` to 7 would have to change a second setting they never set. Clamping keeps either one alone valid.

### D3: Session age from last activity
A session is reset when its thread's `updated_at` is older than the transcript cutoff, or its `created_at` is older than the chat cutoff. `updated_at` moves on every message and on `setSdkSession`, so it is the last turn's time: a thread in use keeps its session. The `created_at` condition stays from today, because a transcript holds the thread's whole history: without it, a thread used every day would keep tool results older than `chatDays` for as long as it stays in use. Such a thread loses its session once at `chatDays` and goes on through D4. The mtime check on `.jsonl` files stays, since the SDK rewrites the file on every turn. It also sweeps transcripts left over from before D1 and from sessions with no thread.

### D4: Replay a reset thread's earlier messages
When `chat.ts` starts a turn in a thread with no SDK session and with earlier messages, it prefixes the prompt with those messages. "Earlier messages" means every message except the one just stored for this turn. They go in as a block marked as the earlier conversation, and the new message follows.
- Roles: `user` and `assistant` messages go in as written. A `brief` message, whose content is JSON, goes in as that JSON under a "Morning brief" label. `error` messages are left out.
- Size: the most recent messages that fit in 40,000 characters, with a note that older ones were left out. This keeps a long thread from making the first turn after a reset expensive.
- Once the turn succeeds, its new SDK session is stored as usual, so the replay happens once per reset.
- Alternative: summarise the thread with a separate model call. Rejected: an extra call, and the summary could drop what I go on to ask about.
- Alternative: replay as SDK message history (fake earlier turns). Rejected: the SDK's input is a prompt string or a stream of user messages, and invented assistant turns would be presented as the model's own output.

Assistant messages can hold text taken from mail. That text is already shown to me and already sits in the database. Replaying it gives the agent no more than the expired transcript did, and the gateway's taint on the thread's session still applies.

## Risks / Trade-offs

- [The agent no longer has a tool result it relied on, such as an email it summarised] → It can call the tool again. Turns with no tool calls get a slightly worse answer only where the earlier assistant text left something out.
- [A turn after a reset costs more tokens] → Capped at 40,000 characters, once per reset.
- [Transcripts I want to keep longer] → Set `retention.transcriptDays` up to `chatDays`.

## Migration Plan

No schema change. Deploying with the default deletes, on the first 03:15 retention run, every transcript whose thread has been quiet for 14 days, and any transcript file from drafting or learning runs older than 14 days. Rolling back restores the 90-day behaviour for new transcripts. Transcripts already deleted stay gone, and their threads go on through D4 only while the code is in place. After a rollback they start fresh, as today.
