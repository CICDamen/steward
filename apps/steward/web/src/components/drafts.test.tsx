import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { draftRoute } from "../App.js";
import type { DraftItem, DraftRun, DraftRunRow, DraftsLatest, StyleMemory } from "../types.js";
import {
  CHAT_PROBLEMS,
  DraftSummary,
  DraftsNote,
  DraftsPageView,
  DraftsToolbar,
  EarlierRuns,
  GONE_DRAFTS,
  RUN_FAILURES,
  SkippedFold,
  draftsSubtitle,
  runCounts,
  runDate,
  runTime,
  senderName,
} from "./DraftsView.js";
import { DraftsTabs } from "./DraftsTabs.js";
import { type StyleActions, StyleMemoryView } from "./StyleMemory.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (el: React.ReactElement) =>
  html(el)
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

const item = (id: number, outcome: DraftItem["outcome"], sender: string, subject: string, reason: string): DraftItem => ({
  id,
  channel: "mail",
  threadId: `t${id}`,
  sender,
  subject,
  receivedAt: "2026-12-29T11:00:00+01:00",
  outcome,
  reason,
  link: outcome === "skipped" ? null : `https://mail.google.com/mail/u/0/#drafts?compose=dm-${id}`,
  body: outcome === "skipped" ? null : "Friday works.",
  sentState: null,
});

const RUN: DraftRun = {
  id: "r1",
  trigger: "schedule",
  startedAt: Date.parse("2026-12-29T12:30:00+01:00"),
  finishedAt: Date.parse("2026-12-29T12:32:00+01:00"),
  status: "ok",
  error: null,
  chat: null,
  items: [
    item(1, "created", "Ana Silva <ana@example.com>", "Can you confirm Friday?", "confirms Friday"),
    item(2, "replaced", "bob@example.com", "Budget", "answers the budget question"),
    item(3, "skipped", "Bob <bob@example.com>", "Deck", "asks Anna, not you"),
    item(4, "skipped", "News <news@example.com>", "Weekly update", "informational, no request"),
    item(5, "skipped", "Cy <cy@example.com>", "Lunch", "cap reached"),
  ],
};

describe("run summary", () => {
  it("lists two drafts with sender, subject, Gmail link and a feedback box, and three skips with reasons", () => {
    const out = html(<DraftSummary run={RUN} onFeedback={async () => {}} />);
    const t = text(<DraftSummary run={RUN} />);
    expect(out.match(/class="draft"/g)).toHaveLength(2);
    expect(out.match(/aria-label|<label/g)?.length).toBeGreaterThanOrEqual(2);
    expect(out.match(/Feedback on this draft/g)).toHaveLength(2);
    expect(out).toContain('href="https://mail.google.com/mail/u/0/#drafts?compose=dm-1"');
    expect(out).toContain('target="_blank"');
    expect(t).toContain("Ana Silva");
    expect(t).toContain("Can you confirm Friday?");
    expect(t).toContain("updated");
    const skips = text(<SkippedFold run={RUN} />);
    for (const reason of ["asks Anna, not you", "informational, no request", "cap reached"]) expect(skips).toContain(reason);
    expect(t).not.toContain("ana@example.com");
    expect(t).not.toContain("steward never sends");
    // The skips sit in a card that starts folded.
    expect(html(<SkippedFold run={RUN} />)).toMatch(/^<details class="brief-section fold-section"><summary>/);
    expect(html(<SkippedFold run={{ ...RUN, items: RUN.items.slice(0, 2) }} />)).toBe("");
  });

  it("says in one line that nothing needed a reply, instead of showing empty cards with zero counts", () => {
    for (const chat of [null, "ok"] as const) {
      const empty: DraftRun = { ...RUN, chat, items: RUN.items.filter((i) => i.outcome === "skipped") };
      const out = html(<DraftSummary run={empty} />);
      expect(text(<DraftSummary run={empty} />)).toBe("Nothing needed a reply in this run.");
      expect(out).not.toContain("brief-count");
    }
    // Only the card with something in it shows.
    const chat: DraftItem = { ...item(9, "created", "Jo", "Direct message", "agrees"), channel: "chat", link: null, body: "Will do." };
    const onlyChat = text(<DraftSummary run={{ ...RUN, chat: "ok", items: [chat] }} />);
    expect(onlyChat).toContain("Replies for Google Chat");
    expect(onlyChat).not.toContain("Drafts in Gmail");
  });

  it("shows Chat replies to copy, with a link to the conversation, apart from the Gmail drafts", () => {
    const chat: DraftItem = { ...item(9, "created", "Jo", "Direct message", "agrees"), channel: "chat", link: "https://chat.google.com/dm/a", body: "Will do." };
    const out = html(<DraftSummary run={{ ...RUN, chat: "ok", items: [...RUN.items, chat] }} />);
    expect(out).toContain("Will do.");
    expect(out).toMatch(/<button type="button">Copy<\/button><a class="button secondary" href="https:\/\/chat\.google\.com\/dm\/a"/);
    expect(out.match(/Open draft in Gmail/g)).toHaveLength(2);
    expect(text(<DraftSummary run={{ ...RUN, chat: "unreadable" }} />)).toContain(CHAT_PROBLEMS.unreadable);
    expect(text(<DraftSummary run={RUN} />)).not.toContain("Replies for Google Chat");
  });

  it("says mail could not be read when the run failed that way", () => {
    const failed: DraftRun = { ...RUN, status: "failed", error: "mail_unreadable", items: [] };
    const t = text(<DraftSummary run={failed} />);
    expect(t).toContain(RUN_FAILURES.mail_unreadable);
    expect(t).toContain("No drafts in this run.");
    expect(html(<DraftSummary run={failed} />)).toContain('role="alert"');
  });

  it("offers Run now, says when a run is in progress, and offers nothing when drafting is off", () => {
    const noop = () => {};
    const on: DraftsLatest = { enabled: true, running: false, run: null, nextRunAt: null };
    expect(text(<DraftsToolbar latest={on} starting={false} onRunNow={noop} />)).toBe("Run now");
    const busy = text(<DraftsToolbar latest={{ ...on, running: true }} starting={false} onRunNow={noop} />);
    expect(busy).toBe("Running…");
    expect(html(<DraftsToolbar latest={{ ...on, enabled: false }} starting={false} onRunNow={noop} />)).toBe("");
  });

  it("says under the title when the last run was and when the next one starts", () => {
    const next = Date.parse("2027-01-04T08:30:00+01:00");
    const latest: DraftsLatest = { enabled: true, running: false, run: RUN, nextRunAt: next };
    expect(draftsSubtitle(latest, RUN, false)).toBe(`Last run ${runTime(RUN.startedAt)} · next ${runTime(next)}`);
    expect(draftsSubtitle(latest, { ...RUN, trigger: "manual" }, false)).toBe(`Run by you ${runTime(RUN.startedAt)} · next ${runTime(next)}`);
    expect(draftsSubtitle({ ...latest, run: null }, null, false)).toBe(`Next run ${runTime(next)}`);
    expect(draftsSubtitle({ ...latest, enabled: false, nextRunAt: null }, RUN, false)).toBe(`Last run ${runTime(RUN.startedAt)} · drafting is off`);
    // An earlier run carries its date, and the next run belongs with the latest.
    expect(draftsSubtitle(latest, RUN, true)).toBe(`Scheduled run, ${runDate(RUN.startedAt)}`);
    expect(draftsSubtitle(null, null, false)).toBe("");
  });

  it("shows a sender's name without the address", () => {
    expect(senderName('"Silva, Ana" <ana@example.com>')).toBe("Silva, Ana");
    expect(senderName("bob@example.com")).toBe("bob@example.com");
    expect(senderName("")).toBe("Unknown sender");
  });

  it("opens the latest summary from the drafts_ready notification's link", () => {
    // The gateway's drafts_ready template links to /drafts/latest.
    expect(draftRoute("/drafts/latest")).toEqual({});
    expect(draftRoute("/drafts/0b7e-11")).toEqual({ runId: "0b7e-11" });
    expect(draftRoute("/draftsx")).toBeNull();
  });
});

describe("earlier runs", () => {
  const row = (id: string, at: string, over: Partial<DraftRunRow> = {}): DraftRunRow => ({
    id,
    trigger: "schedule",
    startedAt: Date.parse(at),
    status: "ok",
    error: null,
    chat: "ok",
    mail: 1,
    chats: 2,
    skipped: 3,
    ...over,
  });
  const RUNS = [
    row("r1", "2026-12-29T12:30:00+01:00"),
    row("r0", "2026-12-29T08:30:00+01:00", { trigger: "manual", status: "failed", error: "mail_unreadable", mail: 0, chats: 0, skipped: 0 }),
  ];
  const LATEST: DraftsLatest = { enabled: true, running: false, run: RUN, nextRunAt: null };
  const page = (props: Partial<React.ComponentProps<typeof DraftsPageView>>) => (
    <DraftsPageView latest={LATEST} run={RUN} runs={RUNS} missing={false} err={null} starting={false} onRunNow={() => {}} {...props} />
  );

  it("lists the earlier runs under the latest summary, each linking to its own summary", () => {
    const out = html(page({}));
    const t = text(page({}));
    expect(t).toContain("Earlier runs");
    // The latest run is the summary on screen, so only 08:30 is listed.
    expect(out).toContain('href="/drafts/r0"');
    expect(out).not.toContain('href="/drafts/r1"');
    expect(t).toContain(`Run by you · ${runDate(RUNS[1]!.startedAt)}`);
    expect(t).toContain("Failed");
    expect(t).not.toContain("Back to latest run");
    expect(out).toMatch(/<details class="brief-section fold-section"><summary><h3>.*Earlier runs/);
  });

  it("puts the title, the line under it and Run now in one row, and Skipped and Earlier runs in one card below", () => {
    const out = html(page({}));
    expect(out).toMatch(/<div class="drafts-head">.*Reply drafts.*Last run.*How drafts work.*Run now<\/button><\/div>/);
    const group = /<div class="fold-group">(.*)<\/div><\/div>$/.exec(out)?.[1] ?? "";
    expect(group.indexOf("Skipped")).toBeGreaterThan(-1);
    expect(group.indexOf("Skipped")).toBeLessThan(group.indexOf("Earlier runs"));
  });

  it("folds the note on how drafts work behind an info button beside the line under the title", () => {
    const out = html(page({}));
    expect(out.indexOf("Last run")).toBeLessThan(out.indexOf('aria-label="How drafts work"'));
    expect(out.indexOf('aria-label="How drafts work"')).toBeLessThan(out.indexOf("Drafts in Gmail"));
    expect(out).toMatch(/<button type="button" class="icon-btn info-btn" aria-label="How drafts work"[^>]*aria-expanded="false"/);
    expect(out).toMatch(/<p id="[^"]+" class="muted small" hidden="">steward never sends/);
    const open = html(<DraftsNote open />);
    expect(open).toContain('aria-expanded="true"');
    expect(open).not.toContain('hidden=""');
    expect(open).toContain('href="/style"');
  });

  it("counts Gmail drafts, Chat replies and skips, leaving Chat out when the run didn't read it", () => {
    expect(runCounts(RUNS[0]!)).toBe("1 Gmail · 2 Chat · 3 skipped");
    expect(runCounts({ ...RUNS[0]!, chat: null })).toBe("1 Gmail · 3 skipped");
  });

  it("shows no list when only one run has finished", () => {
    expect(html(<EarlierRuns runs={[RUNS[0]!]} current="r1" latestId="r1" />)).toBe("");
    expect(text(page({ runs: [RUNS[0]!] }))).not.toContain("Earlier runs");
  });

  it("on an earlier run, dates the summary, offers the way back and marks the run on screen", () => {
    const morning: DraftRun = { ...RUN, id: "r0", trigger: "manual", startedAt: RUNS[1]!.startedAt };
    const out = html(page({ run: morning }));
    const t = text(page({ run: morning }));
    expect(out).toContain('href="/drafts/latest"');
    expect(t).toContain("Back to latest run");
    expect(t).toContain(`Run by you, ${runDate(RUNS[1]!.startedAt)}`);
    expect(out).toContain('href="/drafts/r1"');
    expect(out).not.toContain('href="/drafts/r0"');
    expect(out).toMatch(/<span class="run-row" aria-current="page">.*Showing/);
    // Feedback and Copy work the same on an earlier run.
    expect(html(page({ run: morning, onFeedback: async () => {} }))).toContain("Feedback on this draft");
  });

  it("says a run that doesn't exist could not be found, and offers the latest", () => {
    const t = text(page({ run: null, missing: true }));
    expect(t).toContain("This run could not be found.");
    expect(t).toContain("Back to latest run");
  });

  it("says when a Gmail draft was sent or replaced, and links to the conversation instead of the gone draft", () => {
    for (const state of ["accepted", "edited", "superseded"] as const) {
      const sent: DraftRun = { ...RUN, items: [{ ...RUN.items[0]!, sentState: state }] };
      const out = html(<DraftSummary run={sent} />);
      expect(text(<DraftSummary run={sent} />)).toContain(GONE_DRAFTS[state]);
      expect(out).toContain('href="https://mail.google.com/mail/u/0/#all/t1"');
      expect(out).toContain("Open conversation in Gmail");
      expect(out).not.toContain("compose=dm-1");
    }
    for (const state of [null, "expired"] as const) {
      const waiting = html(<DraftSummary run={{ ...RUN, items: [{ ...RUN.items[0]!, sentState: state }] }} />);
      expect(waiting).toContain("Open draft in Gmail");
      expect(waiting).toContain("compose=dm-1");
    }
  });
});

describe("style memory screen", () => {
  const actions: StyleActions = {
    addRule: async () => {},
    updateRule: async () => {},
    deleteRule: async () => {},
    deleteExample: async () => {},
    accept: async () => {},
    reject: async () => {},
  };
  const MEMORY: StyleMemory = {
    rules: [
      { id: 1, text: "Sign off with 'Cheers'", source: "proposal", draftItemId: 3, createdAt: 0, updatedAt: 0 },
      { id: 2, text: "too formal, drop the greeting", source: "feedback", draftItemId: 1, createdAt: 0, updatedAt: 0 },
    ],
    examples: [{ id: 7, draftItemId: 1, draft: "Best regards,\nCasper", sent: "Cheers,\nCasper", createdAt: 0 }],
    proposals: [{ id: 9, text: "Keep replies under five sentences", status: "pending", createdAt: 0 }],
  };

  it("lists proposals with accept, edit-then-accept and reject; rules with edit and delete; examples with delete", () => {
    const t = text(<StyleMemoryView memory={MEMORY} actions={actions} />);
    expect(t).toContain("Keep replies under five sentences");
    expect(t).toMatch(/AcceptEdit, then acceptReject/);
    expect(t).toContain("Not used until you accept them");
    expect(t).toContain("Sign off with 'Cheers'");
    expect(t).toContain("from your feedback on a draft");
    expect(t).toContain("proposal you accepted");
    expect(t.match(/EditDelete/g)).toHaveLength(2);
    expect(t).toContain("Best regards,\nCasper");
    expect(t).toContain("Delete example");
    expect(html(<StyleMemoryView memory={MEMORY} actions={actions} />)).toContain('aria-label="Add rule"');
  });

  it("hides the proposals section when nothing is pending, and explains empty lists", () => {
    const t = text(<StyleMemoryView memory={{ rules: [], examples: [], proposals: [] }} actions={actions} />);
    expect(t).not.toContain("Proposed rules");
    expect(t).toContain("No rules yet");
    expect(t).toContain("No examples yet");
  });
});

describe("drafts tabs", () => {
  it("marks the open tab and counts proposed rules", () => {
    const h = html(<DraftsTabs current="drafts" pending={1} />);
    expect(h).toMatch(/href="\/drafts\/latest" aria-current="page"/);
    expect(h).toContain('aria-label="Writing style, 1 proposed rule"');
    expect(html(<DraftsTabs current="style" pending={0} />)).toMatch(/href="\/style" aria-current="page">Writing style<\/a>/);
  });
});
