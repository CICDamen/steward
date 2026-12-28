# Design

## Context

- The PWA is React 19 + Vite, with no router library. `App.tsx` switches views on `location.pathname` and uses a `navigate()` helper.
- The styling lives in one 56-line `styles.css` with six CSS variables and a `prefers-color-scheme` dark override. There is no component library and no icon set.
- How tool activity flows today:
  - `runner.ts` turns SDK `stream_event` `content_block_start` tool_use blocks into `{type:"tool", name}`.
  - `chat.ts` maps the name through `TOOL_LABELS` and writes an SSE `tool` event `{name, label}`.
  - `ThreadView` keeps only the latest label in `pending.tool` and drops it when `done` arrives.
  - Tool results are never surfaced, and nothing is stored.
- `messages` has no column for metadata. `db.ts` applies numbered migrations from an array.
- `config.owner.name` (optional) and `config.timezone` already exist server-side. The web app cannot see config.
- Gateway tool names: `calendar_events`, `gmail_recent_important` and `chat_recent_mentions`.

## Goals / Non-Goals

**Goals:**
- A home page and chrome that feel like a modern chat app on a phone in standalone mode. iPhone is the primary target.
- Tool activity that is glanceable while streaming and still readable afterwards.
- Zero new runtime dependencies, and no change to the security boundary.

**Non-Goals:**
- Model-generated greetings or suggestions, personalised from my data.
- Showing tool arguments or results in the UI.
- Thread rename, delete or search in the drawer.
- Swipe gestures to open the drawer. That needs a gesture layer and conflicts with iOS back-swipe.
- Redesigning `BriefView` beyond adopting the new tokens.

## Decisions

### D1. Design tokens in CSS custom properties, still plain CSS

Replace the six ad-hoc variables with a token layer in `styles.css`:
- `--surface-0/1/2` for the page, cards and raised surfaces
- `--text`, `--text-muted`
- `--accent`, `--accent-soft`
- `--danger`, `--ok`
- `--radius-s/m/l`
- `--space-1…6` on a 4 px scale
- `--shadow-1/2`
- `--font-ui` (system-ui stack)
- type sizes

Dark values override the same names. Components only use tokens.

**Visual direction:**
- A neutral off-white or near-black base with one accent. Keep the current navy, brightened to `#2f6fb3`, which also becomes the manifest `theme-color`.
- Large radii (bubbles 18 px, chips pill-shaped) and subtle elevation on the header, drawer and composer.
- A translucent sticky header with `backdrop-filter: blur`.
- Assistant replies sit on `--surface-1` with no border. User bubbles use the accent fill.

**Why not Tailwind or a component library:** the app has about 10 components. A token file gives the consistency with no build or dependency change, and keeps the PWA bundle small.

### D2. Inline SVG icon module, no icon package

`web/src/icons.tsx` exports small stroke-icon components: `Menu`, `Plus`, `Calendar`, `Mail`, `Chat`, `Wrench`, `Check`, `Alert`, `Sun`, `Moon`, `Close` and `Send`.
- Each uses a 24-unit viewBox with `stroke="currentColor"` and `aria-hidden`.
- The paths are hand-drawn or adapted from an ISC-licensed set, with the licence noted in a file header if adapted.

**Alternative:** `lucide-react`. It tree-shakes well, but it adds a dependency and a Renovate surface for about 12 glyphs. Inline keeps the "no third-party requests" requirement trivially true.

### D3. Tool metadata lives in one shared map

A single `TOOLS` map is the source of both the server label and the client icon key:

```ts
calendar_events        → { label: "Checking calendar", icon: "calendar" }
gmail_recent_important → { label: "Checking mail",     icon: "mail" }
chat_recent_mentions   → { label: "Checking chat",     icon: "chat" }
(unknown)              → { label: `Using ${name}`,     icon: "tool" }
```

It lives in `packages/shared` and replaces `TOOL_LABELS` in `chat.ts`. The server sends `icon` as a key, never markup, and the client maps the key to a component. Adding a tool is one entry.

### D4. Stream protocol: call ids and a `tool_result` event

How `runner.ts` changes:
- It yields `{type:"tool", id, name}`, where the id is the SDK `content_block.id` (the tool_use id).
- It reads SDK `user` messages for `tool_result` blocks and yields `{type:"tool_result", id, ok: !is_error}`.

The SSE stream from `chat.ts`:
- `event: tool` with data `{id, name, label, icon}`. This is additive, so `label` and `name` stay.
- `event: tool_result` with data `{id, ok}`.
- `done.message` now includes `tools`.

The client keeps a `steps: {id, name, label, icon, state}[]` list per pending turn:
- `tool` appends a step with `running`.
- `tool_result` sets it to `done` or `failed`.
- Text deltas never clear steps. That fixes today's behaviour, where text clears the label.
- If a turn ends while a step is still `running` (no result seen), the step is shown as `done` in the stored record. The gateway audit log stays authoritative.

**Alternative:** infer "done" when the next event arrives. That is simpler, but it can't show failures, and the spec requires the failed state.

### D5. Persist the tool record as JSON on the message

Migration N+1 runs `ALTER TABLE messages ADD COLUMN tools TEXT` (nullable JSON: `[{name, ok}]`).
- `store.addMessage` accepts an optional `tools` argument.
- `chat.ts` collects tool outcomes during the turn and saves them with the assistant message.
- The API returns `tools` parsed (or omitted when null).
- Labels and icons are derived on render from D3's map, so changing a label doesn't need a data migration.

Retention is unchanged: the column is deleted with its row.

### D6. Greeting context endpoint, scripted greeting

`GET /api/home` returns `{ partOfDay: "morning"|"afternoon"|"evening"|"night", firstName: string|null, brief: {status, threadId} }`.
- `partOfDay` is computed server-side in `config.timezone`, so it matches the brief's time zone and not the device's.
- `firstName` is the first word of `owner.name`.
- The client renders the greeting from a small table of phrases: "Good morning, Casper. What can I look into for you?"

This replaces the separate `briefs/today` call on the home page. The endpoint stays for `/brief/today`.

**Why server-side time:** the brief and conflict logic already treat `config.timezone` as truth. Using the device clock would greet "good evening" on a trip while the brief says morning.

### D7. Intro chat flow

`IntroChat` renders:
- the greeting as an assistant bubble,
- the chips as a wrapping row of pill buttons under it,
- the shared composer, pinned to the bottom.

Tapping a prompt chip, or submitting the composer, calls `api.newThread()` and then navigates to `/t/<id>` with the prompt in `history.state` (`{ autoSend: text }`).
- `ThreadView` checks `history.state.autoSend` on mount. If it is set, it clears the state with `replaceState` and calls `run(text)`.
- That keeps all streaming logic in one place, and means a reload doesn't resend.

The "Today's brief" chip navigates to the brief thread. It is `disabled` with the label "Brief not ready yet" when `brief.threadId` is null.

**Alternative:** make the home page itself a live thread. That would create empty threads on every visit, or need lazy creation logic inside `ThreadView`, which is more complex for no user-visible gain.

### D8. Drawer: a native `<dialog>`

`Menu` uses `<dialog>` opened with `showModal()`:
- This gives focus trapping, Escape to close, `::backdrop` for tap-outside, and the inert background for free.
- It is supported on iOS 15.4 and later, and the PWA already requires 16.4.

How it behaves:
- It slides in from the left with a CSS transform transition, which is disabled under `prefers-reduced-motion`.
- On close, focus returns to the menu button (native `<dialog>` behaviour).
- It loads `api.threads()` each time it opens, so it is always fresh. The list is small and local.

Header: `[☰ Menu] steward [⚙ Settings] [+ New chat]`, icons only, each with an `aria-label`. The settings button links to `/settings`. The new-chat button goes to `/`, the intro chat, and does not create an empty thread.

### D9. Tool step rendering

`ToolSteps` renders while streaming, inside the pending assistant bubble, above the text. Each step is a row:
- the icon in a 28 px tinted circle,
- the label,
- a state glyph: a spinner ring while running, a check when done, and an alert in `--danger` when failed.

It has an `aria-live="polite"` label, for example "Checking calendar, done".

After `done`, `MessageView` shows a compact row beneath the reply:
- 18 px icons, with failed ones tinted `--danger`,
- each icon has a `title` and `aria-label` such as "Calendar checked" or "Mail failed".

`BriefView` is unchanged apart from tokens.

## Risks / Trade-offs

- [The SDK `user` message `tool_result` shape changes between SDK versions] → Parse defensively, and ignore blocks without `tool_use_id`. Unit-test with recorded SDK message fixtures. Fallback: a step with no result is stored as done.
- [`backdrop-filter` costs performance on older phones] → Use it only on the header, and keep a solid fallback colour via `@supports`.
- [`history.state` autoSend is lost if the user opens the thread link in a new tab] → Acceptable. The thread is just empty and the composer still works.
- [Removing the recent list from the home page makes old threads one tap further away] → The drawer holds them. Revisit if it feels slow in use.
- [Restyling every component risks regressions in `BriefView` and `Settings`] → Their structure is unchanged and only tokens are swapped. The existing `views.test.tsx` snapshot assertions guard the markup.

## Migration Plan

- The DB migration is additive (a nullable column). Old messages render with no tool row. Rolling back to the previous image is safe: SQLite ignores the extra column.
- The SSE changes are additive. A stale cached PWA shell ignores `tool_result`, and the service worker update brings the new client.
- Ship as one steward image. The gateway is unchanged.

## Open Questions

- The exact wording of greeting phrases per part of day. Tune it in use. This doesn't affect the specs or tasks.
