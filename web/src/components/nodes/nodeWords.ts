import type { EntityView, NodeListItem } from "@rhizel/shared";
import { entityWords, localClock, measuredText, relTime } from "@rhizel/shared";
import { whenText } from "../../pages/settings/notifyWords";
import { strings } from "../../strings";

const N = strings.nodes;

/** "14:20" in the home timezone. */
export const clock = (iso: string | null, tz: string) => (iso ? localClock(new Date(iso), tz).time : null);

export const roleWord = (role: string) => N.role[role] ?? `${role} node`;
/** A node's name, or "New pot node" while it has none (never its raw id: that stays on the node's own page). */
export const nodeName = (n: Pick<NodeListItem, "name" | "role">) => n.name ?? N.unnamed(roleWord(n.role));

/** A node's liveness in words: "online", "asleep · next wake 17:20", "late · was due 17:20". */
export function liveWord(liveness: NodeListItem["liveness"], nextWakeAt: string | null, tz: string): string {
  const next = clock(nextWakeAt, tz);
  if (liveness === "asleep") return N.live.asleep(next);
  if (liveness === "late") return N.live.late(next);
  return N.live[liveness];
}

/** The list row's second line: "Pot node · Kratky · asleep · next wake 17:20". */
export function liveLine(n: NodeListItem, tz: string): string {
  return [
    roleWord(n.role),
    n.pot_type ? strings.nodes.pot.potTypes[n.pot_type] : null,
    liveWord(n.liveness, n.next_wake_at, tz),
    n.system && n.status !== "removed" ? n.system.name : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The node page's status: title and the line under it. */
export function statusText(n: NodeListItem, tz: string, now = new Date()): { title: string; sub: string } {
  const last = clock(n.last_seen_at, tz);
  switch (n.liveness) {
    case "asleep":
      return {
        title: last ? N.status.asleepSince(last) : N.status.asleep,
        sub: n.next_wake_at ? N.statusSub.nextWake(clock(n.next_wake_at, tz)!) : "",
      };
    case "late":
      return { title: N.status.late, sub: N.statusSub.dueAt(clock(n.next_wake_at, tz) ?? "?", last ?? "?") };
    case "offline":
      return { title: N.status.offline, sub: last ? N.statusSub.lastOnline(last) : "" };
    case "online":
      return {
        title: N.status.online,
        sub: n.last_seen_at ? N.statusSub.lastMessage(whenText(n.last_seen_at, tz, now)) : "",
      };
    default:
      return { title: N.status.unknown, sub: N.statusSub.waitingFirst };
  }
}

/** pH and EC read as chemistry: always a decimal ("6.0"). */
const ONE_DECIMAL = new Set(["ph", "ec"]);
const fmt = (v: number, cls?: string | null, id?: string) =>
  new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: 2,
    minimumFractionDigits: cls && ONE_DECIMAL.has(cls) ? 1 : 0,
    // Water temperature to 1 decimal, as everywhere (measuredText).
  }).format(Number(measuredText(id, v)));
/** "44 %", "21.4 °C", "1,920 lux", "6.12". `id` is the entity's, for what rounds by sensor. */
export const withUnit = (v: number, unit: string | null, cls?: string | null, id?: string) =>
  unit ? `${fmt(v, cls, id)}${unit === "%" ? " %" : ` ${unit}`}` : fmt(v, cls, id);

/** A sensor's name in words; never its raw id. */
export function sensorName(e: Pick<EntityView, "id">): string {
  return N.sensorNames[e.id] ?? N.unknownSensor(entityWords(e.id));
}

/** A sensor's value in words: leak probes as wet/dry, levels as above/below, numbers with their unit. */
export function sensorValue(e: Pick<EntityView, "value" | "unit" | "class"> & { id?: string }): string {
  if (e.value === null) return "—";
  if (typeof e.value === "boolean") {
    if (e.id === "level_pot") return N.potFloatWords(e.value);
    return e.class === "leak" ? N.leakWords(e.value) : N.levelWords(e.value);
  }
  return withUnit(e.value, e.unit, e.class, e.id);
}

export const dayRange = (e: EntityView) =>
  e.day ? N.day(`${fmt(e.day.min, null, e.id)}–${withUnit(e.day.max, e.unit, null, e.id)}`) : "";

/** "just now", "12 min ago", then "today", "yesterday", "3 d ago". */
export function agoText(iso: string, now = new Date()): string {
  const mins = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return relTime(iso, now);
}
