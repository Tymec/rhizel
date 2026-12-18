import type { ExtDeviceStatus } from "@rhizel/shared";
import { clockNow } from "../clock.js";

/** How a device is doing: off, never heard (no live message yet), fresh within its `stale_after_s`, else stale. */
export function deviceStatus(
  d: { enabled: boolean; lastAt: Date | null; staleAfterS: number },
  now: Date = clockNow(),
): ExtDeviceStatus {
  if (!d.enabled) return "off";
  if (!d.lastAt) return "never";
  return isFresh(d.lastAt, d.staleAfterS, now) ? "fresh" : "stale";
}

/** A reading is fresh while its newest value is within its device's `stale_after_s`. */
export function mappingFresh(m: { lastAt: Date | null }, staleAfterS: number, now: Date = clockNow()): boolean {
  return m.lastAt !== null && isFresh(m.lastAt, staleAfterS, now);
}

export function isFresh(at: Date, staleAfterS: number, now: Date): boolean {
  return now.getTime() - at.getTime() <= staleAfterS * 1000;
}
