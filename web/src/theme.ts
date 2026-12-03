export const APPEARANCES = ["system", "dark", "light"] as const;
export type Appearance = (typeof APPEARANCES)[number];

export const PALETTES = ["default", "terracotta", "slate", "moss", "espresso", "heather"] as const;
export type Palette = (typeof PALETTES)[number];

export const PHOTO_FITS = ["fill", "fit", "stretch"] as const;
export type PhotoFit = (typeof PHOTO_FITS)[number];
const FIT_KEY = "rz-photo-fit";
const KEY = "rz-appearance";
const PALETTE_KEY = "rz-palette";

/** The page background (--bg in base.css): phones paint their status and navigation bars in it. */
export const THEME_COLORS = { dark: "#0f1210", light: "#f3f5f1" } as const;

/**
 * index.html has one theme-color per prefers-color-scheme. A chosen appearance paints both in its colour (media
 * dropped); "system" puts each back on its own scheme.
 */
function applyThemeColor(a: Appearance): void {
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    m.dataset.media ??= m.getAttribute("media") ?? "";
    const own = m.dataset.media;
    if (a === "system") {
      if (own) m.setAttribute("media", own);
      m.content = own.includes("dark") ? THEME_COLORS.dark : THEME_COLORS.light;
    } else {
      m.removeAttribute("media");
      m.content = THEME_COLORS[a];
    }
  }
}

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
  applyThemeColor(a);
}

let fadeTimer: ReturnType<typeof setTimeout> | undefined;

/** A chosen switch (not the first paint) cross-fades colours for a moment instead of blinking. */
function fadeColours(): void {
  const root = document.documentElement;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  root.classList.add("theme-fade");
  clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => root.classList.remove("theme-fade"), 350);
}

export function setAppearance(a: Appearance): void {
  try {
    localStorage.setItem(KEY, a);
  } catch {
    // Blocked storage: the choice still applies for this visit.
  }
  fadeColours();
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
  fadeColours();
  applyPalette(p);
}

/** How a wide or tall photo sits in its frame (this device): "fill" crops, "fit" shows the whole picture, "stretch" fills without cropping. */
export function getPhotoFit(): PhotoFit {
  try {
    const v = localStorage.getItem(FIT_KEY);
    return (PHOTO_FITS as readonly string[]).includes(v ?? "") ? (v as PhotoFit) : "fill";
  } catch {
    return "fill";
  }
}

export function applyPhotoFit(f: PhotoFit): void {
  const root = document.documentElement;
  if (f === "fill") delete root.dataset.photoFit;
  else root.dataset.photoFit = f;
}

export function setPhotoFit(f: PhotoFit): void {
  try {
    localStorage.setItem(FIT_KEY, f);
  } catch {
    // Blocked storage: the choice still applies for this visit.
  }
  applyPhotoFit(f);
}
