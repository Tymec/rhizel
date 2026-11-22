import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../useWide";

const DURATION_MS = 400;

/** A number that counts up from 0 on first show (UI design §11.4); instant with reduced motion. */
export function CountUp({ value, format = String }: { value: number; format?: (n: number) => string }) {
  const reduced = useReducedMotion();
  const animated = useRef(false);
  const [shown, setShown] = useState(reduced ? value : 0);

  useEffect(() => {
    if (reduced || animated.current) {
      setShown(value);
      return;
    }
    animated.current = true;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION_MS);
      const eased = 1 - (1 - t) ** 3;
      setShown(t >= 1 ? value : Math.round(value * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, reduced]);

  return <span className="tabular">{format(shown)}</span>;
}
