import { useSyncExternalStore } from "react";

/** UI design §11.1: at least 900 px wide is "wide". the styles use the same width (styles/wide.css). */
export const WIDE_QUERY = "(min-width: 900px)";
/** Narrow desktop (e.g. 920 px): desktop shell is active, but sidebar defaults to the collapsed icon rail. */
export const NARROW_WIDE_QUERY = "(max-width: 1100px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const media = (query: string) =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null;

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = media(query);
      m?.addEventListener("change", onChange);
      return () => m?.removeEventListener("change", onChange);
    },
    () => media(query)?.matches ?? false,
    () => false,
  );
}

export const useWide = () => useMedia(WIDE_QUERY);
export const useNarrowWide = () => useMedia(NARROW_WIDE_QUERY);
export const useReducedMotion = () => useMedia(REDUCED_MOTION_QUERY);
