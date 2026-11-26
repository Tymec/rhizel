import type { Liveness } from "@rhizel/shared";

export type LivenessInput = {
  power: "usb" | "battery";
  conn: "online" | "offline" | "asleep" | "unknown";
  connAt: Date | null;
  nextWakeAt: Date | null;
  reportS: number | null;
};

/**
 * Mains nodes go by their status (LWT). A sleeping battery node is asleep until its announced wake plus a grace of
 * max(2 min, 10 % of the interval), then late, and offline after two missed wakes (design §4) — for short
 * intervals no sooner than the grace plus one interval.
 */
export function liveness(n: LivenessInput, now: Date): Liveness {
  if (n.conn !== "asleep") return n.conn;
  if (!n.nextWakeAt) return "asleep";
  const intervalMs = (n.reportS ?? 10_800) * 1000;
  const graceMs = Math.max(120_000, intervalMs / 10);
  const late = now.getTime() - n.nextWakeAt.getTime();
  if (late <= graceMs) return "asleep";
  // Two missed wakes, but never before one full interval past the grace (short intervals).
  return late <= Math.max(2 * intervalMs, graceMs + intervalMs) ? "late" : "offline";
}
