# Proposal

## Why

The Reply drafts page shows only the latest run, so the Gmail drafts and Google Chat replies from the 08:30 run are out of reach once the 12:30 run finishes. The server already stores every run and can return any of them. The page just has no way to get to them.

## What Changes

- The Reply drafts page lists earlier runs below the summary. Each row shows who started the run, its time, how many Gmail drafts and Chat replies it wrote, how many threads it skipped, and whether it failed. A row opens that run's summary.
- An earlier run's summary has a way back to the latest run.
- A Gmail draft from an earlier run can be gone: I sent it, or a newer draft replaced it. Its entry says so and opens the conversation in Gmail rather than a draft that no longer exists.
- The run list from the server counts Gmail drafts and Chat replies separately, and gives the trigger and the Chat state.

Out of scope:
- Paging past the 20 most recent runs, or searching runs.
- A retention period for draft runs. They are kept as they are now.
- Restoring a replaced draft in Gmail.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `reply-drafts`: earlier run summaries are browsable from the drafts page, and Gmail draft entries show when a draft was sent or replaced.

## Impact

- **Code:**
  - `apps/steward/src/server/drafts.ts`: `recentDraftRuns` counts by channel and returns the trigger and Chat state. Draft items carry their sent state.
  - `apps/steward/web/src/components/DraftsView.tsx`: the earlier runs list, the way back to the latest run, and the sent-state labels.
  - `apps/steward/web/src/api.ts` and `types.ts`: the runs call and the new fields.
- **APIs:** `GET /api/drafts/runs` gains fields, and items in `GET /api/drafts/runs/:id` gain `sentState`. Both are additive.
- **Data:** no schema change. `draft_items.sent_state` already exists.
- **Dependencies:** none.
