import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Select, type SelectOption, listKey, typeAhead } from "./Select.js";

const options: SelectOption[] = [
  ["", "None"],
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["urgent", "Urgent"],
];

describe("select keys", () => {
  it("open the list on the chosen option, or at either end", () => {
    for (const key of ["ArrowDown", "ArrowUp", "Enter", " "]) expect(listKey(key, false, false, 2, 5)).toEqual({ open: true, active: 2, choose: false });
    expect(listKey("Home", false, false, 2, 5)).toEqual({ open: true, active: 0, choose: false });
    expect(listKey("End", false, false, 2, 5)).toEqual({ open: true, active: 4, choose: false });
    expect(listKey("Escape", false, false, 2, 5)).toBeNull();
    expect(listKey("Tab", false, false, 2, 5)).toBeNull();
  });

  it("move within the open list without running off either end", () => {
    expect(listKey("ArrowDown", false, true, 4, 5)).toEqual({ open: true, active: 4, choose: false });
    expect(listKey("ArrowUp", false, true, 0, 5)).toEqual({ open: true, active: 0, choose: false });
    expect(listKey("PageDown", false, true, 1, 5)).toEqual({ open: true, active: 4, choose: false });
    expect(listKey("PageUp", false, true, 3, 5)).toEqual({ open: true, active: 0, choose: false });
  });

  it("choose with Enter, Space or Alt+Up, and close without choosing on Escape or Tab", () => {
    expect(listKey("Enter", false, true, 3, 5)).toEqual({ open: false, active: 3, choose: true });
    expect(listKey(" ", false, true, 3, 5)).toEqual({ open: false, active: 3, choose: true });
    expect(listKey("ArrowUp", true, true, 3, 5)).toEqual({ open: false, active: 3, choose: true });
    expect(listKey("Escape", false, true, 3, 5)).toEqual({ open: false, active: 3, choose: false });
    expect(listKey("Tab", false, true, 3, 5)).toEqual({ open: false, active: 3, choose: false });
  });
});

describe("select type-ahead", () => {
  it("finds the next option starting with what was typed, wrapping round", () => {
    expect(typeAhead(options, "h", 0)).toBe(3);
    expect(typeAhead(options, "m", 4)).toBe(2);
    expect(typeAhead(options, "U", 0)).toBe(4);
    expect(typeAhead(options, "lo", 0)).toBe(1);
    expect(typeAhead(options, "x", 0)).toBe(-1);
  });
});

describe("select", () => {
  it("is a closed combobox showing the chosen option's name", () => {
    const h = renderToStaticMarkup(<Select label="Priority" value="high" options={options} onChange={() => {}} />);
    expect(h).toMatch(/^<button type="button" role="combobox" class="select-field" aria-label="Priority" aria-haspopup="listbox" aria-expanded="false"/);
    expect(h).toContain('<span class="select-value">High</span>');
    expect(h).not.toContain('role="listbox"');
    expect(h).not.toContain("<select");
  });

  it("shows the first option when the value is not among them", () => {
    expect(renderToStaticMarkup(<Select value="gone" options={options} onChange={() => {}} />)).toContain('<span class="select-value">None</span>');
  });
});
