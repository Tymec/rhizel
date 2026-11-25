export const APPEARANCES = ["system", "dark", "light"] as const;
export type Appearance = (typeof APPEARANCES)[number];

export const PALETTES = ["default", "terracotta", "slate", "moss", "espresso"] as const;
export type Palette = (typeof PALETTES)[number];

const KEY = "rz-appearance";
const PALETTE_KEY = "rz-palette";

export function getAppearance(): Appearance {
  try {
    const v = localStorage.getItem(KEY);
    return (APPEARANCES as readonly string[]).includes(v ?? "") ? (v as Appearance) : "system";
  } catch {
    return "system";
  }
}

/** "system" removes the attribute so the CSS follows prefers-color-scheme. */
export function applyAppearance(a: Appearance): void {
  const root = document.documentElement;
  if (a === "system") delete root.dataset.theme;
  else root.dataset.theme = a;
}

export function setAppearance(a: Appearance): void {
  try {
    localStorage.setItem(KEY, a);
  } catch {
    // Blocked storage: the choice still applies for this visit.
  }
  applyAppearance(a);
}

export function getPalette(): Palette {
  try {
    const v = localStorage.getItem(PALETTE_KEY);
    return (PALETTES as readonly string[]).includes(v ?? "") ? (v as Palette) : "default";
  } catch {
    return "default";
  }
}

/** "default" removes the attribute so the base tokens apply untouched. */
export function applyPalette(p: Palette): void {
  const root = document.documentElement;
  if (p === "default") delete root.dataset.palette;
  else root.dataset.palette = p;
}

export function setPalette(p: Palette): void {
  try {
    localStorage.setItem(PALETTE_KEY, p);
  } catch {
    // Blocked storage: the choice still applies for this visit.
  }
  applyPalette(p);
}
