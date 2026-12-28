import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as icons from "./icons.js";

describe("icons", () => {
  it("renders every icon as a decorative inline svg", () => {
    const comps = Object.entries(icons).filter(([name]) => name.endsWith("Icon"));
    expect(comps.length).toBeGreaterThanOrEqual(12);
    for (const [, C] of comps) {
      const html = renderToStaticMarkup((C as () => React.ReactElement)());
      expect(html).toMatch(/^<svg class="icon"[^>]*aria-hidden="true"/);
      expect(html).not.toMatch(/https?:/);
    }
  });

  it("maps tool icon keys, with a fallback for unknown keys", () => {
    const html = (icon: string) => renderToStaticMarkup(<icons.ToolGlyph icon={icon} />);
    expect(html("calendar")).toBe(renderToStaticMarkup(<icons.CalendarIcon />));
    expect(html("mail")).toBe(renderToStaticMarkup(<icons.MailIcon />));
    expect(html("chat")).toBe(renderToStaticMarkup(<icons.ChatIcon />));
    expect(html("whatever")).toBe(renderToStaticMarkup(<icons.WrenchIcon />));
  });
});
