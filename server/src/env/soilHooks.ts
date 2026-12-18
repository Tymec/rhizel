import type { CareKind, WatchView } from "@rhizel/shared";
import type { Executor } from "../db/client.js";

/**
 * Soil moisture from external devices (MQ), kept by a module care and plant code must not import: the device's
 * newest value on a soil pot, or on a plant potted in one, per pot. Care reads it to decide watering exactly as it
 * does a pot node's probe; nothing in safety, nodes, ingest or the rules engine asks for it (06 WS-DET-10). A
 * stale value decides nothing: the pot's interval runs as if no device were there.
 */
export type DeviceSoil = {
  systemId: string;
  mappingId: string;
  deviceId: string;
  deviceName: string;
  value: number;
  at: Date;
  /** Within its device's `stale_after_s`, and the device is on. */
  fresh: boolean;
};

/** Every placed, switched-on device soil reading with a value, resolved to its soil pot; `systemIds` narrows it. */
export type DeviceSoilSource = (db: Executor, now: Date, systemIds?: string[]) => Promise<DeviceSoil[]>;

let source: DeviceSoilSource | null = null;

/** Idempotent: registering again replaces it. */
export function registerDeviceSoil(s: DeviceSoilSource): void {
  source = s;
}

/** Per soil pot, its device soil reading: a fresh one before a stale one, then the newest. */
export async function deviceSoil(db: Executor, now: Date, systemIds?: string[]): Promise<Map<string, DeviceSoil>> {
  const out = new Map<string, DeviceSoil>();
  if (!source || systemIds?.length === 0) return out;
  for (const d of await source(db, now, systemIds)) {
    const was = out.get(d.systemId);
    if (!was || (d.fresh && !was.fresh) || (d.fresh === was.fresh && d.at > was.at)) out.set(d.systemId, d);
  }
  return out;
}

/** The care kinds a node watches, plus `water` on each soil pot with a fresh device reading. */
export function withDeviceWatch(
  watched: Map<string, Set<CareKind>>,
  soil: Map<string, DeviceSoil>,
): Map<string, Set<CareKind>> {
  for (const [systemId, d] of soil) {
    if (!d.fresh) continue;
    const set = watched.get(systemId) ?? new Set<CareKind>();
    set.add("water");
    watched.set(systemId, set);
  }
  return watched;
}

/**
 * A pot's watch with its device reading: a node that watches wins; else a fresh device reading watches, and a stale
 * one says the device went quiet and the interval runs (a node's own view of why it isn't watching comes first).
 */
export function deviceWatchView(node: WatchView | undefined, d: DeviceSoil | undefined): WatchView | undefined {
  if (!d || node?.state === "watched") return node;
  if (!d.fresh && node) return node;
  return {
    state: d.fresh ? "watched" : "schedule",
    kind: "water",
    node_id: d.deviceId,
    node_name: d.deviceName,
    reason: d.fresh ? null : "offline",
    since: d.fresh ? null : d.at.toISOString(),
    source: "device",
  };
}
