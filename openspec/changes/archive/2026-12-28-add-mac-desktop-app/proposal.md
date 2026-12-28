# Proposal

## Why

steward already installs on my Mac: it's a PWA, and Safari's "Add to Dock" or Chrome's "Install" turns it into its own window. But the app is a 720px phone column centred in that window, with a header bar and one page at a time. On a laptop screen that wastes most of the window, makes every move between chats a round trip through Home, and needs the mouse for everything. I want it to feel like a Mac app I keep open beside my work, not a phone screen on a big display.

## What Changes

- **Desktop layout for wide windows:** at 900px and wider the menu drawer's contents (New chat, Today's brief, Reply drafts, Writing style, Conflicts, Activity, Settings and recent conversations) become a persistent sidebar, in place of the top bar. The current view fills the rest of the window. Conversations keep a readable line length, and Activity uses the full width. Narrower windows and phones keep today's top bar and drawer.
- **Room when I want it:** the sidebar can be hidden, and the recent conversations fold under their heading. Both choices stick per device.
- **Sidebar stays current:** a new conversation or a freshly titled one shows up in the sidebar without reloading, and the current view is highlighted.
- **Keyboard shortcuts that are easy to find:** single keys that work whenever I'm not typing, so they never clash with the browser's own ⌘ shortcuts in Safari or Chrome web apps: `n` new chat, `/` focus the message box, `Esc` leave it, `b` hide or show the sidebar, `g` then `b`/`d`/`w`/`c`/`a`/`s` for each section, `?` for the list. They're found quietly: `?` opens the list, the sidebar ends with a small "Keyboard shortcuts ?" entry, and Settings has a button for it.
- **Window titles:** each view sets the document title (for example "steward · Activity"), so the Mac's Window menu and app switcher show where I am.
- **Install on macOS documented and specified:** "Add to Dock" in Safari (macOS 14 or later) and "Install" in Chrome open steward in its own standalone window. The README says how, and that the Mac needs Tailscale running, like the phone.

Out of scope: a native wrapper (Tauri or Electron), a menu bar icon or global hotkey, a Dock badge, and any change to notifications. Web push on the Mac works through the existing PWA path and isn't touched here.

## Capabilities

### New Capabilities
- `desktop-app`: how steward behaves in a wide desktop window: the sidebar layout and when it applies, the sidebar's contents and freshness, keyboard shortcuts, and window titles.

### Modified Capabilities
- `assistant-chat`: the "Installable PWA" requirement names macOS explicitly (Safari "Add to Dock" and Chrome install) and gains a scenario for opening steward as a Mac app.

## Impact

- **Code:** `apps/steward/web` only. `App.tsx` renders the sidebar next to the top bar and adds a shortcuts hook and a help dialog. `MenuPanel` gets a sidebar variant. The thread list moves into a small shared store read by the drawer and the sidebar. `styles.css` gets a wide-window media query. `Composer` gets `Esc` handling and a focus hook.
- **Server and gateway:** no change. The sidebar uses the existing `GET /api/threads` and `GET /api/audit/unseen`.
- **Dependencies:** none added.
- **Docs:** root `README.md` and `apps/steward/README.md` get a short "Install on a Mac" note and the shortcut list.
- **Phones:** the layout under 900px stays the same. Shortcuts are keyboard-only, so they don't affect touch.
