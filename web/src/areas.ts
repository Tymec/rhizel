import { useEffect } from "react";
import { useLocation } from "react-router";

/** The room page scrolled to one of its areas. Each area section carries the matching `id`. */
export const areaHref = (locationId: string, areaId: string) => `/places/${locationId}#area-${areaId}`;

/**
 * Once `ready` (the sections are on the page), scrolls to the element named by the URL hash. The page may still be
 * sliding in and filling up under it (cards replacing skeletons), so the element is put back in place for a moment:
 * until the layout settles or the grower touches the page.
 */
export function useHashScroll(ready: boolean) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || !hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!el) return;
    const go = () => el.scrollIntoView({ block: "start" });
    go();
    if (typeof ResizeObserver === "undefined") return;
    const settle = new ResizeObserver(go);
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    const stop = () => {
      settle.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener("animationend", go);
      for (const name of inputs) window.removeEventListener(name, stop);
    };
    const timer = window.setTimeout(stop, 1500);
    for (const name of inputs) window.addEventListener(name, stop, { passive: true });
    // The page's slide-in ends: where the element sat during it was not where it sits now.
    window.addEventListener("animationend", go);
    // Whatever holds the element grows as the page fills in; any of them resizing means it may have moved.
    for (let box = el.parentElement; box; box = box.parentElement) settle.observe(box);
    return stop;
  }, [ready, hash]);
}

/**
 * The area part of a vessel or system patch. A room change clears the area on the server, so it only sends one
 * when the grower picked an area in the new room; in the same room, a changed area (or none) goes out.
 */
export function areaPatch(
  was: { location_id: string; area_id: string | null },
  now: { location_id: string; area_id: string },
): { area_id?: string | null } {
  if (now.location_id !== was.location_id) return now.area_id ? { area_id: now.area_id } : {};
  return now.area_id !== (was.area_id ?? "") ? { area_id: now.area_id || null } : {};
}
