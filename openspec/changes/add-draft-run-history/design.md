# Design

## Context

See proposal.md, Why. What is already in place:

- `draft_runs` and `draft_items` keep every run until the retention period (`pruneDraftRuns`) removes it, far longer than the 20 runs the list shows.
- `GET /api/drafts/runs` returns the 20 most recent finished runs, but it counts mail and Chat drafts together and leaves out the trigger and the Chat state. Nothing in the web app calls it.
- `GET /api/drafts/runs/:id` returns one run. The web app routes `/drafts/<run id>` to `DraftsPage` with that `runId`.
- A replaced Gmail draft is updated in place, and its link is built from the new message ID. An earlier run's link to that draft therefore opens nothing.
- `draft_items.sent_state` is `accepted` or `edited` once the learning job sees my reply, `superseded` when a later run replaces the draft, and `expired` when the thread is too old to keep checking. The web app never receives it.

## Goals / Non-Goals

**Goals:**
- Reach any of the 20 most recent runs from the drafts page in one tap.
- Never offer a Gmail link that steward knows is dead.

**Non-Goals:**
- Checking with Gmail, when the page opens, whether a draft still exists. That would cost a gateway call per entry just to render the page.
- Labelling Chat replies by state. steward doesn't track whether I pasted them.

## Decisions

### D1: A folded list under the summary, not a separate page
The list goes at the bottom of `DraftsPage` as a `<details>` section ("Earlier runs"), in the same style as the folded Skipped section. The latest run stays the first thing on the page, and the list is one tap away without a new route or tab.
- Alternative: a third "History" tab next to Drafts and Writing style. Rejected: it adds navigation for a list of at most 20 rows.
- Alternative: a run picker in the summary header. Rejected: a select can't show counts and failure state for each run.

The row for the run on screen is marked current and isn't a link. The list leaves out the latest run only when that run is on screen, so an earlier run's page still lists the latest one.

### D2: Rows link to `/drafts/<run id>`
Each row is a link that goes through the app's `link` handler, so the existing route and `DraftsPage` `runId` loading do the work. Back and forward in the browser and the Mac app move between runs, and a run's address can be bookmarked.

### D3: Counts by channel from the existing query
`recentDraftRuns` gains `trigger`, `chat`, `mail` and `chats` (written items per channel), with `skipped` as before. The `drafts` field is replaced by `mail` and `chats`. Its only consumer is this change, since no client reads it yet. It stays one SQL statement with correlated counts, which is fine for 20 rows.

### D4: `sentState` on items, shown only on mail entries
`itemRow` returns `sentState` (`accepted | edited | superseded | expired | null`). `DraftEntry` handles it like this:
- `accepted`: "Sent", with a link to the thread (`mailThreadUrl`).
- `edited`: "Sent with your edits", with a link to the thread.
- `superseded`: "Replaced by a newer draft", with a link to the thread.
- `expired` or `null`: "Open draft in Gmail" as now. `expired` means steward stopped checking, not that the draft is gone.

The feedback box stays on every entry. Feedback on a sent draft is still useful for writing style.

### D5: Unknown run
A 404 from `GET /api/drafts/runs/:id` shows "This run could not be found." with a link to `/drafts/latest`, instead of the generic load error. Other errors keep "The drafts could not be loaded."

### D6: Loading
`DraftsPage` fetches `/api/drafts/runs` alongside `/api/drafts/latest`, and fetches it again when a polled run finishes, so the run that just ended moves into the list. A failed runs fetch hides the list and leaves the summary as it is.

## Risks / Trade-offs

- [A draft I deleted in Gmail still shows "Open draft in Gmail"] → steward only learns about sent or replaced drafts. This is the same as the latest run today.
- [Only 20 runs, about a week and a half at three runs a weekday] → enough to find yesterday's or last week's drafts. Paging can come later without changing the list's shape.

## Migration Plan

No schema change and additive API fields. Deploy as usual. Rolling back removes the list.
