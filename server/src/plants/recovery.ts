import {
  DEFAULT_RECOVERY_DAYS,
  effectiveProfile,
  type PlantRecovery,
  type Profile,
  type RecoveryInput,
  type RecoveryReason,
  type Species,
  type SpeciesStage,
  type SystemType,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { SETTLING_CHECK, withActor } from "../activity/context.js";
import { placeOf, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import { placement, plant, plantRecovery, plantStage, site, species, system, vessel } from "../db/schema.js";
import { ConflictError, HttpError } from "../errors.js";

type Row = typeof plantRecovery.$inferSelect;
const DAY = 86_400_000;

const RECOVERY_MESSAGES = {
  notSettling: "This plant isn't settling in",
  endBeforeStart: "That's before it started settling in",
  endInPast: "The new end has to be after today",
} as const;

const endOf = (r: Row) => r.endedAt ?? r.endsAt;
export const isActive = (r: Row, now: Date) => r.startedAt <= now && endOf(r) > now;

export function recoveryView(r: Row, now = clockNow()): PlantRecovery {
  return {
    started_at: r.startedAt.toISOString(),
    ends_at: r.endsAt.toISOString(),
    day: Math.floor((now.getTime() - r.startedAt.getTime()) / DAY) + 1,
    days: Math.round((r.endsAt.getTime() - r.startedAt.getTime()) / DAY),
    reason: r.reason as RecoveryReason,
  };
}

/** Every settling-in period of these plants, newest first. */
export async function recoveriesOf(tx: Executor, plantIds: string[]): Promise<Row[]> {
  if (!plantIds.length) return [];
  return tx
    .select()
    .from(plantRecovery)
    .where(inArray(plantRecovery.plantId, plantIds))
    .orderBy(desc(plantRecovery.startedAt));
}

async function target(tx: Executor, plantId: string) {
  const [p] = await tx.select({ name: plant.name }).from(plant).where(eq(plant.id, plantId));
  return {
    target: { type: "plant", id: plantId, label: p?.name ?? "" },
    placeId: await placeOf(tx, { type: "plant", id: plantId }),
  };
}

/** The species' (stage, then the plant's overrides) `recovery_days`, else the default. */
async function recoveryDays(tx: Executor, plantId: string): Promise<number> {
  const [p] = await tx
    .select({ data: species.data, overrides: plant.careOverrides })
    .from(plant)
    .innerJoin(species, eq(species.id, plant.speciesId))
    .where(eq(plant.id, plantId));
  if (!p) return DEFAULT_RECOVERY_DAYS;
  const [st] = await tx
    .select({ stage: plantStage.stage })
    .from(plantStage)
    .where(eq(plantStage.plantId, plantId))
    .orderBy(desc(plantStage.time))
    .limit(1);
  const profile = effectiveProfile(
    p.data as Species,
    (st?.stage ?? "growing") as SpeciesStage,
    p.overrides as Record<string, Profile>,
  );
  return profile.recovery_days ?? DEFAULT_RECOVERY_DAYS;
}

/** What `startRecovery` did, kept with the change that caused it so an undo can take it back. */
export type RecoveryEffect = {
  id: string;
  /** The period as it was before; null when it was made. */
  was: { started_at: string; ends_at: string; ended_at: string | null; settled_logged: boolean } | null;
  /** The period as `startRecovery` left it. */
  now: { started_at: string; ends_at: string; edited: boolean };
};

/**
 * Starts settling in at `at`. A period that overlaps the new one (still running at `at`, or starting before the
 * new end) is lengthened instead: the earlier start and the later end win.
 */
export async function startRecovery(
  tx: Executor,
  plantId: string,
  opts: { at: Date; reason: RecoveryReason; days?: number; maintenanceId?: string },
): Promise<RecoveryEffect | null> {
  const [p] = await tx.select({ status: plant.status }).from(plant).where(eq(plant.id, plantId));
  if (p?.status !== "alive") return null;
  const days = opts.days ?? (await recoveryDays(tx, plantId));
  const ends = new Date(opts.at.getTime() + days * DAY);
  const [open] = await tx
    .select()
    .from(plantRecovery)
    .where(
      and(
        eq(plantRecovery.plantId, plantId),
        lt(plantRecovery.startedAt, ends),
        sql`coalesce(${plantRecovery.endedAt}, ${plantRecovery.endsAt}) > ${opts.at.toISOString()}`,
      ),
    )
    .orderBy(desc(plantRecovery.startedAt))
    .limit(1);
  if (open) {
    const start = new Date(Math.min(open.startedAt.getTime(), opts.at.getTime()));
    const end = new Date(Math.max(open.endsAt.getTime(), ends.getTime()));
    if (start.getTime() === open.startedAt.getTime() && end.getTime() === open.endsAt.getTime()) return null;
    await tx
      .update(plantRecovery)
      .set({ startedAt: start, endsAt: end, endedAt: null, settledLogged: false })
      .where(eq(plantRecovery.id, open.id));
    await record(tx, {
      action: "plant.recovery_update",
      ...(await target(tx, plantId)),
      data: { reason: opts.reason, changes: { ends_at: [open.endsAt.toISOString(), end.toISOString()] } },
    });
    return {
      id: open.id,
      was: {
        started_at: open.startedAt.toISOString(),
        ends_at: open.endsAt.toISOString(),
        ended_at: open.endedAt?.toISOString() ?? null,
        settled_logged: open.settledLogged,
      },
      now: { started_at: start.toISOString(), ends_at: end.toISOString(), edited: open.edited },
    };
  }
  const [made] = await tx
    .insert(plantRecovery)
    .values({
      plantId,
      startedAt: opts.at,
      endsAt: ends,
      reason: opts.reason,
      maintenanceId: opts.maintenanceId ?? null,
    })
    .returning({ id: plantRecovery.id });
  await record(tx, {
    action: "plant.recovery_start",
    ...(await target(tx, plantId)),
    data: { reason: opts.reason, days, at: opts.at.toISOString() },
  });
  return {
    id: made!.id,
    was: null,
    now: { started_at: opts.at.toISOString(), ends_at: ends.toISOString(), edited: false },
  };
}

/**
 * Takes back what `startRecovery` did: the period it made goes, one it lengthened gets its dates back. "kept" when
 * the period was changed since (by the grower, or by a later repot), "gone" when it isn't there any more.
 */
export async function undoRecovery(tx: Executor, e: RecoveryEffect): Promise<"removed" | "restored" | "kept" | "gone"> {
  const [r] = await tx.select().from(plantRecovery).where(eq(plantRecovery.id, e.id)).for("update");
  if (!r) return "gone";
  const untouched =
    r.edited === e.now.edited &&
    r.endedAt === null &&
    r.startedAt.toISOString() === e.now.started_at &&
    r.endsAt.toISOString() === e.now.ends_at;
  if (!untouched) return "kept";
  if (!e.was) {
    await tx.delete(plantRecovery).where(eq(plantRecovery.id, r.id));
    return "removed";
  }
  await tx
    .update(plantRecovery)
    .set({
      startedAt: new Date(e.was.started_at),
      endsAt: new Date(e.was.ends_at),
      endedAt: e.was.ended_at ? new Date(e.was.ended_at) : null,
      settledLogged: e.was.settled_logged,
    })
    .where(eq(plantRecovery.id, r.id));
  return "restored";
}

/** A repot logged on a plant settles it; logged on a system or vessel, it settles every living plant there. */
export async function startForRepot(
  tx: Executor,
  scope: { type: string; id: string },
  at: Date,
  maintenanceId: string,
): Promise<void> {
  let ids: string[];
  if (scope.type === "plant") ids = [scope.id];
  else {
    const rows = await tx
      .select({ id: placement.plantId })
      .from(placement)
      .leftJoin(site, eq(site.id, placement.siteId))
      .innerJoin(plant, eq(plant.id, placement.plantId))
      .where(
        and(
          isNull(placement.validTo),
          eq(plant.status, "alive"),
          scope.type === "system" ? eq(site.systemId, scope.id) : eq(placement.vesselId, scope.id),
        ),
      );
    ids = rows.map((r) => r.id);
  }
  for (const id of ids) {
    const [p] = await tx.select({ tracking: plant.tracking }).from(plant).where(eq(plant.id, id));
    if (p?.tracking === "display") continue;
    await startRecovery(tx, id, { at, reason: "repot", maintenanceId });
  }
}

/** Deleting a repot log removes the periods it started, unless the grower changed them since. */
export async function removeForMaintenance(tx: Executor, maintenanceId: string): Promise<void> {
  const rows = await tx
    .delete(plantRecovery)
    .where(and(eq(plantRecovery.maintenanceId, maintenanceId), eq(plantRecovery.edited, false)))
    .returning();
  for (const r of rows)
    await record(tx, {
      action: "plant.recovery_end",
      ...(await target(tx, r.plantId)),
      data: { reason: r.reason, removed: true },
    });
}

const SYSTEM_MEDIUM: Partial<Record<SystemType, string>> = {
  soil_pot: "soil",
  hydroculture: "leca",
  dwc: "water",
  kratky: "water",
  water_culture: "water",
  rdwc: "water",
};

/** What the roots sit in at a place: a vessel's medium, or what its system type implies. */
export async function mediumOf(
  tx: Executor,
  where: { system_id?: string; vessel_id?: string } | null,
): Promise<string | null> {
  if (!where) return null;
  if (where.vessel_id) {
    const [v] = await tx.select({ medium: vessel.medium }).from(vessel).where(eq(vessel.id, where.vessel_id));
    return v?.medium ?? null;
  }
  if (where.system_id) {
    const [s] = await tx.select({ type: system.type }).from(system).where(eq(system.id, where.system_id));
    return s ? (SYSTEM_MEDIUM[s.type as SystemType] ?? null) : null;
  }
  return null;
}

async function activeRow(tx: Executor, plantId: string, now: Date): Promise<Row> {
  const rows = await recoveriesOf(tx, [plantId]);
  const r = rows.find((x) => isActive(x, now));
  if (!r) throw new ConflictError(RECOVERY_MESSAGES.notSettling);
  return r;
}

/** The grower's start / extend / end. */
export async function setRecovery(tx: Executor, plantId: string, input: RecoveryInput, now = clockNow()) {
  const [p] = await tx.select({ status: plant.status }).from(plant).where(eq(plant.id, plantId));
  if (!p) throw new HttpError(404, "not_found", "No such plant");
  if (p.status !== "alive") throw new ConflictError("This plant has ended");
  if (input.action === "start") {
    await startRecovery(tx, plantId, { at: input.at ? new Date(input.at) : now, reason: "manual", days: input.days });
    return;
  }
  const r = await activeRow(tx, plantId, now);
  if (input.action === "extend") {
    const end = input.until
      ? new Date(Date.parse(`${input.until}T00:00:00Z`) + DAY)
      : new Date(r.endsAt.getTime() + (input.days ?? 7) * DAY);
    if (end <= now) throw new HttpError(400, "invalid_input", RECOVERY_MESSAGES.endInPast);
    await tx.update(plantRecovery).set({ endsAt: end, edited: true }).where(eq(plantRecovery.id, r.id));
    await record(tx, {
      action: "plant.recovery_update",
      ...(await target(tx, plantId)),
      data: { reason: r.reason, changes: { ends_at: [r.endsAt.toISOString(), end.toISOString()] } },
    });
    return;
  }
  const at = input.at ? new Date(input.at) : now;
  if (at < r.startedAt) throw new HttpError(400, "invalid_input", RECOVERY_MESSAGES.endBeforeStart);
  await tx
    .update(plantRecovery)
    .set({ endedAt: at, edited: true, settledLogged: true })
    .where(eq(plantRecovery.id, r.id));
  await record(tx, {
    action: "plant.recovery_end",
    ...(await target(tx, plantId)),
    data: { reason: r.reason, early: true, at: at.toISOString() },
  });
}

/** Scheduler: periods that ran out are written to the activity log once, by the system. */
export async function logSettled(db: Db, now = clockNow()): Promise<number> {
  return withActor(SETTLING_CHECK, () =>
    db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(plantRecovery)
        .where(
          and(isNull(plantRecovery.endedAt), lte(plantRecovery.endsAt, now), eq(plantRecovery.settledLogged, false)),
        )
        .for("update", { skipLocked: true });
      for (const r of rows) {
        await tx.update(plantRecovery).set({ settledLogged: true }).where(eq(plantRecovery.id, r.id));
        const [p] = await tx.select({ status: plant.status }).from(plant).where(eq(plant.id, r.plantId));
        if (p?.status !== "alive") continue;
        await record(tx, {
          action: "plant.recovery_end",
          ...(await target(tx, r.plantId)),
          data: { reason: r.reason, at: r.endsAt.toISOString() },
        });
      }
      return rows.length;
    }),
  );
}

export type SettlingBadge = { plant: string; day: number; days: number };

/** Plants settling in now, keyed by "plant:<id>" and by their home ("system:<id>" / "vessel:<id>"), first come first. */
export async function settlingByScope(tx: Executor, now = clockNow()): Promise<Map<string, SettlingBadge>> {
  const rows = await tx
    .select({
      r: plantRecovery,
      name: plant.name,
      systemId: site.systemId,
      vesselId: placement.vesselId,
    })
    .from(plantRecovery)
    .innerJoin(plant, and(eq(plant.id, plantRecovery.plantId), eq(plant.status, "alive")))
    .leftJoin(placement, and(eq(placement.plantId, plant.id), isNull(placement.validTo)))
    .leftJoin(site, eq(site.id, placement.siteId))
    .where(
      and(
        lte(plantRecovery.startedAt, now),
        sql`coalesce(${plantRecovery.endedAt}, ${plantRecovery.endsAt}) > ${now.toISOString()}`,
      ),
    )
    .orderBy(plant.name);
  const out = new Map<string, SettlingBadge>();
  for (const x of rows) {
    const v = recoveryView(x.r, now);
    const badge = { plant: x.name, day: v.day, days: v.days };
    for (const k of [
      `plant:${x.r.plantId}`,
      x.systemId ? `system:${x.systemId}` : null,
      x.vesselId ? `vessel:${x.vesselId}` : null,
    ])
      if (k && !out.has(k)) out.set(k, badge);
  }
  return out;
}
