import {
  type BringBackInput,
  type BringBackOptions,
  initialStatus,
  type Layout,
  type MoveResult,
  type PlacementTarget,
  siteLabel,
  todayIn,
} from "@rhizel/shared";
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, notInArray, or, type SQL } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { type ActivityRow, markUndone, newestEntry, undoesRef } from "../activity/undone.js";
import { ensureTemplateRules } from "../care/rules.js";
import { clockNow } from "../clock.js";
import type { Db, Executor, Tx } from "../db/client.js";
import { careRule, healthIssue, placement, plant, seedBatch, site, system, task, vessel } from "../db/schema.js";
import { ConflictError } from "../errors.js";
import { pruneServesOf } from "../gear/equipment.js";
import { reachChanged } from "../gear/reach.js";
import { assertPlaceable, OCCUPANCY_MESSAGES } from "../places/occupancy.js";
import { effectiveRisk, setStatus } from "../places/service.js";
import { mediumOf, startRecovery } from "./recovery.js";
import { getPlantView, lockPlant, plantRef, whereRef } from "./service.js";

export const BRING_BACK_MESSAGES = {
  alive: "This plant is already back",
  placeGone: "Its old place is gone. Bring it back without a place.",
} as const;

/** The note ending adds to the issues it resolves (logs.ts `resolveEndedIssues`). */
const ENDED_NOTE = "plant ended";

type PlantRow = typeof plant.$inferSelect;
type PlacementRow = typeof placement.$inferSelect;

export type OldPlace = {
  row: PlacementRow;
  target: PlacementTarget;
  /** The system or vessel it is in. */
  homeId: string;
  label: string;
  takenBy: string | null;
  gone: boolean;
  revives: boolean;
};

/**
 * The placement that closed when the plant left it at `leftAt` (it ended, or moved on), and what became of the place
 * since; null when it wasn't placed then. `lock` holds the place until commit.
 */
export async function oldPlaceOf(
  db: Executor,
  plantId: string,
  leftAt: Date,
  opts: { lock?: boolean; placementId?: string } = {},
): Promise<OldPlace | null> {
  const lock = !!opts.lock;
  const [closed] = await db
    .select()
    .from(placement)
    .where(
      and(
        eq(placement.plantId, plantId),
        eq(placement.validTo, leftAt),
        opts.placementId ? eq(placement.id, opts.placementId) : undefined,
      ),
    )
    .orderBy(desc(placement.validFrom))
    .limit(1);
  if (!closed) return null;
  // Plants that already shared the pot or vessel with this one. A start can be backdated to when the plant was bought,
  // so one added after it left is never among them.
  const sharedWith = (home: SQL) =>
    db
      .select({ id: placement.plantId })
      .from(placement)
      .innerJoin(plant, eq(plant.id, placement.plantId))
      .where(
        and(
          home,
          lt(plant.createdAt, leftAt),
          lt(placement.validFrom, leftAt),
          or(isNull(placement.validTo), gt(placement.validTo, closed.validFrom)),
        ),
      );
  // Anything else that used it after this plant left: it did not empty with this plant.
  const usedSince = (home: SQL) =>
    and(
      home,
      ne(placement.plantId, plantId),
      or(isNull(placement.validTo), gt(placement.validTo, leftAt)),
      notInArray(placement.plantId, sharedWith(home)),
    );

  if (closed.vesselId) {
    const q = db.select().from(vessel).where(eq(vessel.id, closed.vesselId));
    const [v] = lock ? await q.for("update") : await q;
    let gone = !v;
    let revives = false;
    if (v && v.status !== "active") {
      const [plants] = await db
        .select({ id: placement.id })
        .from(placement)
        .where(usedSince(eq(placement.vesselId, v.id)))
        .limit(1);
      const batches = await db.select().from(seedBatch).where(eq(seedBatch.vesselId, v.id));
      const sown = batches.some((b) => b.status === "active" || (b.doneAt !== null && b.doneAt > leftAt));
      revives = !plants && !sown;
      gone = !revives;
    }
    return {
      row: closed,
      target: { type: "vessel", id: closed.vesselId },
      homeId: closed.vesselId,
      label: v?.name ?? "",
      takenBy: null,
      gone,
      revives,
    };
  }

  const q = db
    .select({ site, system })
    .from(site)
    .innerJoin(system, eq(system.id, site.systemId))
    .where(eq(site.id, closed.siteId!));
  const [found] = lock ? await q.for("update") : await q;
  if (!found) return null;
  const { site: spot, system: sys } = found;
  const layout = sys.layout as Layout;
  const grid = layout.type === "grid";
  const siteIds = db.select({ id: site.id }).from(site).where(eq(site.systemId, sys.id));
  const inPot = inArray(placement.siteId, siteIds);
  // A grid spot takes one plant. A pot can hold several, but a plant that moved in since has taken it over.
  const [there] = await db
    .select({ name: plant.name })
    .from(placement)
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(
      and(
        ne(placement.plantId, plantId),
        isNull(placement.validTo),
        grid ? eq(placement.siteId, spot.id) : usedSince(inPot),
      ),
    )
    .orderBy(asc(placement.validFrom))
    .limit(1);
  let gone = spot.status !== "active";
  let revives = false;
  if (!gone && sys.status === "retired") {
    // Only a pot comes back with its plant; retiring a whole grid system was about the system.
    const [used] = await db.select({ id: placement.id }).from(placement).where(usedSince(inPot)).limit(1);
    revives = !grid && !used;
    gone = !revives;
  }
  return {
    row: closed,
    target: { type: "site", id: spot.id },
    homeId: sys.id,
    label: grid ? `${sys.name} · spot ${siteLabel(layout, spot.siteKey)}` : sys.name,
    takenBy: there?.name ?? null,
    gone,
    revives,
  };
}

export async function bringBackOptions(db: Db, id: string): Promise<BringBackOptions> {
  return db.transaction(async (tx) => {
    const row = await lockPlant(tx, id);
    if (row.status === "alive") throw new ConflictError(BRING_BACK_MESSAGES.alive);
    const old = await oldPlaceOf(tx, id, row.endedAt!);
    return {
      old_place: old && {
        target: old.target,
        label: old.label,
        taken_by: old.takenBy,
        gone: old.gone,
        revives: old.revives,
      },
    };
  });
}

/** Un-archives the vessel, or un-retires the pot, that emptied with this plant. */
async function revive(tx: Tx, old: OldPlace): Promise<void> {
  if (old.target.type === "vessel") {
    const [v] = await tx.update(vessel).set({ status: "active" }).where(eq(vessel.id, old.homeId)).returning();
    await ensureTemplateRules(tx, { type: "vessel", id: v!.id });
    await reachChanged(tx, { vessels: [v!.id], areas: [v!.areaId] });
    await record(tx, {
      action: "vessel.update",
      target: { type: "vessel", id: v!.id, label: v!.name },
      placeId: v!.locationId,
      data: { changes: changes({ status: "archived" }, { status: "active" }, ["status"]) },
    });
    return;
  }
  const [sys] = await tx.select().from(system).where(eq(system.id, old.homeId)).for("update");
  // Water safety: anything that can leak passes its leak test again, as when it was new.
  const to = initialStatus(effectiveRisk(sys!));
  await setStatus(tx, sys!, to, { retiredAt: null });
  await ensureTemplateRules(tx, { type: "system", id: sys!.id });
  await reachChanged(tx, { systems: [sys!.id] });
  await record(tx, {
    action: "system.update",
    target: { type: "system", id: sys!.id, label: sys!.name },
    placeId: sys!.locationId,
    data: { changes: { status: ["retired", to] } },
  });
}

/** Reopens the issues that ending resolved, not ones resolved before it or noted afterwards. */
async function reopenIssues(tx: Tx, row: PlantRow, end: ActivityRow | null): Promise<number> {
  const ids = (end?.data as { resolved_issues?: string[] } | undefined)?.resolved_issues ?? [];
  if (ids.length === 0) return 0;
  const issues = await tx
    .select()
    .from(healthIssue)
    .where(and(eq(healthIssue.plantId, row.id), inArray(healthIssue.id, ids)))
    .for("update");
  let n = 0;
  for (const i of issues) {
    // Still as ending left it: resolved at the end (never before it started).
    if (i.resolvedAt?.getTime() !== Math.max(i.startedAt.getTime(), row.endedAt!.getTime())) continue;
    const note =
      i.note === ENDED_NOTE
        ? null
        : i.note?.endsWith(`\n${ENDED_NOTE}`)
          ? i.note.slice(0, -ENDED_NOTE.length - 1)
          : i.note;
    await tx.update(healthIssue).set({ resolvedAt: null, note }).where(eq(healthIssue.id, i.id));
    n++;
  }
  return n;
}

/** A later bring back starts care from today: reminder clocks restart and one-off tasks that ran late are dropped. */
async function restartCare(
  tx: Tx,
  scopes: { type: "plant" | "system" | "vessel"; id: string }[],
  now: Date,
  tz: string,
) {
  const today = todayIn(tz, now);
  for (const s of scopes) {
    await tx
      .update(careRule)
      .set({ anchorAt: now, snoozedUntil: null })
      .where(and(eq(careRule.scopeType, s.type), eq(careRule.scopeId, s.id)));
    await tx
      .update(task)
      .set({ state: "skipped", closedBy: "grower", doneAt: now })
      .where(
        and(
          eq(task.scopeType, s.type),
          eq(task.scopeId, s.id),
          inArray(task.state, ["open", "snoozed"]),
          lt(task.due, today),
          // Put off to a day still to come: not late.
          or(isNull(task.snoozedUntil), lt(task.snoozedUntil, today)),
        ),
      );
  }
}

/** Undoes ending a plant (`undo`: exactly), or brings it back later. Never moves another plant. */
export async function bringBackPlant(db: Db, id: string, input: BringBackInput, timeZone: string): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    await bringBackIn(tx, id, input, timeZone);
    return { plant: await getPlantView(tx, id), emptied_vessel: null };
  });
}

/** `bringBackPlant` inside the caller's transaction. With `undo` the ending's entry is marked undone by the new one. */
export async function bringBackIn(
  tx: Tx,
  id: string,
  input: BringBackInput,
  timeZone: string,
): Promise<{ entryId: string; old: OldPlace | null; reopened: number }> {
  const row = await lockPlant(tx, id);
  if (row.status === "alive") throw new ConflictError(BRING_BACK_MESSAGES.alive);
  const now = clockNow();
  const endedAt = row.endedAt!;
  const at = new Date(Math.max(now.getTime(), endedAt.getTime()));
  const old = await oldPlaceOf(tx, id, endedAt, { lock: true });
  const target = input.undo ? (old?.target ?? null) : (input.target ?? null);
  const back = old && target && target.type === old.target.type && target.id === old.target.id ? old : null;

  if (back) {
    if (back.gone) throw new ConflictError(BRING_BACK_MESSAGES.placeGone);
    if (back.takenBy) throw new ConflictError(OCCUPANCY_MESSAGES.siteTaken(back.label, back.takenBy));
    if (back.revives) await revive(tx, back);
  }
  let room: string | null = null;
  if (target) room = (await assertPlaceable(tx, target)).location_id;

  await tx.update(plant).set({ status: "alive", endedAt: null, endReason: null }).where(eq(plant.id, id));
  if (input.undo) {
    // The same placement opens again, so the history reads as if it never ended.
    if (old) await tx.update(placement).set({ validTo: null }).where(eq(placement.id, old.row.id));
  } else if (target) {
    await tx.insert(placement).values({
      plantId: id,
      siteId: target.type === "site" ? target.id : null,
      vesselId: target.type === "vessel" ? target.id : null,
      validFrom: at,
    });
    await pruneServesOf(tx, "plant", [id], room!);
  }
  const ending = input.undo ? await newestEntry(tx, "plant.end", id) : null;
  const reopened = input.undo ? await reopenIssues(tx, row, ending) : 0;
  const view = await getPlantView(tx, id);
  if (!input.undo) {
    const revived = back?.revives
      ? [{ type: back.target.type === "vessel" ? ("vessel" as const) : ("system" as const), id: back.homeId }]
      : [];
    await restartCare(tx, [{ type: "plant", id }, ...revived], now, timeZone);
  }
  const entryId = await record(tx, {
    action: "plant.bring_back",
    target: plantRef(view),
    placeId: view.placement?.location_id ?? null,
    data: {
      changes: { status: [row.status, "alive"] },
      undo: !!input.undo,
      status: row.status,
      reason: row.endReason,
      ended_at: endedAt.toISOString(),
      at: at.toISOString(),
      to: whereRef(view.placement),
      ...(reopened > 0 && { reopened }),
      ...undoesRef(ending),
    },
  });
  if (ending) await markUndone(tx, ending.id, entryId);
  // Into another medium than it left (soil → LECA, …): it settles in, like after a move.
  if (!input.undo && target && old && !back && row.tracking !== "display") {
    const from = await mediumOf(
      tx,
      old.target.type === "vessel" ? { vessel_id: old.homeId } : { system_id: old.homeId },
    );
    const to = view.placement
      ? await mediumOf(
          tx,
          view.placement.type === "vessel"
            ? { vessel_id: view.placement.vessel_id }
            : { system_id: view.placement.system_id },
        )
      : null;
    if (from && to && from !== to) await startRecovery(tx, id, { at, reason: "medium_change" });
  }
  return { entryId, old, reopened };
}
