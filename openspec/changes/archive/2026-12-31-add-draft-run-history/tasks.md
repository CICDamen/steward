# Tasks

## 1. Server

- [x] 1.1 In `apps/steward/src/server/drafts.ts`, make `recentDraftRuns` return `trigger`, `chat`, `mail` and `chats` (written items per channel) with `skipped`, replacing `drafts` (design D3)
- [x] 1.2 Return `sentState` from `itemRow`, and add it to the `DraftItem` type (D4)
- [x] 1.3 In `drafts.test.ts`, test the per-channel counts, that a running run is left out, newest-first order, and `sentState` after a replace (`superseded`) and after the learning job marks one `accepted`

## 2. Web client

- [x] 2.1 Add `DraftRunRow` and `sentState` to `apps/steward/web/src/types.ts`, and `api.draftRuns()` for `GET /api/drafts/runs` to `api.ts`
- [x] 2.2 Have `api.draftRun` tell a 404 apart, e.g. by throwing an error whose message is `not_found`, so `DraftsPage` can show "This run could not be found." with a link to `/drafts/latest` (D5)

## 3. Drafts page

- [x] 3.1 Add an `EarlierRuns` component in `DraftsView.tsx`: a folded `<details>` section listing rows with trigger, time (`runTime`), Gmail and Chat counts, skipped count and a failed marker. Each row links to `/drafts/<id>` through `link`. The run on screen is marked current, and the section is hidden when no row is left (D1, D2)
- [x] 3.2 Load the runs in `DraftsPage` alongside the latest run, reload them when a polled run finishes, and hide the list if that fetch fails (D6)
- [x] 3.3 When an earlier run is on screen, show "Back to latest run" linking to `/drafts/latest` near the summary header
- [x] 3.4 In `DraftEntry`, show the sent-state label and link mail entries with `accepted`, `edited` or `superseded` to `mailThreadUrl(threadId)` instead of the draft link (D4)
- [x] 3.5 Style the rows in `styles.css` to match the Skipped list, and check them at phone width and on the Mac desktop layout
- [x] 3.6 In `drafts.test.tsx`, test: the list renders rows with counts and a failed marker, the current run isn't a link, the section is hidden with one run, the back link on an earlier run, the not-found message, and each sent-state label with its link

## 4. Wrap up

- [x] 4.1 Update the Reply drafts section of `apps/steward/README.md` to mention earlier runs
- [x] 4.2 Run lint, typecheck and the steward tests, and check the page in the running app against a database with several runs
