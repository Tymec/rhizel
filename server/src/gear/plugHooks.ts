import type { PlugView } from "@rhizel/shared";
import type { Executor } from "../db/client.js";

/**
 * What a piece of equipment's plug says (MQ device readings placed on it), from a module this one must not import
 * (06 WS-DET-10: gear code is reachable from the safety side). Without the hook, no equipment has a plug.
 */
export type PlugHook = {
  /** The plug of each of these equipment that has one. */
  plugs(db: Executor, ids: string[], now: Date): Promise<Map<string, PlugView>>;
  /** The ones of these with a watts reading placed on them now. */
  wattsOn(db: Executor, ids: string[]): Promise<Set<string>>;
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
