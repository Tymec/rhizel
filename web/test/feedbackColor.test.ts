import { afterEach, describe, expect, it } from "vitest";
import { CANDIDATES, contrast, pickMarkColors, themeMarkColors } from "../src/feedback/markColor";

const minC = (c: string, bg: string, ac: string) => Math.min(contrast(c, bg), contrast(c, ac));

describe("contrast", () => {
  it("black on white is 21", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
  });
});

describe("pickMarkColors", () => {
  it.each([
    ["dark", "#0f1210", "#7dbb98", "#ffffff"],
    ["light", "#f3f5f1", "#2f6b4f", "#161a17"],
  ])("%s theme", (_n, bg, ac, outline) => {
    const { stroke, outline: o } = pickMarkColors(bg, ac);
    expect(CANDIDATES).toContain(stroke);
    expect(o).toBe(outline);
    for (const c of CANDIDATES) expect(minC(stroke, bg, ac)).toBeGreaterThanOrEqual(minC(c, bg, ac));
  });
});

describe("themeMarkColors", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--bg");
    document.documentElement.style.removeProperty("--accent");
  });
  it("reads the css variables, trimmed", () => {
    document.documentElement.style.setProperty("--bg", " #f3f5f1 ");
    document.documentElement.style.setProperty("--accent", "#2f6b4f");
    expect(themeMarkColors()).toEqual(pickMarkColors("#f3f5f1", "#2f6b4f"));
  });
  it("falls back to dark for non-hex values", () => {
    document.documentElement.style.setProperty("--bg", "rebeccapurple");
    expect(themeMarkColors()).toEqual(pickMarkColors("#0f1210", "#7dbb98"));
  });
  it("falls back to dark when only --accent is invalid", () => {
    document.documentElement.style.setProperty("--bg", "#f3f5f1");
    document.documentElement.style.setProperty("--accent", "teal");
    expect(themeMarkColors()).toEqual(pickMarkColors("#0f1210", "#7dbb98"));
  });
});
