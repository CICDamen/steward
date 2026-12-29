# Atlas sign-in for a service (add-atlas-sync task 1.1)

**Status: not run yet.** Fill in the result tables below. If any row fails, stop `add-atlas-sync`
and ask the Atlas team for a supported way in (design D5).

The question: can steward's gateway stay signed in to Atlas without me, using the MCP SDK's OAuth
client under an honest name, through access token expiry and pod restarts?

## The check script

`apps/gateway/src/cli/atlas-signin-check.ts` (logic in `atlas-spike.ts`, tested against a fake
Atlas in `atlas-spike.test.ts`). It is not wired into the gateway. It:

- registers as **`steward (self-hosted personal assistant, single user)`**, with `software_id: steward`.
  It does not pose as another client.
- only lists Atlas's tools and, with `--read`, calls `list_my_tasks` with no arguments. It prints
  only the size of the answer, never task content. It makes no writes.
- never prints a credential. Tokens and the client ID appear as 8-character SHA-256 fingerprints,
  so you can still see a refresh token change.
- keeps its state in one JSON file with mode 0600: the client registration, tokens, discovery and
  the time the tokens were saved. Each `sign-in` starts a new file and a new grant.

| Command | Does |
| :- | :- |
| `sign-in` | Laptop only. Browser sign-in with a loopback redirect on `127.0.0.1:33418` (`ATLAS_REDIRECT_PORT`), dynamic client registration, then saves tokens |
| `check [--read]` | Connects from the saved file, with no browser. If the access token is rejected, the SDK refreshes and the rotated tokens are saved. Reports `expired` (by this machine's clock) and `tokenSaves` (0 = no refresh was needed) |
| `refresh` | Refreshes now and reports whether the refresh token was replaced |
| `status` | What's in the state file, without secrets |
| `import` | Reads a state file on stdin. For the pod, which has no shell or tar |

Environment: `ATLAS_URL` (required for `sign-in`; never commit it), `ATLAS_STATE` or `--state`
(default `./atlas-spike-state.json`, or `/data/atlas-spike-state.json` in the gateway pod),
`ATLAS_CLIENT_ID` (a pre-registered client, if Atlas doesn't allow dynamic registration) and
`ATLAS_SCOPE`. Exit codes: 0 ok, 3 needs a new sign-in, 1 other failure, 2 usage.

## Procedure

Build first: `pnpm --filter @steward/gateway build`. On the laptop, run each command below as
`pnpm --filter @steward/gateway check:atlas <command>`. pnpm runs it in `apps/gateway`, so the
state files land there. `.gitignore` excludes `atlas-*state.json`.

**A. Laptop**

1. `ATLAS_URL=… check:atlas sign-in`. Open the printed URL and sign in. Note what Atlas's consent
   screen calls the client and which access it asks for.
2. `check:atlas check --read`: expect `tokenSaves: 0` and the tool list (note whether `list_my_tasks`,
   `get_task`, the project tools and the create and update tools are there).
3. `check:atlas refresh`: a refresh works, and you can see whether the refresh token rotates.
4. Wait until `status` shows `expired: true` (the lifetime is `expiresInSeconds`), then
   `check:atlas check`: expect `tokenSaves: 1`. This is the real expiry case.
5. Run `check:atlas check` again in a new terminal: the restart case. Expect `tokenSaves: 0`.

**B. Gateway pod.** Needs an image that has this script. Use a separate grant, so that a rotated
refresh token on one machine doesn't log out the other.

1. Laptop: `ATLAS_URL=… check:atlas sign-in --state atlas-pod-state.json`.
2. `kubectl -n steward exec -i deploy/gateway -- node dist/cli/atlas-signin-check.js import < apps/gateway/atlas-pod-state.json`,
   then delete `apps/gateway/atlas-pod-state.json` on the laptop.
3. `kubectl -n steward exec deploy/gateway -- node dist/cli/atlas-signin-check.js check --read`.
   This also shows whether the pod can reach Atlas at all: Atlas is a work tool, and the homelab
   may be outside its network.
4. Wait for expiry, then run `check` again: expect `tokenSaves: 1`.
5. `kubectl -n steward rollout restart deploy/gateway`, then run `check` again: the state is on the
   `/data` PVC, so expect it to connect without a sign-in.
6. Leave it for a few days, then run `check` again: this shows whether the refresh token has an
   idle or absolute lifetime.
7. Clean up: `kubectl -n steward exec deploy/gateway -- node -e 'require("fs").rmSync("/data/atlas-spike-state.json")'`.
   Remove steward under Atlas Settings, Connected apps, unless the result is a pass.

## Results

Date: ____  Atlas MCP host: (not recorded here)

### Laptop

| Check | Evidence | Result |
| :- | :- | :- |
| Dynamic registration under steward's name accepted | | Not run |
| Browser sign-in issues a refresh token | | Not run |
| Tools listed, `list_my_tasks` answers | | Not run |
| Forced refresh works; refresh token rotates? | | Not run |
| Refresh after real expiry (`expiresInSeconds` = __) | | Not run |
| New process connects from the saved file | | Not run |

### Gateway pod

| Check | Evidence | Result |
| :- | :- | :- |
| Pod reaches Atlas | | Not run |
| Imported grant connects | | Not run |
| Refresh after real expiry | | Not run |
| Connects after `rollout restart` | | Not run |
| Still signed in after __ days idle | | Not run |

### Conclusion

(Pass: continue with task 1.2. Fail: what failed, and the question for the Atlas team.)
