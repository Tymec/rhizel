import {
  forwardRef,
  type PointerEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { themeMarkColors } from "./markColor";
import { add, drawMarks, type History, type Mark, type Point, strokeWidth } from "./strokes";
import { type Anchor, anchorAt, imagePoint, pinchZoom, scrollToAnchor, shownSize, wheelZoom } from "./zoom";

export type Tool = "pen" | "arrow";
export type AnnotatorHandle = { flatten(): Promise<Blob> };

type Props = {
  image: HTMLImageElement;
  tool: Tool;
  history: History;
  onChange: (h: History) => void;
  /** 1 fits the whole picture in the frame; above that the frame scrolls. Defaults to 1. */
  zoom?: number;
  onZoom?: (z: number) => void;
  /** The zoomed frame's name for screen readers; it takes the keyboard's focus so the arrow keys can scroll it. */
  label?: string;
};

/** The middle of the frame on screen. */
function frameMiddle(v: HTMLElement): Point {
  const r = v.getBoundingClientRect();
  return { x: r.left + v.clientWidth / 2, y: r.top + v.clientHeight / 2 };
}

/**
 * The screenshot with the marks on top: a canvas at the image's natural size, shown fitted to its frame times the
 * zoom. Pen adds points as the pointer moves; Arrow previews while dragging and is kept on release. Ctrl/Cmd + wheel
 * zooms around the pointer, and two fingers zoom and move the picture. The history and the zoom live with the caller.
 */
export const Annotator = forwardRef<AnnotatorHandle, Props>(function Annotator(
  { image, tool, history, onChange, zoom = 1, onZoom, label },
  ref,
) {
  const view = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const draft = useRef<Mark | null>(null);
  // The pointer drawing the draft.
  const pointer = useRef<number | null>(null);
  // Every pointer that is down, by id, where it is on screen. Two of them are a pinch, not a mark.
  const touches = useRef(new Map<number, Point>());
  // The pinch under way: the fingers' distance and the zoom when it began, and the picture's spot between them. It
  // lasts until every finger is up, so the last one lifting draws nothing.
  const pinch = useRef<{ dist: number; zoom: number; fx: number; fy: number } | null>(null);
  // The spot that must stay put through the next zoom change; without one the middle of the frame stays.
  const anchor = useRef<Anchor | null>(null);
  const middle = useRef({ fx: 0.5, fy: 0.5 });
  // The zoom asked for, which can be ahead of the one on screen while wheel or pinch events pour in.
  const wanted = useRef(zoom);
  wanted.current = zoom;
  const onScreen = useRef(zoom);
  onScreen.current = zoom;
  const [frame, setFrame] = useState({ w: 0, h: 0 });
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

  // The frame's size, scrollbars included: measuring the space left beside them would make the fitted size (and so
  // the scrollbars) flip back and forth.
  useLayoutEffect(() => {
    const v = view.current;
    if (!v) return;
    const measure = () =>
      setFrame((f) => (f.w === v.offsetWidth && f.h === v.offsetHeight ? f : { w: v.offsetWidth, h: v.offsetHeight }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(v);
    return () => ro.disconnect();
  }, []);
  const shown = shownSize(frame.w, frame.h, w, h, zoom);
  const zoomed = zoom > 1;
  const shownW = shown?.width;
  const shownH = shown?.height;

  /** Scrolls the anchor's spot back under its screen point, then notes what is in the middle now. */
  const settle = useCallback(() => {
    const v = view.current;
    const c = canvas.current;
    if (!v || !c) return;
    const mid = frameMiddle(v);
    const by = scrollToAnchor(c.getBoundingClientRect(), anchor.current ?? { ...middle.current, ...mid });
    anchor.current = null;
    v.scrollLeft += by.dx;
    v.scrollTop += by.dy;
    middle.current = anchorAt(c.getBoundingClientRect(), mid.x, mid.y);
  }, []);
  // After the canvas has its new size and before the browser paints it. A zoom change too small to change the size
  // in whole pixels still settles: a pinch moves the picture that way.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the zoom and the size on screen are what the scroll follows
  useLayoutEffect(settle, [settle, zoom, shownW, shownH]);

  const zoomTo = useCallback(
    (next: number, keep: Anchor) => {
      anchor.current = keep;
      if (next !== wanted.current) {
        wanted.current = next;
        onZoom?.(next);
      }
      // Already at this zoom (two fingers moving together, or a change taken back before it was drawn): nothing will
      // be drawn again, so move the picture now.
      if (next === onScreen.current) settle();
    },
    [onZoom, settle],
  );

  // Ctrl/Cmd + wheel zooms around the pointer (a trackpad pinch arrives the same way). React's own wheel listener
  // is passive and couldn't stop the browser zooming the whole page instead.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const onWheel = (e: WheelEvent) => {
      const c = canvas.current;
      if (!c || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const spot = anchorAt(c.getBoundingClientRect(), e.clientX, e.clientY);
      zoomTo(wheelZoom(wanted.current, e.deltaY, e.deltaMode), { ...spot, x: e.clientX, y: e.clientY });
    };
    const onScroll = () => {
      const c = canvas.current;
      if (!c) return;
      const mid = frameMiddle(v);
      middle.current = anchorAt(c.getBoundingClientRect(), mid.x, mid.y);
    };
    // The wheel is caught on the whole stage, so its margin around the frame doesn't zoom the page either.
    const stage = v.parentElement ?? v;
    stage.addEventListener("wheel", onWheel, { passive: false });
    v.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      stage.removeEventListener("wheel", onWheel);
      v.removeEventListener("scroll", onScroll);
    };
  }, [zoomTo]);

  // Pointers are followed on the whole frame, so a pinch that starts beside a fitted picture zooms it and not the
  // page; only one that starts on the picture draws.
  const at = (e: PointerEvent<HTMLDivElement>): Point => {
    const c = canvas.current;
    const r = c ? c.getBoundingClientRect() : { left: 0, top: 0, width: w, height: h };
    return imagePoint(r, w, h, e.clientX, e.clientY);
  };
  const spotAt = (x: number, y: number) => {
    const c = canvas.current;
    return c ? anchorAt(c.getBoundingClientRect(), x, y) : { fx: 0.5, fy: 0.5 };
  };

  /** The two fingers of a pinch: how far apart they are and the point between them. */
  const fingers = (): { dist: number; mid: Point } | null => {
    const [a, b] = [...touches.current.values()];
    if (!a || !b) return null;
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 0) return;
    // A first pointer starts afresh, whatever an earlier one left behind by going without a word.
    if (e.isPrimary) {
      touches.current.clear();
      pinch.current = null;
      draft.current = null;
    }
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom, or the pointer is already gone
    }
    if (touches.current.size === 2) {
      // A second finger: what the first one drew so far was the start of a pinch, not a mark.
      draft.current = null;
      pointer.current = null;
      redraw();
      const f = fingers();
      if (f)
        pinch.current = {
          dist: f.dist,
          zoom: wanted.current,
          ...spotAt(f.mid.x, f.mid.y),
        };
      return;
    }
    if (touches.current.size > 2 || pinch.current || draft.current || e.target !== canvas.current) return;
    pointer.current = e.pointerId;
    const p = at(e);
    draft.current = tool === "pen" ? { kind: "pen", points: [p] } : { kind: "arrow", from: p, to: p };
    redraw();
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = pinch.current;
    if (g) {
      // The spot that was between the fingers stays between them: spreading zooms, moving both moves the picture.
      const f = fingers();
      if (f) zoomTo(pinchZoom(g.zoom, g.dist, f.dist), { fx: g.fx, fy: g.fy, x: f.mid.x, y: f.mid.y });
      return;
    }
    const d = draft.current;
    if (!d || e.pointerId !== pointer.current) return;
    const p = at(e);
    draft.current = d.kind === "pen" ? { kind: "pen", points: [...d.points, p] } : { ...d, to: p };
    redraw();
  };
  /** A pointer has gone. True while that was part of a pinch, which leaves no mark. */
  const lifted = (id: number): boolean => {
    touches.current.delete(id);
    if (!pinch.current) return false;
    if (touches.current.size === 0) pinch.current = null;
    return true;
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (lifted(e.pointerId)) return;
    const d = draft.current;
    if (!d || e.pointerId !== pointer.current) return;
    draft.current = null;
    pointer.current = null;
    const done = d.kind === "arrow" ? { ...d, to: at(e) } : d;
    // A tap with the arrow tool has no direction: drop it.
    if (done.kind === "arrow" && Math.hypot(done.to.x - done.from.x, done.to.y - done.from.y) < width) redraw();
    else onChange(add(history, done));
  };
  const cancel = (e: PointerEvent<HTMLDivElement>) => {
    if (lifted(e.pointerId) || e.pointerId !== pointer.current) return;
    draft.current = null;
    pointer.current = null;
    redraw();
  };

  return (
    <div
      ref={view}
      className="fb-view"
      data-zoomed={zoomed ? "" : undefined}
      role="region"
      aria-label={label}
      // Zoomed, the frame scrolls: it joins the tab order so the arrow keys can move the picture.
      tabIndex={zoomed ? 0 : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
    >
      <canvas
        ref={canvas}
        className="fb-canvas"
        width={w}
        height={h}
        style={shown ? { width: shown.width, height: shown.height } : undefined}
      />
    </div>
  );
});
