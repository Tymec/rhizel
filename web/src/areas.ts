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
