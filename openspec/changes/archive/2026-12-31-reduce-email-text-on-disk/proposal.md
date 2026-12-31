# Proposal

## Why

The only way the text of my incoming email reaches the device is through the agent's session transcripts, which record every tool result. These are kept for 90 days, the same period as the chat history I can see. Some of them are never read again: each reply-drafting, Chat-drafting and style-learning run starts a fresh session and is never resumed. The rest are only needed while I still ask follow-up questions in a chat or brief, which is usually within days.

## What Changes

- Reply drafting, Google Chat reply drafting and style learning no longer save a session transcript. These runs are never resumed, so nothing they do changes. The draft text, the example pairs and the style rules they write to the database stay as they are.
- Session transcripts of chats and briefs are deleted after their own retention period, `retention.transcriptDays`, defaulting to 14 days. Visible messages and briefs keep `retention.chatDays` (90 days).
- A thread's age for that cutoff counts from its last activity, not from when it was created, so a thread I still use keeps its session.
- When a thread whose transcript was deleted gets a new message, the agent receives the thread's earlier messages as context. The conversation carries on, and only the raw tool results, such as a full email the agent opened, are gone. The agent can look them up again.

Out of scope:
- Removing my own sent text from the style example pairs. Learning needs it, and it is my writing rather than mail I received. It keeps `drafts.retentionDays`.
- Changing the gateway audit log, which already holds no content.
- Shortening how long visible chat history is kept.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `assistant-chat`: transcripts have their own, shorter retention, counted from a thread's last activity, and a follow-up in a thread whose transcript expired still continues the conversation.
- `agent-runtime`: one-off agent runs (reply drafting, Chat drafting, style learning) keep no session transcript.

## Impact

- **Code:**
  - `apps/steward/src/server/drafts.ts`, `chat-drafts.ts`, `learn.ts`: pass `ephemeral: true` to `queryOptions`, as `capture.ts` already does.
  - `apps/steward/src/server/retention.ts`: separate cutoffs for messages and transcripts, and the session reset uses `updated_at`.
  - `apps/steward/src/server/chat.ts`: give a reset thread's earlier messages to the agent on its next turn.
  - `apps/steward/src/server/index.ts`: pass the new setting to retention.
  - `packages/config/src/schema.ts`: `retention.transcriptDays` (default 14; a value above `chatDays` acts as `chatDays`).
  - `apps/steward/README.md`: the configuration table and the note on what is stored.
- **APIs:** none.
- **Data:** no schema change. Existing transcripts older than 14 days are removed on the first retention run after deploy.
- **Dependencies:** none.
