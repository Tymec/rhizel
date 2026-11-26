import { forwardRef, type PointerEvent, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { themeMarkColors } from "./markColor";
import { add, drawMarks, type History, type Mark, type Point, strokeWidth } from "./strokes";

export type Tool = "pen" | "arrow";
export type AnnotatorHandle = { flatten(): Promise<Blob> };

type Props = { image: HTMLImageElement; tool: Tool; history: History; onChange: (h: History) => void };

/**
 * The screenshot with the marks on top: a canvas at the image's natural size, scaled to fit by CSS. Pen adds points
 * as the pointer moves; Arrow previews while dragging and is kept on release. The history lives with the caller.
 */
export const Annotator = forwardRef<AnnotatorHandle, Props>(function Annotator(
  { image, tool, history, onChange },
  ref,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const draft = useRef<Mark | null>(null);
  // The pointer drawing the draft; a second finger doesn't join in.
  const pointer = useRef<number | null>(null);
  const colors = useMemo(() => themeMarkColors(), []);
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  const width = strokeWidth(w, h);

  const redraw = useCallback(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, 0, 0, w, h);
    drawMarks(ctx, draft.current ? [...history.marks, draft.current] : history.marks, colors, width);
  }, [image, w, h, history, colors, width]);

  // Let go of the full-size bitmap as soon as the sheet closes, not whenever the canvas is collected. Declared before
  // the redraw so a StrictMode remount gets its size back before drawing.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    return () => {
      c.width = 0;
      c.height = 0;
    };
  }, [w, h]);
  useEffect(redraw, [redraw]);

  useImperativeHandle(
    ref,
    () => ({
      flatten: () => {
        draft.current = null;
        redraw();
        return new Promise<Blob>((resolve, reject) => {
          const c = canvas.current;
          if (!c) return reject(new Error("No drawing"));
          c.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't flatten the picture"))), "image/png");
        });
      },
    }),
    [redraw],
  );

  const at = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    const sx = r.width ? w / r.width : 1;
    const sy = r.height ? h / r.height : 1;
    return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy };
  };

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button > 0 || draft.current) return;
    pointer.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom, or the pointer is already gone
    }
    const p = at(e);
    draft.current = tool === "pen" ? { kind: "pen", points: [p] } : { kind: "arrow", from: p, to: p };
    redraw();
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = draft.current;
    if (!d || e.pointerId !== pointer.current) return;
    const p = at(e);
    draft.current = d.kind === "pen" ? { kind: "pen", points: [...d.points, p] } : { ...d, to: p };
    redraw();
  };
  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = draft.current;
    if (!d || e.pointerId !== pointer.current) return;
    draft.current = null;
    pointer.current = null;
    const done = d.kind === "arrow" ? { ...d, to: at(e) } : d;
    // A tap with the arrow tool has no direction: drop it.
    if (done.kind === "arrow" && Math.hypot(done.to.x - done.from.x, done.to.y - done.from.y) < width) redraw();
    else onChange(add(history, done));
  };
  const cancel = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== pointer.current) return;
    draft.current = null;
    pointer.current = null;
    redraw();
  };

  return (
    <canvas
      ref={canvas}
      className="fb-canvas"
      width={w}
      height={h}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
    />
  );
});
