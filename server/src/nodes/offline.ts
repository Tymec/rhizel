import { WAKE_DEFAULT_S } from "@rhizel/shared";

const MIN = 60_000;
/** Mains nodes publish chemistry and temperature at least every 60 s (02 §3). */
const MAINS_INTERVAL_S = 60;
/** A mains node that said offline (or was never heard) counts as offline after this long. */
const MAINS_OFFLINE_MS = 5 * MIN;
/** A battery node's slack on top of two missed reports. */
const BATTERY_SLACK_MS = 5 * MIN;

export type OfflineInput = {
  power: "usb" | "battery";
  conn: string;
  connAt: Date | null;
  lastSeenAt: Date | null;
  reportS: number | null;
};

/** How often a node reports: its own interval on battery (3 h by default), 60 s on mains. */
export const nodeIntervalMs = (n: Pick<OfflineInput, "power" | "reportS">) =>
  1000 * (n.power === "battery" ? (n.reportS ?? WAKE_DEFAULT_S) : MAINS_INTERVAL_S);

/**
 * The one offline rule (M5a design §2): the Node offline alert, the node's status and whether it still watches a
 * level all go by it. Mains: not online or asleep for more than 5 min. Battery: not heard for two reports plus 5 min.
 */
export function isOffline(n: OfflineInput, now: Date): boolean {
  const t = now.getTime();
  if (n.power === "battery") {
    const seen = n.lastSeenAt?.getTime() ?? null;
    return seen === null || t - seen > 2 * nodeIntervalMs(n) + BATTERY_SLACK_MS;
  }
  if (n.conn === "online" || n.conn === "asleep") return false;
  const since = (n.connAt ?? n.lastSeenAt)?.getTime() ?? null;
  return since === null || t - since > MAINS_OFFLINE_MS;
}
