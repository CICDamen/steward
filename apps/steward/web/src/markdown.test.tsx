import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown.js";

const md = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe("Markdown", () => {
  it("renders a real steward reply: paragraph, bold labels, nested list", () => {
    const reply = [
      "Nothing urgent in mail or chat.",
      "",
      "- **Chat:** There's nothing unread, and no one has @mentioned you.",
      '- **Mail:** Marie replied at 08:41 on "Data for Salling".',
      "- **Calendar:**",
      '  - Berber accepted "Coffee" on Tue 5 Jan at 13:30.',
      '  - Today\'s 14:00 "[Quotes & Orders] Ticket prioritisation" is cancelled.',
    ].join("\n");
    const out = md(reply);
    expect(out).toMatch(/^<p>Nothing urgent in mail or chat\.<\/p><ul>/);
    expect(out).toContain("<li><strong>Chat:</strong> There&#x27;s nothing unread");
    expect(out).toContain("<li><strong>Calendar:</strong><ul><li>Berber accepted");
    expect(out).toContain("[Quotes &amp; Orders] Ticket prioritisation");
    expect(out).not.toContain("**");
    expect(out.match(/<ul>/g)).toHaveLength(2);
  });

  it("renders italics, inline code, numbered lists and headings", () => {
    expect(md("*soon* and `calendar_events`")).toBe("<p><em>soon</em> and <code>calendar_events</code></p>");
    expect(md("1. First\n2. Second")).toBe("<ol><li>First</li><li>Second</li></ol>");
    expect(md("## Today\nFree after 15:00")).toBe('<p class="md-heading"><strong>Today</strong></p><p>Free after 15:00</p>');
  });

  it("keeps single line breaks inside a paragraph and joins wrapped list lines", () => {
    expect(md("Line one\nLine two")).toBe("<p>Line one<br/>Line two</p>");
    expect(md("- a long item\n  that wraps")).toBe("<ul><li>a long item that wraps</li></ul>");
  });

  it("leaves unclosed or stray markers literal, so streaming text does not jump", () => {
    expect(md("- **Chat")).toBe("<ul><li>**Chat</li></ul>");
    expect(md("2 * 3 * 4")).toBe("<p>2 * 3 * 4</p>");
    expect(md("snake_case_name")).toBe("<p>snake_case_name</p>");
  });

  it("links only http(s) URLs and never injects HTML", () => {
    expect(md("[docs](https://example.com/a)")).toBe('<p><a href="https://example.com/a" target="_blank" rel="noopener noreferrer">docs</a></p>');
    expect(md("[x](javascript:alert(1))")).toBe("<p>[x](javascript:alert(1))</p>");
    expect(md("<img src=x onerror=alert(1)>")).toBe("<p>&lt;img src=x onerror=alert(1)&gt;</p>");
  });

  it("renders fenced code verbatim", () => {
    expect(md("```\n**not bold**\n```")).toBe("<pre><code>**not bold**</code></pre>");
  });
});
