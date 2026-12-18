import type { EnvSource, PlugView } from "@rhizel/shared";
import type { Executor } from "../db/client.js";
import { latestEnvMany } from "../env/readings.js";

/** A heater's newest probe value: a hand reading or a device's, whichever is newer. */
export type ProbeLatest = { value: number; time: string; source: EnvSource; stale?: boolean };

/**
 * What a piece of equipment's plug and probe say (MQ device readings placed on it), from a module this one must not
 * import (06 WS-DET-10: gear code is reachable from the safety side). Without the hook, no equipment has a plug and
 * probes are hand readings only.
 */
export type PlugHook = {
  /** The plug of each of these equipment that has one. */
  plugs(db: Executor, ids: string[], now: Date): Promise<Map<string, PlugView>>;
  /** The ones of these with a watts reading placed on them now. */
  wattsOn(db: Executor, ids: string[]): Promise<Set<string>>;
  /** The newest probe value of each of these, hand or device. */
  probes(db: Executor, ids: string[], now: Date): Promise<Map<string, ProbeLatest>>;
};

let hook: PlugHook | null = null;

/** Idempotent: registering again replaces it. */
export function registerPlugHook(h: PlugHook): void {
  hook = h;
}

export const plugsOf = (db: Executor, ids: string[], now: Date) =>
  hook && ids.length ? hook.plugs(db, ids, now) : Promise.resolve(new Map<string, PlugView>());

export const wattsReadingsOn = (db: Executor, ids: string[]) =>
  hook && ids.length ? hook.wattsOn(db, ids) : Promise.resolve(new Set<string>());

/** The newest probe value of each of these heaters (hand readings only without the hook). */
export async function probesOf(db: Executor, ids: string[], now: Date): Promise<Map<string, ProbeLatest>> {
  if (!ids.length) return new Map();
  if (hook) return hook.probes(db, ids, now);
  const hand = await latestEnvMany(db, "equipment", ids, "probe_c");
  return new Map([...hand].map(([id, r]) => [id, { ...r, source: "hand" as const }]));
}
