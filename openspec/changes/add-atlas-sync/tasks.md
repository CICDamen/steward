# Tasks

## 1. Atlas connection

- [x] 1.1 Test the sign-in first (design D5): from my laptop and from the gateway pod, connect with the MCP SDK client under an honest name, refresh after the access token expires, and connect again after a restart. Record the result in `docs/`. If any step fails, stop this change and ask the Atlas team for a supported way in. Passed on both: see `docs/spike-atlas-signin.md`; its idle-lifetime row is filled in later.
- [x] 1.2 Add the `auth:atlas` helper and the credential table, with refreshed credentials winning until the Secret changes. Like the sign-in check, the helper requests `offline_access` and passes the scope to the SDK itself, saves each rotated refresh token, and ignores sign-in callbacks carrying another sign-in's `state`. Verify with tests for a refresh, a restart and a new Secret, and that no credential reaches logs, results or the audit log.
- [x] 1.3 Add the Atlas client with its fixed list of operations and strict result schemas, and the five Atlas tools of design D2, registered only when `atlas.enabled` is on, plus the `atlas` config (enabled, url, which is required when enabled). Verify with invented fixtures, an operation outside the list, an expired sign-in and a refused edit.
- [ ] 1.4 Remove the sign-in check once 1.2 is in: `atlas-signin-check.ts`, `atlas-spike.ts` and its test, the `check:atlas` script, the `atlas-*state.json` line in `.gitignore`, `/data/atlas-spike-state.json` in the pod, and the test clients under Atlas Settings, Connected apps. Keep `docs/spike-atlas-signin.md` as the record.

## 2. Approvals in the gateway

- [x] 2.1 Add `POST /approvals` for app-only tools (design D3), audited as `approval_created` without arguments. Verify with tests for a matching call, changed arguments, reuse, expiry, an unknown tool, an agent tool and the agent's token.
- [x] 2.2 Give the app's gateway client `callAppTool` and `approve`, and pass the app token only to it. Verify with a test that the agent's options and environment never contain the token, and one that fails if the scheduler, planner, sync or capture modules import `approve`.
- [x] 2.3 Show `approval_created` in the Activity console with a plain sentence, and update both gateway docs: `apps/gateway/README.md`, and the approvals part of `packages/policy/README.md`. Verify that the reason glossary test passes.

## 3. Atlas sync

- [x] 3.1 Add the `atlas_links` table and the field comparison of design D4 as a pure function. Verify with a test per row of its table, custom columns, and a priority the board doesn't have.
- [x] 3.2 Implement the import: first sync, linked projects, tasks that leave my list, and recording as an `atlas_sync` job. Verify with tests for each import scenario in `atlas-sync`, that running it twice changes nothing, and that it never calls `atlas_board_task_write`.
- [x] 3.3 Send my edits: Personal Tasks directly, board tasks with an approval, plus sharing with `external_id`, "Not synced" and Retry. Verify with tests for changed fields only, a failed board write that isn't repeated, a repeated share that makes one task, and sharing from an unlinked project being refused.
- [x] 3.4 Build the Atlas parts of the page: link a project, the share switch with its warning, sync state, last sync time, replaced value, no delete for linked tasks, and the sign-in and permission messages. Verify with component tests for each state.
- [x] 3.5 Document Atlas sync in the READMEs: what is read, what is written, who sees it and how to turn it off. Verify against the tool list in `tools/index.ts`.

## 4. Rollout

- [x] 4.1 Add the Atlas Secret and the `atlas` config to `homelab-k3s` with the flag off, sign in to Atlas and enable sync. Verify with one Personal Task and one board task that edits go both ways, that sharing creates one task, and that the audit log has one approval per board change.
  - Verified on 30 Dec 2026 (homelab-k3s #74 to #77). A Personal Task's due date and priority, and a shared board task's due date and status, each went both ways. Sharing made one board task, with steward's ID as its external ID and assigned to me. The gateway audit has three approvals for three board writes, and later syncs keep the shared task as mine.
  - The checks found three gaps, fixed before sign-off: Atlas's write answer shape (#48), priority on Personal Task updates (#50), and assignees named by name rather than people ID (#51).

## Workflow follow-up

- Archive `add-task-management` before this change: its deltas introduce the requirements modified here.
- Archive this change after the first week looks right, and sync the specs.
