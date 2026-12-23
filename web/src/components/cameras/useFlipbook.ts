import type { TimelapsePicture } from "@rhizel/shared";
import { useEffect, useRef, useState } from "react";

/** How long one picture stays while playing, and how many after it are fetched ahead. */
export const STEP_MS = 250;
export const AHEAD = 4;

/**
 * Plays `list` from `index`: the next picture is shown once it has arrived, so nothing flickers. Stops after the last
 * one unless `more` are still being listed. Leaving stops the fetches ahead.
 */
export function useFlipbook(
  list: TimelapsePicture[],
  index: number,
  more: boolean,
  show: (p: TimelapsePicture) => void,
) {
  const [playing, setPlaying] = useState(false);
  const ahead = useRef(new Map<string, HTMLImageElement>());
  const onShow = useRef(show);
  onShow.current = show;
  const next = list[index + 1];
  const wanted = playing ? list.slice(index + 1, index + 1 + AHEAD).map((p) => p.url) : [];
  const key = wanted.join(" ");

  // Declared before the one that waits on `next`, so its picture is already being fetched.
  useEffect(() => {
    const urls = key ? key.split(" ") : [];
    for (const [url, img] of ahead.current) {
      if (urls.includes(url)) continue;
      if (!img.complete) img.src = "";
      ahead.current.delete(url);
    }
    for (const url of urls) {
      if (ahead.current.has(url)) continue;
      const img = new Image();
      img.src = url;
      ahead.current.set(url, img);
    }
  }, [key]);
  useEffect(() => {
    const held = ahead.current;
    return () => {
      for (const img of held.values()) if (!img.complete) img.src = "";
      held.clear();
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    if (!next) {
      if (!more) setPlaying(false);
      return;
    }
    const img = ahead.current.get(next.url);
    const due = Date.now() + STEP_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A picture that fails to arrive is passed on to the page, which says so.
    const arrived = () => {
      timer = setTimeout(() => onShow.current(next), Math.max(0, due - Date.now()));
    };
    if (!img || img.complete) arrived();
    else {
      img.addEventListener("load", arrived, { once: true });
      img.addEventListener("error", arrived, { once: true });
    }
    return () => {
      clearTimeout(timer);
      img?.removeEventListener("load", arrived);
      img?.removeEventListener("error", arrived);
    };
  }, [playing, next, more]);

  return { playing, setPlaying };
}
