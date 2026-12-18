import type { EnvTarget } from "@rhizel/shared";
import type { Executor } from "../db/client.js";

/**
 * Other readings a target holds besides hand readings (MQ: external device values), kept by a module this one must
 * not import. Deleting a target deletes them in the same transaction; the delete question counts them.
 */
export type EnvTargetHook = {
  count(db: Executor, type: EnvTarget, ids: string[]): Promise<Map<string, number>>;
  remove(tx: Executor, type: EnvTarget, ids: string[]): Promise<void>;
};

const hooks = new Map<string, EnvTargetHook>();

/** Idempotent: registering the same name again replaces it. */
export function registerEnvTargetHook(name: string, hook: EnvTargetHook): void {
  hooks.set(name, hook);
}

export async function removeHooked(tx: Executor, type: EnvTarget, ids: string[]): Promise<void> {
  for (const h of hooks.values()) await h.remove(tx, type, ids);
}

export async function countHooked(db: Executor, type: EnvTarget, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const h of hooks.values())
    for (const [id, n] of await h.count(db, type, ids)) out.set(id, (out.get(id) ?? 0) + n);
  return out;
}
