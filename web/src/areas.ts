import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/** The room page scrolled to one of its areas. Each area section carries the matching `id`. */
export const areaHref = (locationId: string, areaId: string) => `/places/${locationId}#area-${areaId}`;

/** Once `ready` (the sections are on the page), scrolls to the element named by the URL hash, once per hash. */
export function useHashScroll(ready: boolean) {
  const { hash } = useLocation();
  const done = useRef("");
  useEffect(() => {
    if (!ready || !hash || done.current === hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!el) return;
    done.current = hash;
    el.scrollIntoView({ block: "start" });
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
