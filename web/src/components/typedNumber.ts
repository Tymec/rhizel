import type { InputHTMLAttributes } from "react";

export function stepInt(current: number, delta: number, min: number, max: number, wrap = false): number {
  if (wrap) {
    const span = max - min + 1;
    return ((((current - min + delta) % span) + span) % span) + min;
  }
  return Math.min(max, Math.max(min, current + delta));
}

export function clampInt(raw: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw, 10);
  return Math.min(max, Math.max(min, Number.isNaN(parsed) ? fallback : parsed));
}

/** Shared input/keyboard handlers for digits-only numeric fields (TimeTyped, DaysField). */
export function typedNumberHandlers(opts: {
  value: string;
  fallback: number;
  min: number;
  max: number;
  wrap?: boolean;
  format?: (n: number) => string;
  onText: (s: string) => void;
  onStep?: (n: number) => void;
  onCommit: () => void;
}): Pick<InputHTMLAttributes<HTMLInputElement>, "onChange" | "onFocus" | "onBlur" | "onKeyDown"> {
  const fmt = opts.format ?? String;
  return {
    onChange: (e) => opts.onText(e.target.value.replace(/\D/g, "")),
    onFocus: (e) => e.currentTarget.select(),
    onBlur: opts.onCommit,
    onKeyDown: (e) => {
      if (e.key === "Enter") e.currentTarget.blur();
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const parsed = Number.parseInt(opts.value, 10);
        const base = Number.isNaN(parsed) ? opts.fallback : parsed;
        const next = stepInt(base, e.key === "ArrowUp" ? 1 : -1, opts.min, opts.max, opts.wrap);
        opts.onText(fmt(next));
        opts.onStep?.(next);
      }
    },
  };
}
