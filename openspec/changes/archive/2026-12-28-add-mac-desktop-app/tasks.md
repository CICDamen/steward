# Tasks

## 1. Shared threads store

- [x] 1.1 Add `web/src/threads-store.ts` (`useThreads()` on `useSyncExternalStore`, `refreshThreads()` over `api.threads()`, last snapshot kept on failure); verify unit tests for a successful refresh, a failed refresh keeping the previous list, and subscribers being notified
- [x] 1.2 Call `refreshThreads()` on `App` mount, on every `popstate` in `usePath`, and on `visibilitychange` to visible; switch `Menu` to the store, refreshing on open; verify the existing `MenuPanel` tests still pass
- [x] 1.3 Refresh the store from `ThreadView` after `done` for a first message; verify manually that the sidebar title replaces "New chat"

## 2. Desktop layout and sidebar

- [x] 2.1 Give `MenuPanel` a `variant` ("drawer" default, "sidebar": no close button, a quiet closing "Keyboard shortcuts ?" entry calling `onHelp`, no per-item key hints); verify static-markup tests for the sidebar variant (help entry, no hints, current thread and Activity sub-page marked, unseen label) and that the drawer markup is unchanged
- [x] 2.2 Render `<aside class="sidebar">` with the sidebar panel in `App`, keeping the routed view in the same tree position; verify by test that `App`'s static markup contains the top bar, the sidebar and `main`
- [x] 2.3 Add the `@media (min-width: 900px)` styles: grid with a 280px sidebar, top bar hidden, independent scrolling, a 760px readable column for messages, composer and pages, Activity at full width; verify a styles test that the sidebar is hidden outside the media query, and manually at 1280px, 1600px and 390px in light and dark mode, including that narrowing the window while typing keeps the draft

## 3. Keyboard shortcuts, help and window titles

- [x] 3.1 Add `web/src/shortcuts.ts` with `SHORTCUTS`, `nextShortcut` and `isTypingTarget`; verify unit tests: `n`, `/`, `?`, each `g` sequence, a `g` timing out after 1.5 s, an unknown key after `g`, ⌘/Ctrl/Alt chords giving `none`, and every key giving `none` when `inField` is set
- [x] 3.2 Add `useShortcuts()` in `App`, wire actions to `navigate`, `focusComposer` and the help dialog; give the composer `data-composer` and blur it on `Esc`; focus the intro composer on mount for fine pointers; verify unit tests for `focusComposer`'s no-composer case and manually on the Mac (`n` lands in the box, `Esc` then `g s` opens Settings)
- [x] 3.3 Add `ShortcutHelp` (native `<dialog>`, backdrop click closes) with a pure `ShortcutTable`, opened by `?`, the sidebar entry and a "Keyboard shortcuts" button in Settings; verify a static-markup test that the table lists every `SHORTCUTS` entry and Settings shows the button, and manually that focus returns after `Esc`
- [x] 3.4 Add `titleFor`, `sectionLabel` and `useDocumentTitle`; set titles in `App` and `ThreadView`; verify unit tests for `titleFor` and `sectionLabel`, and manually that the Mac Window menu reads "steward · Activity"

## 4. Install on a Mac and docs

- [ ] 4.1 Install steward on macOS through Safari File › Add to Dock and through Chrome install, over the tailnet; verify it opens standalone with icon and name, in-app links stay in the window, and the JSONL export downloads; adjust the manifest only if the window looks wrong. Safari Add to Dock confirmed working on 2026-12-28; the Chrome install and the JSONL export are not confirmed
- [x] 4.2 Add an "Install on a Mac" note (Tailscale running, Safari 17+ Add to Dock or Chrome install) and the shortcut list to the root `README.md` and `apps/steward/README.md`; verify the documented steps match what 4.1 did
- [x] 4.3 Run `pnpm lint && pnpm typecheck && pnpm test`; verify all pass

## 5. Hide the sidebar, fold recent conversations

- [x] 5.1 Add `ui-prefs.ts`, the hide and show buttons and the `b` shortcut; verify tests for persistence, blocked storage, the shell's markup and the shortcut
- [x] 5.2 Make "Recent" fold its list, and set conversations smaller; verify static-markup tests for both states, and both features in a real browser at 1280px and 390px

## Workflow follow-up

- Archive the change after the PR is merged, and sync the `desktop-app` and `assistant-chat` specs.
