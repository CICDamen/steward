# Design

## Context

The PWA in `apps/steward/web` is one React tree with a hand-rolled router (`usePath` and `navigate` in `links.ts`). `App.tsx` renders a sticky top bar (`Header`: menu button, brand, settings, new chat), a slide-in `Menu` drawer on a modal `<dialog>`, and one routed view inside `.app`, which is capped at 760px (960px on Activity pages). `MenuPanel` is the drawer's content, kept separate so it renders without DOM APIs in tests. It lists the destinations and the recent threads. `Menu` fetches `/api/threads` each time it opens.

"New chat" navigates to `/`, the intro chat (`IntroChat`). Sending there creates a thread and navigates to `/t/:id` with the prompt in `history.state`. The server titles a thread after its first message. `ThreadView` mirrors that title locally when `done` arrives. Both views use `Composer`, which owns the draft and its `<input>`.

UI tests render components to static HTML with `renderToStaticMarkup` under Vitest in Node. There is no DOM environment, so anything that needs events or effects is tested through pure functions. The manifest already has `display: standalone`, icons and a service worker.

See proposal.md for motivation and specs/ for the required behaviour.

## Goals / Non-Goals

**Goals:**
- A wide-window layout that leaves the phone layout unchanged below 900px.
- One panel component for both the drawer and the sidebar, so they can't drift apart.
- Shortcuts whose logic is unit-testable without a DOM, and which can be discovered without reading docs.

**Non-Goals:**
- No new server routes, no polling, and no new dependencies.
- No changes to the manifest or the service worker, unless manual testing on macOS shows one is needed.

## Decisions

### D1. Switch layouts with CSS, not JS
`App` always renders the `Header`, the `Menu` drawer and an `<aside class="sidebar">`. A `@media (min-width: 900px)` block hides the top bar, shows the sidebar and turns `.app` into a two-column grid (`280px 1fr`, full width, `100dvh`, each column scrolling on its own). The routed view stays at the same position in the React tree in both layouts, so resizing never remounts the view, and the `Composer` draft survives.

*Alternative:* a `useMediaQuery` hook that renders one layout or the other. Rejected: switching subtrees remounts the view and loses the draft, and it needs a DOM to test.

### D2. `MenuPanel` gets a `variant`
`MenuPanel` takes `variant: "drawer" | "sidebar"`. The sidebar variant has no close button and ends with a quiet "Keyboard shortcuts `?`" button that calls `onHelp`. Destinations carry no key hints, so the navigation stays uncluttered, and `?` is the one key to remember. The drawer variant renders as it does today. Its markup is covered by the existing tests, which keep passing unchanged. In the sidebar, `go` is plain `navigate`.

### D3. A shared threads store
`web/src/threads-store.ts` holds the thread list and exposes `useThreads()` (built on `useSyncExternalStore`) and `refreshThreads()` (over `api.threads()`, keeping the last snapshot on failure). A refresh runs:
- when `App` mounts
- on every navigation (the `popstate` listener in `usePath`), which covers a conversation started from the intro chat
- on `visibilitychange` to visible
- from `ThreadView` after `done` for a first message, when the title appears

`Menu` uses the store instead of its own fetch. It calls `refreshThreads()` on open and stops blanking the list to "Loading…" once a snapshot exists.

### D4. Shortcuts as a pure reducer plus one listener
`web/src/shortcuts.ts` exports:
- `SHORTCUTS`, the table of key, label and action, read by the help dialog and the tests
- `nextShortcut(state, input) → {state, action}`, a pure reducer. Its input is `{key, meta, ctrl, alt, inField, now}`. Its state is the pending `g` and when it was pressed (1.5 s window). Actions are `new-chat`, `focus-composer`, `help`, `go:<path>` and `none`.

`useShortcuts()` in `App` adds one `keydown` listener on `window` and derives `inField` with `isTypingTarget(el)`: true for `input`, `textarea`, `select` and contenteditable elements, and while any `dialog[open]` exists. It calls `preventDefault` only for a real action. Modifier chords always give `none`, so Safari's and Chrome's ⌘ shortcuts keep working. That is the reason for single keys: browser-reserved ⌘ chords differ between Safari web apps and Chrome app windows, and a page can't override most of them.

### D5. Composer focus and Esc
The composer `<input>` gets `data-composer`. `focusComposer()` focuses `document.querySelector("[data-composer]")` if there is one. In the composer, `Escape` calls `blur()` and leaves the draft alone. `new-chat` navigates to `/` and then calls `focusComposer()` on the next frame. `IntroChat` also focuses its composer on mount when `matchMedia("(pointer: fine)")` matches, so clicking "New chat" on the Mac lands in the box too, but the keyboard doesn't pop up on the phone.

### D6. Shortcut list as a native `<dialog>`
`ShortcutHelp` is a modal `<dialog>`. `showModal()` gives the `Esc` close, focus trapping and focus return. A click whose target is the dialog itself (the backdrop) closes it. A pure `ShortcutTable` component renders `SHORTCUTS`, for tests. `App` owns `helpOpen`. The `?` key, the sidebar entry and the Settings button open it, through a tiny `openShortcutHelp()` event (`dispatchEvent(new Event("steward:shortcuts"))`), so `Settings` needs no new props.

### D7. Window title via a small hook
`titleFor(label?)` returns `steward` or `steward · <label>`. `useDocumentTitle(label)` sets it. `App` derives the section label from the path (`sectionLabel(path)`). `ThreadView` sets the label from `threadTitle(thread)` once loaded.

### D8. Readable column
In the wide layout `.messages`, `.composer` and `.page` get `max-width: 760px; width: 100%; margin-inline: auto`. `.page.activity` has no cap. These rules live only inside the media query.

### D9. Hidden sidebar and folded list as device preferences
`web/src/ui-prefs.ts` keeps two booleans, `sidebar-hidden` and `recent-folded`, in `localStorage`, read through `useSyncExternalStore` so the drawer and the sidebar agree. When storage is blocked they last until the page closes. Hiding only sets a class on `.app`, so the view never remounts. The key is a plain `b`: `[` needs Alt on many European layouts, and chords are ignored.

## Risks / Trade-offs

- [Safari web apps open out-of-scope links in the default browser] → Internal links use `navigate` without `target`. Manual testing checks that the JSONL export downloads.
- [Single-key shortcuts can fire by accident, for example `n` while focus sits on a button] → They're ignored in text fields and dialogs. `n` only opens the intro chat, and nothing is created until I send.
- [The hidden sidebar renders on phones too] → It's a short list fed by the store the drawer already needs. Acceptable.
- [Manifest tweaks may turn out to be needed for a good Mac window] → Check during manual testing on macOS, and adjust in this change if needed: it doesn't affect the specs.

## Migration Plan

Frontend only. It ships with the normal image build and Argo CD sync, and the service worker's `autoUpdate` picks it up on the next launch. To roll back, revert the commit.
