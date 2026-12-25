# Dependencies

Versions are pinned exactly. Docs were re-checked on 2026-12-25 (task 1.2).
Update versions only through reviewed PRs; Agent SDK patch releases can break things.

## Runtime and tooling

| Component | Version | Notes | Docs checked |
| :- | :- | :- | :- |
| Node.js | 26.15.1 (LTS "Lithium") | Design said Node 24; 26 is the active LTS now. Node 25+ ships no corepack, so the image installs pnpm with npm. | https://nodejs.org/dist/index.json |
| pnpm | 12.30.0 | `onlyBuiltDependencies` was removed in pnpm 11; build scripts are approved with `allowBuilds` in `pnpm-workspace.yaml`. None are needed today. `minimumReleaseAgeExclude` lets `croner@11.2.1` in before pnpm's minimum release age. | https://pnpm.io/settings |
| TypeScript | 6.0.3 | Not 7.x: `typescript-eslint` 8.77 supports `<6.1`. | npm peerDependencies |
| ESLint / typescript-eslint | 10.17.0 / 8.77.0 | | |
| Vitest | 5.1.2 | | |
| fast-check | 5.0.1 | No default export: `import * as fc from "fast-check"`. | package exports |
| Base image | `node:26.15.1-trixie-slim@sha256:a74d6378…c27e` | glibc, as needed by the SDK's bundled CLI binary. | Docker Hub registry |

## Application libraries

| Package | Version | Notes | Docs checked |
| :- | :- | :- | :- |
| `@anthropic-ai/claude-agent-sdk` | 0.3.358 | Bundles the claude CLI 2.1.358 as a per-platform optional dependency, so never install with `--omit=optional`. Options used: `tools: []`, `settingSources: []`, `mcpServers` (`type: "http"`, `headers`), `allowedTools`, `permissionMode: "dontAsk"`, `hooks.PreToolUse`, `outputFormat` (`json_schema`), `resume`, `env` (replaces the child's environment; steward passes an allowlist plus the selected credential), `includePartialMessages`. | `sdk.d.ts`; https://code.claude.com/docs/en/agent-sdk/typescript |
| `@modelcontextprotocol/sdk` | 1.32.3 | The gateway uses the low-level `Server` (deprecated in favour of `McpServer`, but it lets the gateway audit invalid arguments before SDK validation). Stateless Streamable HTTP means a new server and transport per request (omit `sessionIdGenerator`). Use `WebStandardStreamableHTTPServerTransport` with Hono. Clients: `Client` with `StreamableHTTPClientTransport` and `requestInit.headers`. | https://github.com/modelcontextprotocol/typescript-sdk |
| `hono` / `@hono/node-server` | 5.0.5 / 2.2.0 | Hono 5 is ESM only. `c.req.json()` returns `unknown`, and `c.json(undefined)` throws. SSE comes from `streamSSE` in `hono/streaming`. | https://github.com/honojs/hono/blob/main/docs/MIGRATION.md |
| `croner` | 11.2.1 | `new Cron(pattern, { timezone }, fn)`. A fixed-time job runs once on a repeated DST hour, and at the first valid time after a spring-forward gap. | https://github.com/hexagon/croner |
| `better-sqlite3` | 13.2.0 | N-API prebuilds ship in the tarball (linux glibc and musl). The API is still synchronous. | v13.0.0 release notes |
| `web-push` | 4.0.0 | ESM only, with no default export and no bundled types (we ship a local `.d.ts`). `WebPushError.statusCode` 404 or 410 means the subscription is gone. | v4.0.0 release notes |
| `@googleapis/calendar`, `@googleapis/gmail`, `@googleapis/chat` | 20.2.0, 22.2.0, 51.7.0 | Per-API packages, recommended over the 191 MB `googleapis` monolith, which is in maintenance mode. | https://github.com/googleapis/google-api-nodejs-client |
| `google-auth-library` | 11.4.1 | | |
| `zod` | 4.6.7 | `z.toJSONSchema(s, { target: "draft-07" })`. The type only lists `"draft-07"`. | `to-json-schema.d.ts` |
| `yaml` | 2.9.1 | | |
| `vite` / `@vitejs/plugin-react` / `vite-plugin-pwa` | 8.4.6 / 6.4.0 / 2.0.0 | `strategies: "injectManifest"` for the custom service worker that handles push. | https://vite-pwa-org.netlify.app/guide/inject-manifest |
| `workbox-precaching` / `-routing` / `-core` / `-window` / `-build` | 7.4.1 | Used by the custom service worker (`web/src/sw.ts`): precache, an app-shell `NavigationRoute` that excludes `/api`, and `clientsClaim`. | same |
| `react` / `react-dom` | 19.3.1 | The UI tests render with `react-dom/server`, so no DOM library is needed. | |

## Verification toolchain (policy package)

| Component | Version | Notes |
| :- | :- | :- |
| `lemmascript` (`lsc`) | 0.6.24 | A dev dependency of `packages/policy`. Run with `pnpm --filter @steward/policy verify`. |
| Dafny | 4.11.0 | The release zip bundles Z3. It needs ICU or `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1`. |
| PDD Kit | see design D4 | PDD Kit drives LemmaScript with the **Lean** backend, not Dafny. See the note in design D4. |
