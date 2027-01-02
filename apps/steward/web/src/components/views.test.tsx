import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Brief, BriefTask, BriefTasks, ConflictPair } from "../types.js";
import { BriefView, agendaRows, calendarPreview, duration, loadLiveTasks, longDate, tasksPreview } from "./BriefView.js";
import { ConflictList } from "./ConflictList.js";
import { MessageView } from "./MessageView.js";
import { DeviceList, FAILURES } from "./Settings.js";

const t = (hhmm: string) => `2026-12-28T${hhmm}:00+01:00`;
const event = (id: string, title: string, s: string, e: string, extra = {}) => ({
  id, title, start: t(s), end: t(e), allDay: false, location: "", conflict: false, declined: false, free: false, ...extra,
});

const BRIEF: Brief = {
  date: "2026-12-28",
  timezone: "Europe/Amsterdam",
  generatedAt: t("07:00"),
  events: [
    { ...event("h", "Holiday", "00:00", "00:00"), start: "2026-12-28", end: "2026-12-29", allDay: true },
    event("a", "Standup", "09:00", "09:30", { conflict: true }),
    event("b", "Dentist", "09:15", "10:00", { conflict: true }),
    event("c", "Lunch talk", "12:00", "13:00", { declined: true }),
  ],
  conflicts: [{ a: "a", b: "b", aTitle: "Standup", bTitle: "Dentist" }],
  firstFreeBlock: { start: t("10:00"), end: t("12:00"), minutes: 120 },
  mail: [{ sender: "Alex", gist: "Wants the review moved to Thursday" }],
  chat: [],
  suggestion: "Reply to Alex before standup.",
  sourceErrors: [],
};

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (el: React.ReactElement) => html(el).replace(/<[^>]+>/g, "");

const at = (hhmm: string) => Date.parse(t(hhmm));
const MORNING = at("06:00");

describe("brief helpers", () => {
  it("formats durations and dates", () => {
    expect([45, 60, 90, 150].map(duration)).toEqual(["45 min", "1 h", "1 h 30 min", "2 h 30 min"]);
    expect(longDate("2026-12-28")).toBe("Monday 28 December");
  });

  it("slots the free block into the timeline and a now marker only during the brief's day", () => {
    const kinds = (now: number) => agendaRows(BRIEF, now).map((r) => (r.kind === "event" ? r.e.id : r.kind));
    expect(kinds(MORNING)).toEqual(["a", "b", "free", "c"]);
    expect(kinds(at("09:40"))).toEqual(["a", "b", "now", "free", "c"]);
    expect(kinds(at("11:00"))).toEqual(["a", "b", "free", "now", "c"]);
    expect(kinds(at("11:00") + 86_400_000)).toEqual(["a", "b", "free", "c"]);
  });
});

describe("BriefView", () => {
  it("opens events and the day in Google Calendar, and shows events stored without a link as text", () => {
    const events = BRIEF.events.map((e) => (e.id === "a" ? { ...e, link: "https://www.google.com/calendar/event?eid=a" } : e));
    const h = html(<BriefView brief={{ ...BRIEF, events }} />);
    expect(h).toMatch(/href="https:\/\/calendar\.google\.com\/calendar\/r\/day\/2026\/12\/28" target="_blank" rel="noopener noreferrer"[^>]*>Open in Google Calendar</);
    expect(h).toMatch(/href="https:\/\/www\.google\.com\/calendar\/event\?eid=a" target="_blank" rel="noopener noreferrer"[^>]*>Standup</);
    expect(h).toContain('<span class="agenda-title">Dentist</span>');
  });

  it("opens mail and chat items, and their apps from the folded rows", () => {
    const mail = [{ sender: "Alex", gist: "Contract", link: "https://mail.google.com/mail/u/0/#all/t1" }, { sender: "Sam", gist: "Slides" }];
    const chat = [{ sender: "Jo", space: "Direct message", gist: "Lunch?", link: "https://chat.google.com/dm/x" }];
    const h = html(<BriefView brief={{ ...BRIEF, mail, chat }} />);
    expect(h).toMatch(/href="https:\/\/mail\.google\.com\/mail\/u\/0\/#all\/t1"[^>]*title="Open in Gmail">Alex</);
    expect(h).toMatch(/href="https:\/\/chat\.google\.com\/dm\/x"[^>]*title="Open in Google Chat">Jo</);
    expect(h).toContain("<strong>Sam</strong>");
    expect(h).toMatch(/#inbox"[^>]*>Open in Gmail</);
  });

  it("folds mail and chat into rows that name who is waiting, and keeps empty ones as rows that don't open", () => {
    const mail = [{ sender: "Alex", gist: "Contract" }, { sender: "Sam", gist: "Slides" }, { sender: "Alex", gist: "Invoice" }];
    const h = html(<BriefView brief={{ ...BRIEF, mail, chat: [] }} now={MORNING} />);
    expect(h).toContain('<div class="fold-group"><details class="brief-section fold-section"><summary>');
    expect(h).toMatch(/fold-preview">Alex, Sam</);
    expect(h).toMatch(/brief-count">3</);
    expect(h).toContain('<section class="brief-section fold-static" data-state="empty">');
    expect(h).not.toContain("<details open");
    const failed = html(<BriefView brief={{ ...BRIEF, mail, sourceErrors: ["mail"] }} now={MORNING} />);
    expect(failed).toContain('data-state="failed"');
    expect(failed).not.toMatch(/fold-preview">Alex/);
  });

  it("folds the calendar into the same group, closed, previewing what comes next", () => {
    const h = html(<BriefView brief={BRIEF} now={MORNING} />);
    expect(h).toMatch(/<div class="fold-group"><details class="brief-section fold-section"><summary><h3>.*?Today<span class="fold-preview">Next 09:00 Standup<\/span><span class="brief-count">4</);
    expect(h).not.toContain("<details open");
    const empty = html(<BriefView brief={{ ...BRIEF, events: [], firstFreeBlock: null }} now={MORNING} />);
    expect(empty).toMatch(/fold-static" data-state="empty"><h3>.*?Today<p class="brief-empty">Nothing on the calendar today\.</);
    expect(empty).not.toContain("No free block");
    const failed = html(<BriefView brief={{ ...BRIEF, sourceErrors: ["calendar"] }} now={MORNING} />);
    expect(failed).toMatch(/data-state="failed"><h3>.*?Today<p class="brief-empty failed">Calendar could not be read\.</);
  });

  it("starts the sources open on a wide window and folded on a phone, leaving empty ones as plain rows", () => {
    const chat = [{ sender: "Jo", space: "Direct message", gist: "Lunch?" }];
    const opened = (h: string) => h.match(/<details class="brief-section fold-section" open="">/g)?.length ?? 0;
    expect(opened(html(<BriefView brief={{ ...BRIEF, chat }} now={MORNING} wide />))).toBe(3);
    expect(opened(html(<BriefView brief={{ ...BRIEF, chat }} now={MORNING} />))).toBe(0);
    const wideEmpty = html(<BriefView brief={BRIEF} now={MORNING} wide />);
    expect(opened(wideEmpty)).toBe(2);
    expect(wideEmpty).toContain('<section class="brief-section fold-static" data-state="empty">');
    // The all-day line inside the calendar stays folded: closed, it already names the events.
    expect(wideEmpty).toContain('<details class="all-day"><summary>');
  });

  it("previews the event under way or next to come, then the free block, then the all-day events", () => {
    expect(calendarPreview(BRIEF, MORNING)).toBe("Next 09:00 Standup");
    expect(calendarPreview(BRIEF, at("09:40"))).toBe("Now Dentist");
    expect(calendarPreview(BRIEF, at("08:30"))).toBe("Next 09:00 Standup");
    // Only the declined lunch talk is left, so the free block leads; an older brief starts from its first event.
    expect(calendarPreview(BRIEF, at("10:30"))).toBe("Free until 12:00");
    expect(calendarPreview(BRIEF, at("10:30") + 86_400_000)).toBe("Next 09:00 Standup");
    const allDayOnly = { ...BRIEF, events: BRIEF.events.slice(0, 1), firstFreeBlock: null };
    expect(calendarPreview(allDayOnly, MORNING)).toBe("Holiday");
  });

  it("renders every section, events in order, conflicts marked", () => {
    const out = html(<BriefView brief={BRIEF} now={MORNING} />);
    const s = text(<BriefView brief={BRIEF} now={MORNING} />);
    expect(s).toContain("Monday 28 December");
    expect(s).not.toContain("07:00"); // no "written at" line under the date
    expect(s.indexOf("All day Holiday")).toBeLessThan(s.indexOf("09:00 to 09:30"));
    expect(s.indexOf("Standup")).toBeLessThan(s.indexOf("Dentist"));
    expect(s.indexOf("Dentist")).toBeLessThan(s.indexOf("Free until 12:00"));
    expect(s.indexOf("Free until 12:00")).toBeLessThan(s.indexOf("Lunch talk"));
    expect(out.match(/data-state="conflict"/g)).toHaveLength(2);
    // The conflicts page shows today only, so badges link there on the brief's own day.
    expect(html(<BriefView brief={BRIEF} now={Date.parse(t("08:00"))} />)).toContain('<a class="badge" href="/conflicts"');
    expect(html(<BriefView brief={BRIEF} now={Date.parse(t("08:00")) + 86_400_000} />)).not.toContain('href="/conflicts"');
    expect(s).toContain("30 min");
    expect(s).toContain("2 h · your first free block");
    expect(s).toContain("declined");
    expect(s).toContain("AlexWants the review moved to Thursday");
    expect(s).toContain("Nothing waiting."); // empty chat section is shown, not omitted
    expect(s.indexOf("Reply to Alex before standup.")).toBeLessThan(s.indexOf("Today"));
  });

  it("folds all-day events into one closed row that previews the accepted ones", () => {
    const day = (id: string, title: string, declined = false) => ({ ...event(id, title, "00:00", "00:00"), start: "2026-12-28", end: "2026-12-29", allDay: true, declined });
    const brief = { ...BRIEF, events: [day("h", "Holiday"), day("o", "Office closed"), day("k", "Koen away", true), ...BRIEF.events.slice(1)] };
    const out = html(<BriefView brief={brief} now={MORNING} />);
    expect(out).toContain('<details class="all-day"><summary>');
    expect(out).toMatch(/all-day-count">3</);
    expect(out).toMatch(/all-day-preview">Holiday · Office closed</);
    expect(out.match(/<li data-state="declined">/g)).toHaveLength(1);
  });

  it("dims finished events and shows events that cross midnight", () => {
    const late = { ...BRIEF, events: [...BRIEF.events, event("n", "Night shift", "22:00", "23:00", { end: "2026-12-29T02:00:00+01:00" })] };
    const out = html(<BriefView brief={late} now={at("09:40")} />);
    expect(out.match(/data-state="past"/g)).toHaveLength(1); // the finished standup, though it clashed
    expect(out.match(/data-state="conflict"/g)).toHaveLength(1);
    expect(text(<BriefView brief={late} now={MORNING} />)).toContain("22:00 to tomorrow");
  });

  it("says when there is nothing important, no free block, or a source failed", () => {
    const s = text(<BriefView brief={{ ...BRIEF, mail: [], firstFreeBlock: null, sourceErrors: ["chat"] }} now={MORNING} />);
    expect(s).toContain("Nothing important.");
    expect(s).toContain("No free block of an hour today.");
    expect(s).toContain("Google Chat could not be read.");
  });

  it("renders a stored brief message and survives a corrupt one", () => {
    const m = { id: 1, threadId: "t", role: "brief" as const, content: JSON.stringify(BRIEF), createdAt: 0 };
    expect(text(<MessageView m={m} />)).toContain("Pick up first");
    expect(text(<MessageView m={{ ...m, content: "{" }} />)).toContain("could not be displayed");
  });
});

describe("ConflictList", () => {
  const pair: ConflictPair = {
    pairKey: "a|b",
    a: { id: "a", title: "Standup", start: t("09:00"), end: t("09:30") },
    b: { id: "b", title: "Dentist", start: t("09:15"), end: t("10:00") },
  };
  it("lists overlapping events with their times", () => {
    const s = text(<ConflictList conflicts={[pair]} />);
    expect(s).toContain("09:00–09:30 Standup");
    expect(s).toContain("09:15–10:00 Dentist");
  });
  it("links events that have a calendar link", () => {
    const linked = html(<ConflictList conflicts={[{ ...pair, a: { ...pair.a, link: "https://www.google.com/calendar/event?eid=a" } }]} />);
    expect(linked.match(/class="app-link"/g)).toHaveLength(1);
  });
  it("says when there are none", () => {
    expect(text(<ConflictList conflicts={[]} />)).toBe("No overlapping events today.");
  });
});

describe("DeviceList", () => {
  const props = { devices: [], thisDevice: null, onRetry: () => {}, onRemove: () => {} };
  it("explains a failed load in plain words with a retry, not a raw error or an empty list", () => {
    const out = html(<DeviceList {...props} loadFailed />);
    expect(text(<DeviceList {...props} loadFailed />)).toBe(`${FAILURES.load}Try again`.replace(/'/g, "&#x27;"));
    expect(out).toContain('role="alert"');
    expect(out).not.toContain("No devices");
  });
  it("says when no devices are registered", () => {
    expect(text(<DeviceList {...props} loadFailed={false} />)).toBe("No devices receive notifications.");
  });
  it("keeps every failure message free of HTTP codes and server wording", () => {
    for (const m of Object.values(FAILURES)) expect(m).not.toMatch(/HTTP|\d{3}|not found|error/i);
  });
});

const task = (id: string, title: string, extra: Partial<BriefTask> = {}): BriefTask => ({ id, title, dueDate: null, priority: null, done: false, ...extra });
const TASKS: BriefTasks = {
  items: [
    task("t1", "Send invoice", { dueDate: "2026-12-24" }),
    task("t2", "Review contract", { dueDate: "2026-12-28", priority: "high" }),
    task("t3", "Book venue", { priority: "urgent" }),
    task("t4", "Call plumber", { dueDate: "2026-12-28", done: true }),
  ],
  more: 0,
};
const WITH_TASKS: Brief = { ...BRIEF, tasks: TASKS };

describe("tasks in the brief", () => {
  it("folds into a row after chat that counts the open tasks and previews why they're there", () => {
    const h = html(<BriefView brief={WITH_TASKS} now={MORNING} />);
    expect(h.indexOf(">Chat<")).toBeLessThan(h.indexOf(">Tasks<"));
    expect(h).toMatch(/Tasks<span class="fold-preview">1 overdue · 1 today · 1 high priority<\/span><span class="brief-count">3</);
    expect(tasksPreview({ ...TASKS, more: 4 }, BRIEF.date)).toBe("1 overdue · 1 today · 1 high priority · 4 more");
    expect(tasksPreview({ items: [task("d", "Done", { dueDate: BRIEF.date, done: true })], more: 0 }, BRIEF.date)).toBe("All done");
  });

  it("opens each task in steward, marks the finished ones and links to the Tasks page", () => {
    const h = html(<BriefView brief={WITH_TASKS} now={MORNING} wide />);
    expect(h).toContain('<a class="app-link" href="/tasks?task=t2">Review contract</a>');
    expect(h).toMatch(/<li data-state="done"><a class="app-link" href="\/tasks\?task=t4">Call plumber<\/a><span class="brief-task-meta"><span class="sr-only">done, <\/span><span>Today</);
    expect(h).toMatch(/href="\/tasks\?task=t1">Send invoice<\/a><span class="brief-task-meta"><span class="overdue">Overdue, Thu 24 Dec</);
    expect(h).toContain('<span class="badge soft">urgent</span>');
    expect(h).toMatch(/<p class="fold-open-app"><a href="\/tasks">Open Tasks<\/a><\/p><\/details><\/div>/);
    expect(h).not.toContain("and 0 more");
    const more = html(<BriefView brief={{ ...BRIEF, tasks: { ...TASKS, more: 4 } }} now={MORNING} />);
    expect(more).toContain('<a href="/tasks">and 4 more</a>');
    expect(more).toMatch(/brief-count">7</);
  });

  it("starts open on a wide window and folded on a phone", () => {
    const opened = (h: string) => /<details class="brief-section fold-section" open=""><summary><h3><span class="brief-section-icon" data-tone="violet">/.test(h);
    expect(opened(html(<BriefView brief={WITH_TASKS} now={MORNING} wide />))).toBe(true);
    expect(opened(html(<BriefView brief={WITH_TASKS} now={MORNING} />))).toBe(false);
  });

  it("says nothing is due when no task qualifies, and has no row on a brief stored before tasks", () => {
    const empty = html(<BriefView brief={{ ...BRIEF, tasks: { items: [], more: 0 } }} now={MORNING} />);
    expect(empty).toMatch(/fold-static" data-state="empty"><h3>.*?Tasks<p class="brief-empty">Nothing due today\.</);
    expect(html(<BriefView brief={BRIEF} now={MORNING} />)).not.toContain(">Tasks<");
    // Even a live list doesn't add the row to a brief that was stored without one.
    expect(html(<BriefView brief={BRIEF} now={MORNING} live={TASKS} />)).not.toContain(">Tasks<");
  });

  it("shows the live list in place of the stored one", () => {
    const live = { items: [task("t9", "New today", { dueDate: BRIEF.date })], more: 0 };
    const h = html(<BriefView brief={WITH_TASKS} now={MORNING} live={live} wide />);
    expect(h).toContain("New today");
    expect(h).not.toContain("Send invoice");
  });

  it("loads the current tasks only for today's brief, and keeps the stored ones if that fails or the day has moved on", async () => {
    const fresh = { items: [task("t9", "New today")], more: 2 };
    const calls: string[] = [];
    const load = (date: string, fail = false) => async () => {
      calls.push(date);
      if (fail) throw new Error("unavailable");
      return { date, ...fresh };
    };
    expect(await loadLiveTasks(WITH_TASKS, at("10:00"), load(BRIEF.date))).toEqual(fresh);
    expect(await loadLiveTasks(WITH_TASKS, at("10:00") + 86_400_000, load("2026-12-29"))).toBeNull();
    expect(calls).toEqual([BRIEF.date]); // an earlier brief never asks
    expect(await loadLiveTasks(BRIEF, at("10:00"), load(BRIEF.date))).toBeNull(); // stored without tasks: doesn't ask either
    expect(calls).toHaveLength(1);
    expect(await loadLiveTasks(WITH_TASKS, at("10:00"), load(BRIEF.date, true))).toBeNull();
    expect(await loadLiveTasks(WITH_TASKS, at("23:59"), load("2026-12-29"))).toBeNull(); // the server is past midnight
  });

  it("marks planned time as a task and opens the task instead of the calendar event", () => {
    const planned = { ...event("p", "Write report", "14:00", "15:00"), link: "https://www.google.com/calendar/event?eid=p", taskId: "t7" };
    const h = html(<BriefView brief={{ ...BRIEF, events: [...BRIEF.events, planned] }} now={MORNING} />);
    expect(h).toContain('<a class="app-link" href="/tasks?task=t7" title="Open the task">Write report</a>');
    expect(h).not.toContain("eid=p");
    expect(h).toMatch(/1 h<span class="badge soft">task<\/span>/);
    expect(h.match(/badge soft">task</g)).toHaveLength(1);
  });
});
