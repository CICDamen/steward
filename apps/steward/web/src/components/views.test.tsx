import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Brief, ConflictPair } from "../types.js";
import { BriefView } from "./BriefView.js";
import { ConflictList } from "./ConflictList.js";
import { MessageView } from "./MessageView.js";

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

describe("BriefView", () => {
  it("renders every section, events in order, conflicts marked", () => {
    const out = html(<BriefView brief={BRIEF} />);
    const s = text(<BriefView brief={BRIEF} />);
    expect(s).toContain("Morning brief · 2026-12-28");
    expect(s.indexOf("all day")).toBeLessThan(s.indexOf("09:00–09:30"));
    expect(s.indexOf("Standup")).toBeLessThan(s.indexOf("Dentist"));
    expect(out.match(/class="conflict"/g)).toHaveLength(2);
    expect(s).toContain("declined");
    expect(s).toContain("First free block: 10:00–12:00 (120 min)");
    expect(s).toContain("Alex: Wants the review moved to Thursday");
    expect(s).toContain("Nothing waiting."); // empty chat section is shown, not omitted
    expect(s).toContain("Reply to Alex before standup.");
  });

  it("says when there is nothing important, no free block, or a source failed", () => {
    const s = text(<BriefView brief={{ ...BRIEF, mail: [], firstFreeBlock: null, sourceErrors: ["chat"] }} />);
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
  it("says when there are none", () => {
    expect(text(<ConflictList conflicts={[]} />)).toBe("No overlapping events today.");
  });
});
