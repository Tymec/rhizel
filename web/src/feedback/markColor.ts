export type MarkColors = { stroke: string; outline: string };

export const CANDIDATES = ["#ff3b3b", "#ff2bd6", "#ffb000"];

const DARK_BG = "#0f1210";
const DARK_ACCENT = "#7dbb98";
const HEX = /^#[0-9a-f]{6}$/i;

function luminance(hex: string): number {
  const lin = (i: number) => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(0) + 0.7152 * lin(1) + 0.0722 * lin(2);
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function pickMarkColors(bg: string, accent: string): MarkColors {
  let best = CANDIDATES[0] as string;
  let bestScore = -1;
  for (const c of CANDIDATES) {
    const score = Math.min(contrast(c, bg), contrast(c, accent));
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return { stroke: best, outline: luminance(bg) > 0.5 ? "#161a17" : "#ffffff" };
}

export function themeMarkColors(): MarkColors {
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--bg").trim();
  const accent = cs.getPropertyValue("--accent").trim();
  if (!HEX.test(bg) || !HEX.test(accent)) return pickMarkColors(DARK_BG, DARK_ACCENT);
  return pickMarkColors(bg, accent);
}
