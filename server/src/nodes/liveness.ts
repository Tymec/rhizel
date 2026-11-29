import type { Liveness } from "@rhizel/shared";
import { isOffline, nodeIntervalMs } from "./offline.js";

export type LivenessInput = {
  power: "usb" | "battery";
  conn: "online" | "offline" | "asleep" | "unknown";
  connAt: Date | null;
  nextWakeAt: Date | null;
  lastSeenAt: Date | null;
  reportS: number | null;
};

/**
 * Mains nodes go by their status (LWT). A sleeping battery node is asleep until its announced wake plus a grace of
 * max(2 min, 10 % of the interval), then late, and offline by the same rule as the Node offline alert
 * (`isOffline`: two missed reports plus 5 min since it was last heard).
 */
export function liveness(n: LivenessInput, now: Date): Liveness {
  if (n.conn !== "asleep") return n.conn;
  if (n.power === "battery" && isOffline(n, now)) return "offline";
  if (!n.nextWakeAt) return "asleep";
  const graceMs = Math.max(120_000, nodeIntervalMs(n) / 10);
  return now.getTime() - n.nextWakeAt.getTime() <= graceMs ? "asleep" : "late";
}
