import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppShell, Header, Sidebar, sectionLabel } from "../App.js";
import { SHORTCUTS } from "../shortcuts.js";
import { titleFor } from "../title.js";
import type { Thread } from "../types.js";
import { MenuPanel, RecentThreads } from "./Menu.js";
import { ShortcutsSection } from "./Settings.js";
import { ShortcutTable } from "./ShortcutHelp.js";

const noop = () => {};
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();

const threads: Thread[] = [
  { id: "t1", kind: "chat", title: "Am I free at 3?", updatedAt: 0 },
  { id: "b1", kind: "brief", title: "", updatedAt: 0 },
];

describe("sidebar", () => {
  const sidebar = (path: string, unseen = 0) => html(<MenuPanel variant="sidebar" threads={threads} path={path} go={noop} unseen={unseen} onHelp={noop} />);

  it("keeps destinations plain and ends with a quiet shortcut list entry", () => {
    const h = sidebar("/");
    expect(h).toMatch(/New chat<\/a>/);
    expect(h.match(/key-hint/g)).toHaveLength(1);
    expect(h).toMatch(/<button type="button" class="drawer-item shortcuts-entry">Keyboard shortcuts<span class="key-hint" aria-hidden="true"><kbd>\?<\/kbd><\/span><\/button><\/div>$/);
  });

  it("has a Tasks entry with its own icon, in the drawer too", () => {
    const entry = /<a class="drawer-item" href="\/tasks" aria-current="page"><svg class="icon".*?<\/svg>Tasks<\/a>/;
    expect(sidebar("/tasks")).toMatch(entry);
    expect(html(<MenuPanel threads={threads} path="/tasks" go={noop} onClose={noop} />)).toMatch(entry);
  });

  it("has no close button", () => {
    expect(sidebar("/")).not.toContain("Close menu");
  });

  it("marks the open conversation and Activity sub-pages, and labels unseen refusals", () => {
    expect(sidebar("/t/t1")).toMatch(/href="\/t\/t1" aria-current="page"/);
    expect(sidebar("/t/t1").match(/aria-current="page"/g)).toHaveLength(1);
    const h = sidebar("/activity/timeline", 3);
    expect(h).toMatch(/href="\/activity" aria-current="page" aria-label="Activity, 3 new refusals"/);
    expect(h).toContain('<span class="drawer-badge" aria-hidden="true">3</span></a>');
  });

  it("leaves the drawer without the shortcut entry", () => {
    const h = html(<MenuPanel threads={threads} path="/" go={noop} onClose={noop} />);
    expect(h).not.toContain("key-hint");
    expect(h).not.toContain("shortcuts-entry");
    expect(h).toContain('aria-label="Close menu"');
  });
});

describe("recent conversations", () => {
  const recent = (folded: boolean) => html(<RecentThreads threads={threads} path="/" go={noop} folded={folded} onToggle={noop} />);

  it("folds away under its heading", () => {
    expect(recent(false)).toMatch(/aria-expanded="true">Recent/);
    expect(recent(false)).toContain("Am I free at 3?");
    expect(recent(true)).toMatch(/aria-expanded="false">Recent/);
    expect(recent(true)).not.toContain("Am I free at 3?");
  });
});

describe("app shell", () => {
  it("offers a way back while the sidebar is hidden", () => {
    const shell = (hidden: boolean, unseen = 0) =>
      html(
        <AppShell header={null} sidebar={<Sidebar threads={threads} path="/" unseen={0} />} sidebarHidden={hidden} unseen={unseen}>
          <main>view</main>
        </AppShell>,
      );
    expect(shell(false)).toContain('aria-label="Hide sidebar"');
    expect(shell(false)).not.toContain("sidebar-show");
    expect(shell(true)).toMatch(/^<div class="app sidebar-hidden">/);
    expect(shell(true)).toContain('aria-label="Show sidebar"');
    expect(shell(true, 2)).toContain('aria-label="Show sidebar, 2 new refusals in Activity"');
  });

  it("renders the top bar, the sidebar and the routed view side by side", () => {
    const h = html(
      <AppShell header={<Header menuOpen={false} onMenu={noop} />} sidebar={<Sidebar threads={threads} path="/" unseen={0} />}>
        <main>view</main>
      </AppShell>,
    );
    expect(h).toMatch(/^<div class="app"><header class="topbar">.*<\/header><aside class="sidebar" aria-label="Sidebar">.*<\/aside><main>view<\/main><\/div>$/);
  });
});

describe("shortcut list", () => {
  it("lists every shortcut and Escape", () => {
    const t = text(html(<ShortcutTable />));
    for (const s of SHORTCUTS) expect(t).toContain(s.label);
    expect(t).toContain("G then A Activity");
    expect(t).toContain("Esc Leave the message box");
  });

  it("is reachable from Settings", () => {
    expect(html(<ShortcutsSection onOpen={noop} />)).toMatch(/<button type="button" class="secondary">Keyboard shortcuts<\/button>/);
  });
});

describe("window titles", () => {
  it("names the view", () => {
    expect(titleFor(null)).toBe("steward");
    expect(titleFor("Activity")).toBe("steward · Activity");
  });

  it("maps section paths to labels", () => {
    expect(sectionLabel("/")).toBeNull();
    expect(sectionLabel("/activity/timeline")).toBe("Activity");
    expect(sectionLabel("/drafts/latest")).toBe("Reply drafts");
    expect(sectionLabel("/drafts/abc")).toBe("Reply drafts");
    expect(sectionLabel("/tasks")).toBe("Tasks");
    expect(sectionLabel("/style")).toBe("Writing style");
    expect(sectionLabel("/conflicts")).toBe("Conflicts");
    expect(sectionLabel("/settings")).toBe("Settings");
    expect(sectionLabel("/brief/today")).toBe("Today's brief");
  });
});

describe("wide-window styles", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const wide = /@media \(min-width: 900px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";

  it("hides the sidebar by default and swaps it for the top bar at 900px", () => {
    expect(css).toMatch(/^\.sidebar \{ display: none; \}$/m);
    expect(wide).toMatch(/\.topbar \{ display: none; \}/);
    expect(wide).toMatch(/\.sidebar \{ display: block;/);
  });

  it("gives the view the whole window while the sidebar is hidden", () => {
    expect(css).toMatch(/^\.sidebar-show \{ display: none; \}$/m);
    expect(wide).toMatch(/\.sidebar-hidden \.sidebar \{ display: none; \}/);
    expect(wide).toMatch(/\.icon-btn\.sidebar-show \{ display: inline-grid;/);
  });

  it("keeps a 760px reading column except on Activity", () => {
    expect(wide).toMatch(/\.messages, \.composer, \.page, \.thread-head \{[^}]*max-width: 760px/);
    expect(wide).toMatch(/\.page\.activity \{ max-width: none; \}/);
  });
});
