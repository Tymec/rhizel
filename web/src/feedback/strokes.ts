import type { MarkColors } from "./markColor";

export type Point = { x: number; y: number };
export type Mark = { kind: "pen"; points: Point[] } | { kind: "arrow"; from: Point; to: Point };
export type History = { marks: Mark[]; undone: Mark[] };

export const EMPTY_HISTORY: History = { marks: [], undone: [] };

export const add = (h: History, m: Mark): History => ({ marks: [...h.marks, m], undone: [] });

export function undo(h: History): History {
  const last = h.marks[h.marks.length - 1];
  if (!last) return h;
  return { marks: h.marks.slice(0, -1), undone: [...h.undone, last] };
}

export function redo(h: History): History {
  const last = h.undone[h.undone.length - 1];
  if (!last) return h;
  return { marks: [...h.marks, last], undone: h.undone.slice(0, -1) };
}

export const canUndo = (h: History): boolean => h.marks.length > 0;
export const canRedo = (h: History): boolean => h.undone.length > 0;

export const strokeWidth = (imgW: number, imgH: number): number =>
  Math.max(4, Math.round(Math.max(imgW, imgH) * 0.004));

const HALF_ANGLE = (28 * Math.PI) / 180;

/** Triangle [tip, wingA, wingB]; tip sits at `to`. */
export function arrowHead(from: Point, to: Point, width: number): [Point, Point, Point] {
  const len = width * 4;
  const back = Math.atan2(from.y - to.y, from.x - to.x);
  const wing = (a: number): Point => ({ x: to.x + len * Math.cos(a), y: to.y + len * Math.sin(a) });
  return [{ ...to }, wing(back + HALF_ANGLE), wing(back - HALF_ANGLE)];
}

function penPath(ctx: CanvasRenderingContext2D, pts: Point[]): void {
  const [first] = pts;
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  if (pts.length === 1) {
    ctx.lineTo(first.x, first.y);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i] as Point;
    const n = pts[i + 1] as Point;
    ctx.quadraticCurveTo(p.x, p.y, (p.x + n.x) / 2, (p.y + n.y) / 2);
  }
  const last = pts[pts.length - 1] as Point;
  ctx.lineTo(last.x, last.y);
}

function drawPass(ctx: CanvasRenderingContext2D, marks: Mark[], color: string, w: number, headWidth: number): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const m of marks) {
    if (m.kind === "pen") {
      penPath(ctx, m.points);
      ctx.stroke();
    } else {
      ctx.beginPath();
      const [tip, a, b] = arrowHead(m.from, m.to, headWidth);
      ctx.moveTo(m.from.x, m.from.y);
      // End the shaft at the head's base so its round cap stays inside the head.
      ctx.lineTo((a.x + b.x) / 2, (a.y + b.y) / 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
}

/** Outline pass first, then the colour pass on top. `width` is the colour stroke width. */
export function drawMarks(ctx: CanvasRenderingContext2D, marks: Mark[], colors: MarkColors, width: number): void {
  drawPass(ctx, marks, colors.outline, width + Math.max(3, Math.round(width * 0.8)), width);
  drawPass(ctx, marks, colors.stroke, width, width);
}
