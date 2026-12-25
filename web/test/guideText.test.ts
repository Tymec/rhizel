import { describe, expect, it } from "vitest";
import { targetPath } from "../src/components/activityWords";
import { applyTool, withPhoto } from "../src/components/guides/editing";
import { splitIfBlocks } from "../src/components/guides/ifBlocks";

describe("If blocks in a guide", () => {
  it("gathers consecutive If lines with either arrow", () => {
    expect(splitIfBlocks("Water.\n\nIf it droops → water it.\nIf leaves yellow -> feed it.\n\nDone.")).toEqual([
      { type: "text", text: "Water.\n" },
      {
        type: "if",
        lines: [
          { when: "If it droops", answer: "water it." },
          { when: "If leaves yellow", answer: "feed it." },
        ],
      },
      { type: "text", text: "\nDone." },
    ]);
  });

  it("leaves an ordinary sentence and code as text", () => {
    for (const body of ["If in doubt, wait.", "```\nIf a → b\n```"])
      expect(splitIfBlocks(body)).toEqual([{ type: "text", text: body }]);
  });
});

describe("the writing tools", () => {
  it("adds a heading, bold, a list and an If line", () => {
    expect(applyTool("heading", "Water", 2, 2).text).toBe("## Water");
    expect(applyTool("bold", "wet soil", 0, 3).text).toBe("**wet** soil");
    expect(applyTool("list", "a\nb", 0, 3).text).toBe("- a\n- b");
    const made = applyTool("if", "Water.", 6, 6);
    expect(made.text).toBe("Water.\nIf  → ");
    expect(made.start).toBe("Water.\nIf ".length);
  });

  it("puts a photo on its own line", () => {
    const photo = { id: "ph1", caption: "Leaf [1]" } as Parameters<typeof withPhoto>[2];
    expect(withPhoto("One\nTwo", 1, photo).text).toBe("One\n\n![Leaf  1](photo:ph1)\n\nTwo");
  });
});

it("Activity opens a guide", () => {
  expect(targetPath({ type: "guide", id: "g1", label: "Feeding" })).toBe("/guides/g1");
});
