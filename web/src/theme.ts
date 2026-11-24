export const APPEARANCES = ["system", "dark", "light"] as const;
export type Appearance = (typeof APPEARANCES)[number];

const KEY = "rz-appearance";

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
