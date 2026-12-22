import type { ActivityAction } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { plantHome } from "../care/logs.js";
import { clockIsVirtual, clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { activity, equipment, location, rack, seedBatch, system, vessel } from "../db/schema.js";
import { currentQueuedAt } from "../offline/idempotency.js";
import { currentActor } from "./context.js";

type Ref = { type: string; id: string; label: string };

export type ActivityInput = {
  action: ActivityAction;
  /** The plant / system / room it's about; the label is its name now. */
  target?: Ref;
  /** The record made or changed, when it isn't the target; type = the timeline id prefix. */
  entry?: { type: string; id: string };
  placeId?: string | null;
  data?: Record<string, unknown>;
  reason?: Record<string, unknown>;
  groupId?: string;
  /** From `stamp`: when the change was made, for an entry written after others that came of it. */
  time?: string;
};

/** The time an entry written now would get, kept as text (a Date would cut the microseconds that order entries). */
export async function stamp(ex: Executor): Promise<string> {
  if (clockIsVirtual()) return clockNow().toISOString();
  const [row] = (await ex.execute(sql`SELECT clock_timestamp()::text AS t`)) as unknown as { t: string }[];
  return row!.t;
}

/** One activity entry for the current actor, on the caller's executor (same transaction as the change). */
export async function record(ex: Executor, e: ActivityInput): Promise<string> {
  const actor = currentActor();
  if (!actor) throw new Error("activity: no actor");
  // A change made offline and synced later: the log can say "logged offline at 14:02".
  const late = currentQueuedAt();
  if (late) e = { ...e, data: { ...(e.data ?? {}), queued_at: late } };
  const [row] = await ex
    .insert(activity)
    .values({
      // clock_timestamp(), not now(): entries of one transaction keep the order they were written in.
      // The development clock's time instead while it's on (clock.ts).
      time: e.time ? sql`${e.time}::timestamptz` : clockIsVirtual() ? clockNow() : sql`clock_timestamp()`,
      actorType: actor.type,
      actorId: actor.id,
      actorLabel: actor.label,
      action: e.action,
      targetType: e.target?.type ?? null,
      targetId: e.target?.id ?? null,
      targetLabel: e.target?.label ?? null,
      entryType: e.entry?.type ?? null,
      entryId: e.entry?.id ?? null,
      placeId: e.placeId ?? null,
      data: e.data ?? {},
      // An assistant's own words go under `text`, beside an automation's coded reason if the call has one.
      reason: actor.reason ? { ...e.reason, text: actor.reason } : (e.reason ?? null),
      groupId: e.groupId ?? actor.groupId ?? null,
    })
    .returning({ id: activity.id });
  return row!.id;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields that differ, as {field: [before, after]}; null when nothing changed. */
export function changes<T extends object>(
  before: T,
  after: T,
  fields: readonly (keyof T)[],
): Record<string, [unknown, unknown]> | null {
  const out: Record<string, [unknown, unknown]> = {};
  for (const f of fields) if (!same(before[f], after[f])) out[String(f)] = [before[f] ?? null, after[f] ?? null];
  return Object.keys(out).length ? out : null;
}

type Placeable = "plant" | "system" | "vessel" | "location" | "rack" | "batch" | "equipment";

/** The room the thing is in now, for the place filter. */
export async function placeOf(ex: Executor, t: { type: Placeable; id: string }): Promise<string | null> {
  switch (t.type) {
    case "location": {
      const [r] = await ex.select({ id: location.id }).from(location).where(eq(location.id, t.id));
      return r?.id ?? null;
    }
    case "rack": {
      const [r] = await ex.select({ id: rack.locationId }).from(rack).where(eq(rack.id, t.id));
      return r?.id ?? null;
    }
    case "system": {
      const [r] = await ex.select({ id: system.locationId }).from(system).where(eq(system.id, t.id));
      return r?.id ?? null;
    }
    case "vessel": {
      const [r] = await ex.select({ id: vessel.locationId }).from(vessel).where(eq(vessel.id, t.id));
      return r?.id ?? null;
    }
    case "equipment": {
      const [r] = await ex.select({ id: equipment.locationId }).from(equipment).where(eq(equipment.id, t.id));
      return r?.id ?? null;
    }
    case "batch": {
      const [r] = await ex
        .select({ id: vessel.locationId })
        .from(seedBatch)
        .innerJoin(vessel, eq(vessel.id, seedBatch.vesselId))
        .where(eq(seedBatch.id, t.id));
      return r?.id ?? null;
    }
    case "plant": {
      const home = await plantHome(ex, t.id);
      return home ? placeOf(ex, home) : null;
    }
  }
}
