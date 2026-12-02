import { useEffect, useState } from "react";

/** Ticks every second while `active` is true, returning current epoch ms. */
export function useNowMs(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** Formats remaining ms until `untilIso` as `MM:SS` or `H:MM:SS`. Returns `"00:00"` if expired. */
export function formatCountdown(untilIso: string | null | undefined, nowMs: number): string {
  if (!untilIso) return "00:00";
  const remSec = Math.max(0, Math.floor((new Date(untilIso).getTime() - nowMs) / 1000));
  const h = Math.floor(remSec / 3600);
  const m = Math.floor((remSec % 3600) / 60);
  const s = remSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
