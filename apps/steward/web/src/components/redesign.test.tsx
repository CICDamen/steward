import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Header } from "../App.js";
import type { HomeContext, Message, Thread } from "../types.js";
import { IntroView, greeting } from "./IntroChat.js";
import { MenuPanel, dayLabel } from "./Menu.js";
import { MessageView } from "./MessageView.js";
import { takeAutoSend } from "./ThreadView.js";
import { type Step, ToolRow, ToolSteps } from "./ToolSteps.js";

const noop = () => {};
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();

describe("message motion", () => {
  it("slides in a message sent now, but not one loaded from history", () => {
    const m = (id: number): Message => ({ id, threadId: "t", role: "user", content: "hi", createdAt: 0 });
    expect(html(<MessageView m={m(-5)} />)).toContain('class="msg user fresh"');
    expect(html(<MessageView m={m(5)} />)).toContain('class="msg user"');
  });
});

describe("Header", () => {
  it("shows only icon buttons for menu, settings and new chat around the brand", () => {
    const h = html(<Header menuOpen={false} onMenu={noop} />);
    expect(h).toContain('aria-label="Menu"');
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain('aria-label="New chat"');
    // A chat bubble, not a plus: the button opens the chat.
    expect(h).toContain("M20 12a7.5 7.5 0 0 1-11 6.6");
    expect(h).not.toContain("M12 5v14M5 12h14");
    expect(text(h)).toBe("steward");
    expect(h).not.toContain("Conflicts");
    expect(h).toMatch(/<a href="\/settings"[^>]*aria-label="Settings"/);
    expect(html(<Header menuOpen onMenu={noop} />)).toContain('aria-expanded="true"');
  });

  it("dots the menu button while refusals are unseen", () => {
    expect(html(<Header menuOpen={false} onMenu={noop} />)).not.toContain('class="dot"');
    const h = html(<Header menuOpen={false} onMenu={noop} unseen={2} />);
    expect(h).toContain('aria-label="Menu, 2 new refusals in Activity"');
    expect(h).toContain('class="dot"');
  });
});

describe("MenuPanel", () => {
  const threads: Thread[] = [
    { id: "t1", kind: "chat", title: "Am I free at 3?", updatedAt: 0 },
  ];

  it("puts recent conversations under a heading per day, not a date on every row", () => {
    const now = new Date(2026, 11, 29, 9).getTime();
    expect(dayLabel(new Date(2026, 11, 29, 0, 5).getTime(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 28, 23).getTime(), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 11, 24, 12).getTime(), now)).toBe("Thursday");
    expect(dayLabel(new Date(2026, 11, 2).getTime(), now)).toBe("2 Dec");
    expect(dayLabel(new Date(2025, 11, 2).getTime(), now)).toBe("2 Dec 2025");
    const day = Date.now();
    const rows: Thread[] = [
      { id: "a", kind: "chat", title: "One", updatedAt: day },
      { id: "b", kind: "chat", title: "Two", updatedAt: day - 1000 },
    ];
    const h = html(<MenuPanel threads={rows} path="/" go={noop} onClose={noop} />);
    expect(h.match(/class="recent-day"/g)).toHaveLength(1);
    expect(h).toContain('aria-label="One, Today"');
  });

  it("lists the destinations and recent conversations", () => {
    const h = html(<MenuPanel threads={threads} path="/t/t1" go={noop} onClose={noop} />);
    for (const label of ["Today's brief", "Tasks", "Reply drafts", "Am I free at 3?"]) expect(text(h)).toContain(label);
    for (const label of ["New chat", "Activity", "Settings"]) expect(h).toContain(`aria-label="${label}"`);
  });

  it("badges Activity with unseen refusals and marks it current on any Activity page", () => {
    const h = html(<MenuPanel threads={[]} path="/activity/refusals" go={noop} onClose={noop} unseen={1} />);
    expect(h).toMatch(/href="\/activity" class="icon-btn" aria-current="page" aria-label="Activity, 1 new refusal"/);
    expect(h).toContain('<span class="drawer-badge" aria-hidden="true">1</span>');
    expect(html(<MenuPanel threads={[]} path="/" go={noop} onClose={noop} />)).not.toContain("drawer-badge");
  });

  it("marks the current page and handles empty and loading lists", () => {
    expect(html(<MenuPanel threads={threads} path="/t/t1" go={noop} onClose={noop} />)).toMatch(/href="\/t\/t1" aria-current="page"/);
    expect(text(html(<MenuPanel threads={[]} path="/" go={noop} onClose={noop} />))).toContain("No conversations yet.");
    expect(text(html(<MenuPanel threads={null} path="/" go={noop} onClose={noop} />))).toContain("Loading…");
  });
});

describe("Intro chat", () => {
  const home = (over: Partial<HomeContext> = {}): HomeContext => ({
    partOfDay: "morning",
    firstName: "Casper",
    brief: { status: "pending", threadId: null },
    ...over,
  });

  it("greets by part of day, with or without a name", () => {
    expect(greeting({ partOfDay: "morning", firstName: "Casper" })).toBe("Good morning, Casper");
    expect(greeting({ partOfDay: "evening", firstName: null })).toBe("Good evening");
    expect(text(html(<IntroView home={home()} onPrompt={noop} onBrief={noop} />))).toContain("Good morning, Casper.");
  });

  it("offers the four suggestions, with the brief disabled until it is ready", () => {
    const h = html(<IntroView home={home()} onPrompt={noop} onBrief={noop} />);
    for (const label of ["What&#x27;s next?", "Brief not ready yet", "Any conflicts today?", "Anything urgent in mail or chat?"]) expect(h).toContain(label);
    expect(h).toMatch(/<button type="button" class="prompt-chip" disabled="">.*?Brief not ready yet<\/button>/);
    const ready = html(<IntroView home={home({ brief: { status: "ready", threadId: "b1" } })} onPrompt={noop} onBrief={noop} />);
    expect(ready).not.toContain("disabled");
    expect(ready).toContain("Today&#x27;s brief");
  });
});

describe("Tool steps", () => {
  const step = (id: string, name: string, icon: string, state: Step["state"]): Step => ({ id, name, label: `L-${name}`, icon, state });

  it("shows running, done and failed states in call order", () => {
    const h = html(
      <ToolSteps steps={[step("1", "calendar_events", "calendar", "done"), step("2", "gmail_recent_important", "mail", "failed"), step("3", "x", "tool", "running")]} />,
    );
    expect([...h.matchAll(/data-state="(\w+)"/g)].map((m) => m[1])).toEqual(["done", "failed", "running"]);
    expect(h).toContain('class="spinner"');
    expect(text(h)).toContain("L-calendar_events , done");
    expect(text(h)).toContain("L-gmail_recent_important , failed");
  });

  it("renders nothing without steps", () => {
    expect(html(<ToolSteps steps={[]} />)).toBe("");
  });

  it("labels the tool record and marks failures; no row when no tools", () => {
    const h = html(
      <ToolRow
        tools={[
          { name: "calendar_events", ok: true },
          { name: "gmail_recent_important", ok: false },
        ]}
      />,
    );
    expect(h).toContain('aria-label="Calendar checked"');
    expect(h).toMatch(/class="failed" role="img" aria-label="Mail failed"/);
    expect(html(<ToolRow tools={undefined} />)).toBe("");
    expect(html(<ToolRow tools={[{ name: "weather_now", ok: true }]} />)).toContain('aria-label="weather_now checked"');
  });

  it("shows the tool row under a stored reply only when it used tools", () => {
    const m = (tools?: Message["tools"]): Message => ({ id: 1, threadId: "t", role: "assistant", content: "Standup at 09:30.", createdAt: 0, ...(tools ? { tools } : {}) });
    expect(html(<MessageView m={m([{ name: "calendar_events", ok: true }])} />)).toContain("tool-row");
    expect(html(<MessageView m={m()} />)).not.toContain("tool-row");
  });
});

describe("autoSend hand-off", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubHistory(state: unknown) {
    const h = { state, replaceState: vi.fn((s: unknown) => (h.state = s)) };
    vi.stubGlobal("history", h);
    vi.stubGlobal("location", { pathname: "/t/abc" });
    return h;
  }

  it("returns the prompt once and clears it so a reload does not resend", () => {
    const h = stubHistory({ autoSend: "What's next?" });
    expect(takeAutoSend()).toBe("What's next?");
    expect(h.replaceState).toHaveBeenCalledWith(null, "", "/t/abc");
    expect(takeAutoSend()).toBeNull();
  });

  it("ignores missing or non-string state", () => {
    expect((stubHistory(null), takeAutoSend())).toBeNull();
    expect((stubHistory({ autoSend: 42 }), takeAutoSend())).toBeNull();
  });
});
