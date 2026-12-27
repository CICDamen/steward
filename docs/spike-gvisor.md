# gVisor feasibility (tasks 2.1 and 2.2)

Checked on the homelab k3s cluster on 2026-12-27, against the production deployment
(`workloads/steward/` in cicdamen-infra/homelab-k3s) rather than a scratch namespace.

## 2.1 Agent and SQLite under runsc

| Check | Evidence | Result |
| :- | :- | :- |
| Both pods run under gVisor | `runtimeClassName: gvisor`, RuntimeClass handler `runsc`; `uname -r` in the steward pod prints `4.19.0-gvisor` | Pass |
| Agent SDK `query()` with `tools: []` and `settingSources: []` | Live chat turns ("what's next?") through the bundled CLI answer from the gateway's tools; the agent sees only `calendar_events`, `gmail_recent_important` and `chat_recent_mentions` | Pass |
| `better-sqlite3` on a PVC | `steward.db` (threads, messages) and `gateway.db` (audit log, sessions, push subscriptions) on `local-path-retain` volumes are read and written by both pods | Pass |
| Read-only root filesystem, non-root UID 1000 | Both containers start and serve with the hardened `securityContext` | Pass |

## 2.2 Model egress hosts

| Mode | Evidence | Result |
| :- | :- | :- |
| `oauth` | The gateway proxy allows only `api.anthropic.com` and `platform.claude.com` on port 443 and audits every refused `CONNECT`. Across 7 live chat sessions and one restart, `audit_log` holds zero `egress_refused` rows, so the CLI contacted no host outside the design D2 allowlist | Pass |
| `api_key` | Out of scope: production uses `oauth`. A local run with the gateway proxy in `api_key` mode (allowlist `api.anthropic.com`) reached Anthropic with nothing refused, but stopped at an invalid key, so no full turn was observed | Not verified |

The proxy doesn't log allowed hosts, so this shows the CLI stays within the allowlist, not that it needs
both hosts. Testing `api_key` means switching `model.auth` and the `steward-model` Secret (see the homelab
README), running one turn, and checking `audit_log` for `egress_refused`.

## Network policy (task 10.2)

Probed with `node:net` from inside each pod and with a busybox pod in `default`:

| From | Target | Result |
| :- | :- | :- |
| steward | gateway :8080, :3128 | open |
| steward | 1.1.1.1:443, 8.8.8.8:53, k8s API (10.43.0.1:443, 192.168.2.50:6443), LAN router | refused |
| gateway | 1.1.1.1:443 | open |
| gateway | 1.1.1.1:80, k8s API, LAN, tailnet (100.100.100.100) | refused |
| `default` namespace | gateway :8080, :3128, steward :3000 | refused (control: kube-dns :53 reachable, gateway name resolves) |

steward's `netpol-gate` init container logged `network policy enforced after ~4s` before the app started.

## Ingress (task 10.4)

`https://steward.casperdamen.eu` returns 200 from a tailnet device. From the host's LAN and other
non-tailnet addresses, the connection itself fails: Traefik only takes traffic on the tailnet address, so an
off-tailnet client never reaches the `tailscale-only` middleware's 403. That is stricter than the spec's
"403 from an off-tailnet address".
