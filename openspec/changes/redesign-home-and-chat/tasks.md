# Tasks

## 1. Tool metadata and stream protocol (server)

- [x] 1.1 Add the `TOOLS` map and a `toolMeta(name)` helper (label + icon key, generic fallback) to `packages/shared`, make it importable from `apps/steward/web` (tsconfig.web + Vite resolve) and replace `TOOL_LABELS` in `chat.ts`; verify unit tests cover the three known tools and the unknown fallback, and `pnpm --filter @steward/app build` bundles the web app with the shared import
- [x] 1.2 Extend `runTurn` in `runner.ts` to yield `{type:"tool", id, name}` with the tool_use id and `{type:"tool_result", id, ok}` from SDK `user` messages, ignoring blocks without `tool_use_id`; verify tests with recorded SDK message fixtures for a success, an `is_error` result and a malformed block
- [x] 1.3 Add migration `ALTER TABLE messages ADD COLUMN tools TEXT`, let `store.addMessage` accept `tools` (`[{name, ok}]`) and return it parsed (omitted when null); verify `db.test.ts` shows migration on an existing DB, round-trip of a tool list, and that old rows come back without `tools`
- [x] 1.4 In `chat.ts` emit SSE `tool` `{id, name, label, icon}` and `tool_result` `{id, ok}`, collect outcomes per turn (unresolved calls stored as ok) and save them on the assistant message; verify `chat.test.ts` asserts the event sequence for a two-tool turn with one failure and the stored `tools` on the `done` message
- [x] 1.5 Add `GET /api/home` returning `{partOfDay, firstName, brief}` computed in `config.timezone` from `owner.name`; verify route tests for each part-of-day boundary (05:00/12:00/18:00/23:00), a missing owner name, and brief ready vs pending

## 2. Visual foundation

- [x] 2.1 Rewrite `styles.css` on the design tokens from design D1 (surfaces, text, accent, danger/ok, radius, 4 px spacing, shadows, type scale) with dark overrides, a `prefers-reduced-motion` block and an `@supports` fallback for the blurred header, and update `theme-color` in `index.html` and the manifest; verify light and dark render in the browser and `views.test.tsx` still passes
- [x] 2.2 Add `web/src/icons.tsx` with the inline SVG icons listed in design D2 (`currentColor`, `aria-hidden`, licence header if adapted); verify a render test shows each icon outputs an `<svg>` and the production build makes no requests outside the app origin (check the built `dist` for external URLs)

## 3. Hamburger navigation

- [x] 3.1 Build `Menu` on a native `<dialog>`: slide-in drawer with New chat, Today's brief, Conflicts, Settings and recent threads (fetched on open), closing on selection, backdrop tap and Escape; verify a component test for entries and close-on-select, and in the browser that Escape and backdrop tap close it and focus returns to the menu button
- [x] 3.2 Replace the header in `App.tsx` with `[Menu] steward [New chat]` (44 px targets, `aria-label="Menu"`, `aria-expanded`), with New chat going to `/`; verify a render test for the labels and `aria-expanded`, and that the old inline nav links are gone

## 4. Intro chat

- [x] 4.1 Build `IntroChat` from `GET /api/home`: greeting bubble from a per-part-of-day phrase table with an optional first name, plus suggestion chips (What's next?, Today's brief / disabled "Brief not ready yet", Any conflicts today?, Anything urgent in mail or chat?) and the composer; verify render tests for the morning greeting with a name, no name, and the disabled brief chip
- [x] 4.2 Wire chips and the composer: create a thread, navigate with `history.state.autoSend`, and have `ThreadView` send it once on mount then clear it with `replaceState`; the brief chip opens the brief thread instead; verify tests that autoSend fires exactly once and not after a reload, and in the browser that tapping "What's next?" opens a thread with the reply streaming
- [x] 4.3 Replace `Home` with `IntroChat` and remove the "What's next?" button, the brief card and the recent list from the home page; verify the home render test shows the greeting and chips, and that `/brief/today`, `/conflicts` and `/settings` still route correctly

## 5. Tool steps and tool record

- [x] 5.1 Build `ToolSteps` (icon in a tinted circle, label, spinner/check/alert state, `aria-live` text) and switch `ThreadView` pending state to a `steps` list driven by `tool`/`tool_result`, so text deltas no longer clear steps; verify component tests for running, done and failed states and the unknown-tool fallback
- [x] 5.2 Add the compact tool-icon row under finished assistant messages in `MessageView` from `message.tools` (failed tinted, `aria-label` per icon, no row when empty); verify render tests for a two-tool message with one failure and a message without tools, and in the browser that the row survives a reload

## 6. Integration check

- [x] 6.1 Run `pnpm -r typecheck`, `pnpm -r test` and `pnpm -r build`, then walk the flow on a phone-sized viewport in light and dark mode: open the menu, tap a chip, watch the tool steps go running → done, reload and see the tool row, and check the network panel for third-party requests; verify every spec scenario in `specs/assistant-chat/spec.md` was observed or covered by a test
- [x] 6.2 Update `apps/steward/README.md` with the UI structure (header and drawer, intro chat, tool steps), the `/api/home` endpoint and the SSE `tool`/`tool_result` event shapes; verify they match the implemented routes and events

## 7. Morning brief layout

- [x] 7.1 Restyle `BriefView` as a dated header, a "Pick up first" callout, an agenda (all-day pills, stacked start/end times, duration and location, conflict/declined/free states, the first free block in its time slot, a now marker and dimmed past events on the brief's own day, "earlier"/"tomorrow" for events crossing midnight) and sender rows for mail and chat; keep the brief thread at its header until a follow-up arrives; verify render tests for ordering, the free-block slot, the now marker, past dimming and empty or failed sources, and check the layout in the browser in light and dark mode

## 8. Activity console integration

- [x] 8.1 Move the Activity link into the drawer with an icon and an unseen-refusal count, dot the menu button while refusals are unseen, and turn the thread head's Activity link into an icon button; map the Activity console styles onto the design tokens and rename clashing classes (`prompt-chip`, `brief-count`, `badge soft`); verify render tests for the dot, the badge and `aria-current` on Activity subpages

## Workflow follow-up

- Archive this change after review and verify that `openspec/specs/assistant-chat/spec.md` contains the new requirements.
