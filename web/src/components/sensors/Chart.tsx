import type { SeriesView } from "@rhizel/shared";
import { useEffect, useRef } from "react";
import type uPlot from "uplot";

/** uPlot loads with the first chart, not with the app. */
const loadPlot = () => Promise.all([import("uplot"), import("uplot/dist/uPlot.min.css")]).then(([m]) => m.default);

type Props = {
  series: SeriesView;
  height: number;
  /** Read out for screen readers: what the line shows. */
  label: string;
  unit: string;
  /** The value under the pointer, or null when it leaves the chart. */
  onHover?: (p: { t: number; v: number } | null) => void;
};

const hm = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dm = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
/** Axis times the app's way: "14:00" within two days, "24 Nov" beyond. */
export const timeLabels = (splits: number[]): string[] => {
  const span = splits.length > 1 ? splits.at(-1)! - splits[0]! : 0;
  return splits.map((s) => (span <= 2 * 86_400 ? hm : dm).format(new Date(s * 1000)));
};

const css = (el: Element, name: string, fallback: string) =>
  getComputedStyle(el).getPropertyValue(name).trim() || fallback;

/** One x axis for the line and the hand-logged dots (uPlot wants aligned data). */
function align(s: SeriesView): uPlot.AlignedData {
  const xs = [...new Set([...s.points.map((p) => p[0]), ...s.manual.map((p) => p[0])])].sort((a, b) => a - b);
  const line = new Map(s.points.map((p) => [p[0], p[1]]));
  const dots = new Map(s.manual.map((p) => [p[0], p[1]]));
  return [
    xs.map((t) => t / 1000),
    xs.map((t) => line.get(t) ?? null),
    xs.map((t) => dots.get(t) ?? null),
  ] as uPlot.AlignedData;
}

/** Draws one chart into `el`; returns its cleanup. */
function draw(
  el: HTMLDivElement,
  Plot: typeof uPlot,
  series: SeriesView,
  height: number,
  label: string,
  hover: { current: Props["onHover"] },
): () => void {
  const c = {
    line: css(el, "--accent", "#2f6b4f"),
    band: css(el, "--soft", "#e3eee7"),
    warn: css(el, "--warn", "#a85a14"),
    text: css(el, "--text", "#161a17"),
    muted: css(el, "--muted", "#626a64"),
    grid: css(el, "--line", "#e0e4dd"),
    surface: css(el, "--surface", "#ffffff"),
  };
  const s = series;
  const l = s.limits;
  const yRange = (_u: uPlot, min: number, max: number): uPlot.Range.MinMax => {
    const vals = [min, max, ...(s.band ?? []), l.min, l.max, l.crit_min, l.crit_max].filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v),
    );
    if (s.binary) return [-0.1, 1.1];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = (hi - lo || 1) * 0.08;
    return [lo - pad, hi + pad];
  };
  const hline = (u: uPlot, v: number | undefined, dashed: boolean) => {
    if (v === undefined) return;
    const y = u.valToPos(v, "y", true);
    const ctx = u.ctx;
    ctx.save();
    ctx.strokeStyle = c.warn;
    ctx.lineWidth = (dashed ? 1 : 1.5) * devicePixelRatio;
    ctx.setLineDash(dashed ? [4 * devicePixelRatio, 4 * devicePixelRatio] : []);
    ctx.beginPath();
    ctx.moveTo(u.bbox.left, y);
    ctx.lineTo(u.bbox.left + u.bbox.width, y);
    ctx.stroke();
    ctx.restore();
  };
  const opts: uPlot.Options = {
    width: el.clientWidth || 600,
    height,
    legend: { show: false },
    cursor: { points: { size: 8, fill: c.line }, drag: { x: false, y: false } },
    scales: { x: { time: true }, y: { range: yRange } },
    axes: [
      {
        stroke: c.muted,
        grid: { stroke: c.grid, width: 1 },
        ticks: { show: false },
        font: "600 12px Manrope, system-ui",
        values: (_u: uPlot, splits: number[]) => timeLabels(splits),
      },
      {
        stroke: c.muted,
        grid: { stroke: c.grid, width: 1 },
        ticks: { show: false },
        size: 44,
        font: "600 12px Manrope, system-ui",
        ...(s.binary && { splits: () => [0, 1], values: () => ["Off", "On"] }),
      },
    ],
    series: [
      {},
      {
        label,
        stroke: c.line,
        width: 2,
        spanGaps: false,
        points: { show: false },
        ...(s.binary && {
          paths: Plot.paths.stepped!({ align: 1 }),
          fill: `color-mix(in srgb, ${c.line} 22%, transparent)`,
        }),
      },
      {
        label: "logged",
        stroke: c.text,
        fill: c.surface,
        width: 1.6,
        paths: () => null,
        points: { show: true, size: 9, stroke: c.text, fill: c.surface },
      },
    ],
    hooks: {
      drawClear: [
        (u) => {
          const ctx = u.ctx;
          const { left, top, width, height: h } = u.bbox;
          if (s.band && !s.binary) {
            const y1 = u.valToPos(s.band[1], "y", true);
            const y0 = u.valToPos(s.band[0], "y", true);
            ctx.fillStyle = c.band;
            ctx.fillRect(left, Math.max(top, y1), width, Math.min(top + h, y0) - Math.max(top, y1));
          }
          ctx.fillStyle = `color-mix(in srgb, ${c.muted} 10%, transparent)`;
          for (const [a, b] of s.gaps) {
            const x0 = Math.max(left, u.valToPos(a / 1000, "x", true));
            const x1 = Math.min(left + width, u.valToPos(b / 1000, "x", true));
            if (x1 > x0) ctx.fillRect(x0, top, x1 - x0, h);
          }
        },
      ],
      draw: [
        (u) => {
          if (!s.binary) {
            hline(u, l.min, true);
            hline(u, l.max, true);
            hline(u, l.crit_min, false);
            hline(u, l.crit_max, false);
          }
          const ctx = u.ctx;
          ctx.fillStyle = c.muted;
          const base = u.bbox.top + u.bbox.height - 1 * devicePixelRatio;
          const r = 4.5 * devicePixelRatio;
          for (const m of s.care) {
            const x = u.valToPos(m.t / 1000, "x", true);
            if (x < u.bbox.left || x > u.bbox.left + u.bbox.width) continue;
            ctx.beginPath();
            ctx.moveTo(x, base - 1.5 * r);
            ctx.lineTo(x + r, base);
            ctx.lineTo(x - r, base);
            ctx.closePath();
            ctx.fill();
          }
        },
      ],
      setCursor: [
        (u) => {
          const i = u.cursor.idx;
          const t = i == null ? null : (u.data[0][i] as number);
          const v = i == null ? null : ((u.data[1]?.[i] ?? u.data[2]?.[i]) as number | null);
          hover.current?.(t !== null && v != null ? { t: t * 1000, v } : null);
        },
      ],
    },
  };
  const u = new Plot(opts, align(s), el);
  const ro =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          const w = Math.floor(el.clientWidth);
          if (w > 0 && w !== u.width) u.setSize({ width: w, height });
        });
  ro?.observe(el);
  return () => {
    ro?.disconnect();
    u.destroy();
  };
}

/**
 * A node value over time (M5a design §4): the target band behind the line, alert limits as thin lines, hand-logged
 * readings as dots, care as marks under the axis, offline time shaded. Colours come from the theme tokens.
 */
export function Chart({ series, height, label, unit, onHover }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const hover = useRef(onHover);
  hover.current = onHover;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let gone = false;
    let cleanup = () => {};
    let mo: MutationObserver | null = null;
    void loadPlot().then((Plot) => {
      if (gone) return;
      const mount = () => {
        cleanup();
        cleanup = draw(el, Plot, series, height, label, hover);
      };
      mount();
      // Redraw when the user switches dark/light mode or palette so canvas colours stay in sync with theme tokens.
      if (typeof MutationObserver !== "undefined") {
        mo = new MutationObserver(mount);
        mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
      }
    });
    return () => {
      gone = true;
      mo?.disconnect();
      cleanup();
    };
  }, [series, height, label]);

  return <div ref={box} className="chart" role="img" aria-label={label} data-unit={unit} />;
}
