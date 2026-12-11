import { describe, expect, it } from "vitest";
import {
  anchorAt,
  clampZoom,
  fitScale,
  imagePoint,
  MAX_ZOOM,
  MIN_ZOOM,
  pinchZoom,
  scrollToAnchor,
  shownSize,
  wheelZoom,
  ZOOM_STEP,
  zoomIn,
  zoomOut,
} from "../src/feedback/zoom";

/** A 1440×900 screenshot in a 720×640 frame, as on a PC: fitted, it is shown at half its size. */
const IMG = { w: 1440, h: 900 };
const FRAME = { w: 720, h: 640 };

/**
 * Where the canvas is on screen: centred while it fits its frame (whose top-left corner is at 100, 50), otherwise
 * at the frame's corner moved by the scroll.
 */
function canvasRect(zoom: number, scroll = { left: 0, top: 0 }) {
  const s = shownSize(FRAME.w, FRAME.h, IMG.w, IMG.h, zoom)!;
  return {
    left: 100 + Math.max(0, (FRAME.w - s.width) / 2) - scroll.left,
    top: 50 + Math.max(0, (FRAME.h - s.height) / 2) - scroll.top,
    width: s.width,
    height: s.height,
  };
}

describe("zoom levels", () => {
  it("stays between fitted and the most", () => {
    expect(clampZoom(0.2)).toBe(MIN_ZOOM);
    expect(clampZoom(3)).toBe(3);
    expect(clampZoom(50)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(MIN_ZOOM);
  });

  it("the buttons step in and out, and stop at the ends", () => {
    expect(zoomIn(1)).toBe(ZOOM_STEP);
    expect(zoomOut(zoomIn(1))).toBe(1);
    expect(zoomOut(1)).toBe(MIN_ZOOM);
    expect(zoomIn(MAX_ZOOM)).toBe(MAX_ZOOM);
    let z = 1;
    for (let i = 0; i < 20; i++) z = zoomIn(z);
    expect(z).toBe(MAX_ZOOM);
  });

  it("ctrl+wheel: up zooms in, down zooms out, lines count as much as pixels", () => {
    expect(wheelZoom(2, -100)).toBeGreaterThan(2);
    expect(wheelZoom(2, 100)).toBeLessThan(2);
    expect(wheelZoom(wheelZoom(2, -100), 100)).toBeCloseTo(2);
    expect(wheelZoom(1, 100)).toBe(MIN_ZOOM);
    expect(wheelZoom(MAX_ZOOM, -100)).toBe(MAX_ZOOM);
    // Firefox's mouse wheel counts lines: 3 lines are about one 100 px notch.
    expect(wheelZoom(2, -3, 1)).toBeCloseTo(wheelZoom(2, -99));
    expect(wheelZoom(2, 0)).toBe(2);
  });

  it("pinch: the zoom follows the fingers' spread from where it began", () => {
    expect(pinchZoom(1, 60, 180)).toBe(3);
    expect(pinchZoom(3, 180, 90)).toBe(1.5);
    expect(pinchZoom(1, 100, 50)).toBe(MIN_ZOOM);
    expect(pinchZoom(2, 10, 1000)).toBe(MAX_ZOOM);
    expect(pinchZoom(2, 0, 100)).toBe(2);
  });
});

describe("the picture's size on screen", () => {
  it("fits the tighter side and never blows a small picture up", () => {
    expect(fitScale(740, 640, 1440, 900)).toBeCloseTo(740 / 1440);
    expect(fitScale(358, 440, 1170, 2532)).toBeCloseTo(440 / 2532);
    expect(fitScale(740, 640, 466, 539)).toBe(1);
    expect(fitScale(0, 0, 1440, 900)).toBe(1);
  });

  it("is the fitted size times the zoom, in whole pixels, and unknown until the frame is measured", () => {
    expect(shownSize(720, 640, 1440, 900, 1)).toEqual({ width: 720, height: 450 });
    expect(shownSize(720, 640, 1440, 900, 2.5)).toEqual({ width: 1800, height: 1125 });
    // The tight side is exactly the frame's, whatever the division leaves over.
    expect(shownSize(740, 640, 1440, 900, 1)?.width).toBe(740);
    expect(shownSize(358, 440, 1170, 2532, 1)?.height).toBe(440);
    expect(shownSize(0, 0, 1440, 900, 2)).toBeNull();
    // Fitted is never wider or taller than the frame, so nothing scrolls at zoom 1.
    for (const [fw, fh, iw, ih] of [
      [737, 461, 1440, 900],
      [358, 439, 390, 844],
      [333, 777, 1001, 2003],
    ] as const) {
      const s = shownSize(fw, fh, iw, ih, 1)!;
      expect(s.width).toBeLessThanOrEqual(fw);
      expect(s.height).toBeLessThanOrEqual(fh);
    }
  });
});

describe("marks stay in the picture's own pixels", () => {
  it("a pointer maps to the same picture pixel at every zoom and scroll", () => {
    // The picture pixel (720, 450) is the middle: find it on screen at each zoom, then map it back.
    for (const zoom of [1, 1.5, 2.25, 4, MAX_ZOOM]) {
      for (const scroll of [
        { left: 0, top: 0 },
        { left: 37, top: 120 },
      ]) {
        const rect = canvasRect(zoom, zoom === 1 ? undefined : scroll);
        for (const want of [
          { x: 720, y: 450 },
          { x: 0, y: 0 },
          { x: 1300.5, y: 77.25 },
        ]) {
          const clientX = rect.left + (want.x / IMG.w) * rect.width;
          const clientY = rect.top + (want.y / IMG.h) * rect.height;
          const got = imagePoint(rect, IMG.w, IMG.h, clientX, clientY);
          expect(got.x).toBeCloseTo(want.x, 6);
          expect(got.y).toBeCloseTo(want.y, 6);
        }
      }
    }
  });

  it("the same screen point is a different picture pixel once zoomed and scrolled", () => {
    const fitted = imagePoint(canvasRect(1), IMG.w, IMG.h, 300, 300);
    const zoomed = imagePoint(canvasRect(2, { left: 260, top: 100 }), IMG.w, IMG.h, 300, 300);
    // Fitted (half size, centred): 200 px into the canvas and 155 px down it.
    expect(fitted).toEqual({ x: 400, y: 310 });
    // Zoomed ×2 (full size) and scrolled by 260, 100: 460 px in and 350 px down.
    expect(zoomed).toEqual({ x: 460, y: 350 });
  });

  it("a canvas with no size yet maps one to one instead of dividing by zero", () => {
    expect(imagePoint({ left: 0, top: 0, width: 0, height: 0 }, 400, 800, 10, 20)).toEqual({ x: 10, y: 20 });
  });
});

describe("zooming around a point", () => {
  it("scrolls so the spot under the pointer is still under it", () => {
    const pointer = { x: 250, y: 260 };
    const before = canvasRect(1);
    const spot = anchorAt(before, pointer.x, pointer.y);
    const wasAt = imagePoint(before, IMG.w, IMG.h, pointer.x, pointer.y);
    // Zoomed to ×3, the frame not scrolled yet: the canvas starts at the frame's corner.
    const unscrolled = canvasRect(3, { left: 0, top: 0 });
    const by = scrollToAnchor(unscrolled, { ...spot, ...pointer });
    expect(by.dx).toBeGreaterThan(0);
    expect(by.dy).toBeGreaterThan(0);
    const after = canvasRect(3, { left: by.dx, top: by.dy });
    const nowAt = imagePoint(after, IMG.w, IMG.h, pointer.x, pointer.y);
    expect(nowAt.x).toBeCloseTo(wasAt.x, 6);
    expect(nowAt.y).toBeCloseTo(wasAt.y, 6);
  });

  it("two fingers moving together move the picture with them", () => {
    const rect = canvasRect(3, { left: 300, top: 200 });
    const spot = anchorAt(rect, 400, 300);
    // The fingers' middle went 60 left and 80 up: the frame scrolls the other way by as much.
    expect(scrollToAnchor(rect, { ...spot, x: 340, y: 220 })).toEqual({ dx: 60, dy: 80 });
    // Nothing moved: nothing to scroll.
    const still = scrollToAnchor(rect, { ...spot, x: 400, y: 300 });
    expect(still.dx).toBeCloseTo(0);
    expect(still.dy).toBeCloseTo(0);
  });

  it("the middle is the anchor while the canvas has no size", () => {
    expect(anchorAt({ left: 0, top: 0, width: 0, height: 0 }, 10, 10)).toEqual({ fx: 0.5, fy: 0.5 });
  });
});
