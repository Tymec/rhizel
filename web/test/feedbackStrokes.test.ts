import { describe, expect, it } from "vitest";
import {
  add,
  arrowHead,
  canRedo,
  canUndo,
  drawMarks,
  EMPTY_HISTORY,
  type Mark,
  redo,
  strokeWidth,
  undo,
} from "../src/feedback/strokes";

const m1: Mark = {
  kind: "pen",
  points: [
    { x: 0, y: 0 },
    { x: 5, y: 5 },
    { x: 9, y: 2 },
  ],
};
const m2: Mark = { kind: "arrow", from: { x: 0, y: 0 }, to: { x: 10, y: 0 } };

describe("history", () => {
  it("adds, undoes, redoes", () => {
    let h = add(add(EMPTY_HISTORY, m1), m2);
    expect(h.marks).toHaveLength(2);
    h = undo(h);
    expect(h.marks).toHaveLength(1);
    expect(canRedo(h)).toBe(true);
    h = redo(h);
    expect(h.marks).toHaveLength(2);
    expect(canRedo(h)).toBe(false);
  });
  it("drops the redo tail on add", () => {
    const h = add(undo(add(add(EMPTY_HISTORY, m1), m2)), m1);
    expect(h.undone).toEqual([]);
  });
  it("undo on empty is a no-op", () => {
    expect(undo(EMPTY_HISTORY)).toEqual(EMPTY_HISTORY);
    expect(canUndo(EMPTY_HISTORY)).toBe(false);
    expect(redo(EMPTY_HISTORY)).toEqual(EMPTY_HISTORY);
  });
});

describe("geometry", () => {
  it("strokeWidth scales with the image", () => {
    expect(strokeWidth(390 * 3, 844 * 3)).toBe(10);
    expect(strokeWidth(100, 100)).toBe(4);
  });
  it("arrowHead has its tip at `to` and wings width*4 away", () => {
    const [tip, a, b] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 50 }, 10);
    expect(tip).toEqual({ x: 100, y: 50 });
    for (const w of [a, b]) expect(Math.hypot(w.x - 100, w.y - 50)).toBeCloseTo(40);
  });
});

describe("drawMarks", () => {
  it("draws the outline pass before the colour pass", () => {
    const strokes: string[] = [];
    const ctx = {
      strokeStyle: "",
      fillStyle: "",
      lineWidth: 0,
      lineCap: "",
      lineJoin: "",
      beginPath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      closePath() {},
      fill() {
        strokes.push(this.fillStyle);
      },
      stroke() {
        strokes.push(this.strokeStyle);
      },
    };
    drawMarks(ctx as unknown as CanvasRenderingContext2D, [m1, m2], { stroke: "#ff3b3b", outline: "#ffffff" }, 4);
    const firstColour = strokes.indexOf("#ff3b3b");
    expect(firstColour).toBeGreaterThan(0);
    expect(strokes.slice(0, firstColour).every((s) => s === "#ffffff")).toBe(true);
    expect(strokes.lastIndexOf("#ffffff")).toBeLessThan(firstColour);
  });
});
