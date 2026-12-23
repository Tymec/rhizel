import { useEffect, useState } from "react";

/** Whether an element is on screen. Where the browser can't say, it counts as on screen. */
export function useOnScreen(): [(el: Element | null) => void, boolean] {
  const [el, setEl] = useState<Element | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!el) return setSeen(false);
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver((entries) => setSeen(entries.at(-1)?.isIntersecting ?? false));
    io.observe(el);
    return () => io.disconnect();
  }, [el]);
  return [setEl, seen];
}

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}
