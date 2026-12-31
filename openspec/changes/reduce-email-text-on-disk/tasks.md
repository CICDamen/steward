# Tasks

## 1. One-off runs keep no transcript

- [x] 1.1 Pass `ephemeral: true` to `queryOptions` in `drafts.ts`, `chat-drafts.ts` and `learn.ts` (design D1)
- [x] 1.2 In `drafts.test.ts`, `chat-drafts.test.ts` and the `learnFromSent` tests in `style.test.ts`, assert the options the stand-in `query()` received have `persistSession: false`

## 2. Transcript retention

- [x] 2.1 Add `retention.transcriptDays` (integer, at least 1, default 14) to `packages/config/src/schema.ts`, with a config test for the default (D2)
- [x] 2.2 Change `runRetention` to take the chat and transcript periods: messages, emptied threads and conflict notifications use `chatDays`; the session reset and `.jsonl` deletion use `min(transcriptDays, chatDays)`
- [x] 2.3 Reset a session when its thread's `updated_at` is older than the transcript cutoff or its `created_at` is older than the chat cutoff (D3)
- [x] 2.4 Pass `config.retention.transcriptDays` from `index.ts`
- [x] 2.5 In `retention.test.ts`: a thread quiet for 15 days loses its session and file but keeps its messages; a thread created 30 days ago and used yesterday keeps both; `transcriptDays` above `chatDays` acts as `chatDays`; an orphan `.jsonl` older than the transcript cutoff is deleted

## 3. Follow-up after a reset

- [x] 3.1 In `chat.ts`, when the thread has no SDK session and has messages before the one just stored, build the prompt from the earlier messages and the new one (D4): `user` and `assistant` as written, `brief` JSON under a "Morning brief" label, `error` left out, newest messages kept within 40,000 characters with a note when older ones were dropped
- [x] 3.2 In `chat.test.ts`: a reset thread's next turn gets its earlier messages and the new one in order, without error messages; a thread with a session gets only the new message; a long thread is cut from the oldest end with the note; the new session is stored, so the following turn sends only its own message

## 4. Wrap up

- [x] 4.1 Update `apps/steward/README.md`: add `retention.transcriptDays` to the configuration table, narrow `retention.chatDays` to messages and briefs, and say which runs keep transcripts and for how long
- [x] 4.2 Run lint, typecheck and the full test suite
- [ ] 4.3 On the running app, check that a drafting run leaves no new `.jsonl` file in the agent's config directory, and that a chat whose session was cleared answers a follow-up about its earlier messages
