import {
  type Layout,
  UNDO_MESSAGES as M,
  type SpeciesStage,
  siteLabel,
  type UndoAction,
  type UndoBlock,
  type UndoLine,
  type UndoRef,
  wordList,
} from "@rhizel/shared";
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { heatAfterCountUndone } from "../care/heatTasks.js";
import { clockNow } from "../clock.js";
import type { Executor, Tx } from "../db/client.js";
import {
  activity,
  alert,
  batchCount,
  binding,
  careRule,
  commissioning,
  envReading,
  equipment,
  equipmentServes,
  extMapping,
  extSample,
  guide,
  harvest,
  healthScore,
  journalEntry,
  lightBeside,
  location,
  maintenance,
  manualReading,
  photo,
  placement,
  plant,
  plantRecovery,
  plantStage,
  productUse,
  purchaseShare,
  reservoir,
  seedBatch,
  site,
  system,
  systemLog,
  target,
  task,
  vessel,
  wish,
} from "../db/schema.js";
import { pruneServesOf } from "../gear/equipment.js";
import { reachChanged, syncPeriods } from "../gear/reach.js";
import { guidePlace } from "../guides/place.js";
import { changedBy, findGuide, type GuideSnapshot, nextUpdatedAt, removeGuide, snapshotOf } from "../guides/service.js";
import { deleteOwnedPhotos } from "../photos/store.js";
import { deleteLocationIn } from "../places/rooms.js";
import { bringBackIn, oldPlaceOf } from "../plants/bringBack.js";
import { type RecoveryEffect, undoRecovery } from "../plants/recovery.js";
import {
  type AddUndo,
  currentStage,
  getPlantView,
  loadSpecies,
  lockPlant,
  type MoveUndo,
  openPlacement,
  plantRef,
  whereRef,
} from "../plants/service.js";
import {
  batchTarget,
  graduationOwn,
  historyOf,
  seedlingsLeft,
  takeBackGraduation,
  ungraduateIn,
} from "../propagation/batches.js";
import { putBackIn } from "../wishes/service.js";
import { placeOf, record } from "./record.js";
import { targetOf } from "./undoable.js";
import { type ActivityRow, markUndone, newestEntry, undoesRef } from "./undone.js";

export type PartRow = ActivityRow & { action: UndoAction };

/** One part undone: its new entry and what to tell the grower. */
export type Done = {
  entryId: string;
  changes: UndoLine[];
  stays: UndoLine[];
  /** A seedling back in its batch, so several can be told in one line. */
  seedling?: { batchId: string; batch: string; plant: string; photos: number; reopened: boolean };
  /** Photo files to remove once the undo is committed. */
  files?: string[];
};

class Refusal extends Error {
  constructor(readonly block: UndoBlock) {
    super(block.why);
  }
}
const refuse = (why: string, next: string | null = null, open: UndoRef | null = null) =>
  new Refusal({ why, next, open });
export const isBlock = (err: unknown): UndoBlock | null => (err instanceof Refusal ? err.block : null);

const DELETED_NOTES = "Notes you had deleted go with it.";

type PlantRow = typeof plant.$inferSelect;
type Count = [n: number, one: string, many: string];
const many = ([n, one, more]: Count) => `${n} ${n === 1 ? one : more}`;
const inWords = (counts: Count[]) => counts.filter(([n]) => n > 0).map(many);

const countRows = async (tx: Executor, table: PgTable, where: SQL | undefined): Promise<number> =>
  tx.$count(table, where);
/** Rows of a table that names what it is about by type and id. */
const about = (type: PgColumn, id: PgColumn, t: string, ids: string[]) => and(eq(type, t), inArray(id, ids));

/** Undoes one part inside its savepoint: throws a `Refusal` (or one of the app's own errors) when it can't. */
export async function undoPart(tx: Tx, e: PartRow, group: ActivityRow[], timeZone: string): Promise<Done> {
  const done = await (() => {
    switch (e.action) {
      case "plant.move":
        return undoMove(tx, e);
      case "plant.stage":
        return undoStage(tx, e);
      case "plant.end":
        return undoEnd(tx, e, timeZone);
      case "plant.create":
        return group.some((m) => m.action === "batch.graduate") ? undoSeedling(tx, e) : undoAdd(tx, e);
      case "batch.count":
        return undoCount(tx, e);
      case "batch.graduate":
        return undoGraduation(tx, e);
      case "guide.create":
        return undoGuideAdd(tx, e);
      case "guide.update":
        return undoGuideChange(tx, e);
      case "guide.delete":
        return undoGuideDelete(tx, e);
    }
  })();
  // Bringing back and putting back in the batch mark the entry themselves; this makes sure it is this one.
  await markUndone(tx, e.id, done.entryId);
  const [marked] = await tx.select({ by: activity.undoneBy }).from(activity).where(eq(activity.id, e.id));
  if (marked?.by !== done.entryId) throw refuse(M.already);
  return done;
}

// ------------------------------------------------------------------------------------------ helpers

const nameOf = (e: ActivityRow) => e.targetLabel ?? "";

/** The plant of the entry, locked; refused when it is gone. */
async function thePlant(tx: Tx, e: ActivityRow): Promise<PlantRow> {
  const [row] = await tx.select({ id: plant.id }).from(plant).where(eq(plant.id, e.targetId!));
  if (!row) throw refuse(M.plantGone(nameOf(e)));
  return lockPlant(tx, row.id);
}

async function aLivingPlant(tx: Tx, e: ActivityRow): Promise<PlantRow> {
  const row = await thePlant(tx, e);
  if (row.status !== "alive") throw refuse(M.ended(row.name), M.endedNext, plantRef(row));
  return row;
}

/** What was logged on the plant after the change: it is kept, and the check says so. */
async function keptSince(tx: Executor, p: PlantRow, since: Date): Promise<UndoLine[]> {
  const notes = await countRows(
    tx,
    journalEntry,
    and(eq(journalEntry.plantId, p.id), isNull(journalEntry.deletedAt), gt(journalEntry.time, since)),
  );
  const photos = await countRows(
    tx,
    photo,
    and(eq(photo.ownerType, "plant"), eq(photo.ownerId, p.id), gt(photo.createdAt, since)),
  );
  const logs = await countRows(
    tx,
    maintenance,
    and(eq(maintenance.scopeType, "plant"), eq(maintenance.scopeId, p.id), gt(maintenance.createdAt, since)),
  );
  const harvests = await countRows(tx, harvest, and(eq(harvest.plantId, p.id), gt(harvest.time, since)));
  const scores = await countRows(tx, healthScore, and(eq(healthScore.plantId, p.id), gt(healthScore.time, since)));
  const lines: Count[] = [
    [notes, "note written since", "notes written since"],
    [photos, "photo added since", "photos added since"],
    [logs, "care log since", "care logs since"],
    [harvests, "harvest since", "harvests since"],
    [scores, "health score since", "health scores since"],
  ];
  return lines
    .filter(([n]) => n > 0)
    .map((c) => ({ text: many(c), detail: `${c[0] === 1 ? "It stays" : "They stay"} on ${p.name}.` }));
}

type PlaceWords = {
  name: string;
  spot: string | null;
  /** The pot, tray or system itself, which care is logged on. */
  home: { type: "vessel" | "system"; id: string; name: string };
};

/** Where a placement is, in words: "Window pot 2", or "Kitchen rail, spot 3" with its own "Spot 3 on Kitchen rail". */
async function placeWords(tx: Executor, id: string | null): Promise<PlaceWords | null> {
  if (!id) return null;
  const [r] = await tx
    .select({
      vesselId: vessel.id,
      vessel: vessel.name,
      systemId: system.id,
      system: system.name,
      layout: system.layout,
      key: site.siteKey,
    })
    .from(placement)
    .leftJoin(vessel, eq(vessel.id, placement.vesselId))
    .leftJoin(site, eq(site.id, placement.siteId))
    .leftJoin(system, eq(system.id, site.systemId))
    .where(eq(placement.id, id));
  if (!r) return null;
  if (r.vessel !== null)
    return { name: r.vessel, spot: null, home: { type: "vessel", id: r.vesselId!, name: r.vessel } };
  const home = { type: "system" as const, id: r.systemId!, name: r.system! };
  const label = siteLabel(r.layout as Layout, r.key!);
  if (!label) return { name: r.system!, spot: null, home };
  return {
    name: `${r.system}, ${/^(Spot|Slot|Row) /.test(label) ? label[0]!.toLowerCase() + label.slice(1) : label}`,
    spot: `${label} on ${r.system}`,
    home,
  };
}

/** Care logged on the place a plant is about to leave: the plant's page shows it no more, so the check says so. */
async function keptOnPlace(tx: Executor, p: PlantRow, place: PlaceWords | null, since: Date): Promise<UndoLine[]> {
  if (!place) return [];
  const { type, id, name } = place.home;
  const logs = await countRows(
    tx,
    maintenance,
    and(about(maintenance.scopeType, maintenance.scopeId, type, [id]), gt(maintenance.time, since)),
  );
  const readings = await countRows(
    tx,
    manualReading,
    and(about(manualReading.scopeType, manualReading.scopeId, type, [id]), gt(manualReading.time, since)),
  );
  const lines: Count[] = [
    [logs, `care log on ${name} since`, `care logs on ${name} since`],
    [readings, `reading on ${name} since`, `readings on ${name} since`],
  ];
  return lines
    .filter(([n]) => n > 0)
    .map((c) => ({ text: many(c), detail: `${c[0] === 1 ? "It stays" : "They stay"} there, not with ${p.name}.` }));
}

/** Plants that stood in the same spot while this one was away: both keep those days there. */
async function inBetween(tx: Executor, p: PlantRow, placementId: string, leftAt: Date): Promise<UndoLine[]> {
  const place = await placeWords(tx, placementId);
  if (!place?.spot) return [];
  const [own] = await tx.select().from(placement).where(eq(placement.id, placementId));
  const rows = await tx
    .selectDistinct({ id: plant.id, name: plant.name })
    .from(placement)
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(and(eq(placement.siteId, own!.siteId!), ne(placement.plantId, p.id), gt(placement.validTo, leftAt)))
    .orderBy(asc(plant.name), asc(plant.id));
  return rows.map((o) => ({
    text: `${o.name} was in ${place.name} in between`,
    detail: "It keeps those days there too, so both count for them.",
  }));
}

const RECOVERY_LINES = {
  removed: { changes: [{ text: "Settling in, started by the move, is removed" }], stays: [] },
  restored: { changes: [{ text: "Settling in goes back to its earlier dates" }], stays: [] },
  kept: {
    changes: [],
    stays: [{ text: "Settling in", detail: "It was changed after the move, so it stays as it is." }],
  },
  gone: { changes: [], stays: [] },
} as const satisfies Record<string, { changes: UndoLine[]; stays: UndoLine[] }>;

async function takeBackRecovery(tx: Executor, effect: RecoveryEffect | null) {
  return RECOVERY_LINES[effect ? await undoRecovery(tx, effect) : "gone"];
}

// ------------------------------------------------------------------------------------------ move

async function undoMove(tx: Tx, e: PartRow): Promise<Done> {
  const p = await aLivingPlant(tx, e);
  const d = e.data as { at: string; undo: MoveUndo; from: { label: string } | null };
  const ref = plantRef(p);
  const open = await openPlacement(tx, p.id);
  const newest = await newestEntry(tx, "plant.move", p.id);
  if (newest && newest.id !== e.id) throw refuse(M.movedLater(p.name), M.undoLaterFirst, ref);
  if ((open?.id ?? null) !== d.undo.to) throw refuse(M.movedLater(p.name), M.instead("plant.move"), ref);
  const before = await getPlantView(tx, p.id);
  const left = await placeWords(tx, d.undo.to);
  const back = await placeWords(tx, d.undo.from);
  const between = d.undo.from ? await inBetween(tx, p, d.undo.from, new Date(d.at)) : [];

  if (open) await tx.delete(placement).where(eq(placement.id, open.id));
  if (d.undo.from) {
    const old = await oldPlaceOf(tx, p.id, new Date(d.at), { lock: true, placementId: d.undo.from });
    const place = back?.name ?? d.from?.label ?? "";
    if (!old) throw refuse(M.placeGone(place), M.instead("plant.move"), ref);
    if (old.takenBy) throw refuse(M.placeTaken(place, old.takenBy), M.placeTakenNext(old.takenBy), ref);
    // Bringing a retired pot back to life is more than undoing a move: that is the grower's to do.
    if (old.gone || old.revives) throw refuse(M.placeRetired(place), M.instead("plant.move"), ref);
    await tx.update(placement).set({ validTo: null }).where(eq(placement.id, d.undo.from));
  }

  const settling = await takeBackRecovery(tx, d.undo.recovery);
  const view = await getPlantView(tx, p.id);
  const gear = await takeBackPicks(tx, p.id, view.placement?.location_id ?? null, before, d.undo.dropped);
  const entryId = await record(tx, {
    action: "change.undo",
    target: ref,
    placeId: view.placement?.location_id ?? before.placement?.location_id ?? null,
    data: { ...undoesRef(e), from: whereRef(before.placement), to: whereRef(view.placement) },
  });
  return {
    entryId,
    changes: [
      back
        ? { text: `${p.name} goes back to ${back.name}`, detail: "As if it never left: its days there keep counting." }
        : { text: `${p.name} has no place again`, detail: "As before the move." },
      ...(left?.spot ? [{ text: `${left.spot} is free again` }] : []),
      ...settling.changes,
      ...gear.changes,
    ],
    stays: [
      ...gear.stays,
      ...settling.stays,
      ...between,
      ...(await keptSince(tx, p, e.time)),
      ...(await keptOnPlace(tx, p, left, new Date(d.at))),
    ],
  };
}

/** Equipment that stopped serving the plant when it left the room serves it again, where it still can. */
async function takeBackPicks(
  tx: Tx,
  plantId: string,
  room: string | null,
  before: { placement: { location_id: string } | null },
  dropped: string[],
): Promise<{ changes: UndoLine[]; stays: UndoLine[] }> {
  const changes: UndoLine[] = [];
  const stays: UndoLine[] = [];
  const names = async (ids: string[]) =>
    ids.length
      ? tx.select().from(equipment).where(inArray(equipment.id, ids)).orderBy(asc(equipment.name), asc(equipment.id))
      : [];
  if (room && before.placement?.location_id !== room) {
    for (const g of await names(await pruneServesOf(tx, "plant", [plantId], room)))
      changes.push({ text: `${g.name} stops serving it`, detail: "It is in the other room." });
  }
  const again: string[] = [];
  for (const g of await names(dropped)) {
    const has = await countRows(
      tx,
      equipmentServes,
      and(
        eq(equipmentServes.equipmentId, g.id),
        about(equipmentServes.targetType, equipmentServes.targetId, "plant", [plantId]),
      ),
    );
    if (has) continue;
    if (g.status === "retired" || g.wholeRoom || g.locationId !== room) {
      stays.push({
        text: `${g.name} doesn't serve it again`,
        detail: "It was retired, moved or set up differently since.",
      });
      continue;
    }
    await tx.insert(equipmentServes).values({ equipmentId: g.id, targetType: "plant", targetId: plantId });
    again.push(g.id);
    changes.push({ text: `${g.name} serves it again` });
  }
  if (again.length) await syncPeriods(tx, again.sort());
  return { changes, stays };
}

// ------------------------------------------------------------------------------------------ stage

async function undoStage(tx: Tx, e: PartRow): Promise<Done> {
  const p = await aLivingPlant(tx, e);
  const ref = plantRef(p);
  const [was, is] = (e.data as { changes: { stage: [SpeciesStage, SpeciesStage] } }).changes.stage;
  const newest = await newestEntry(tx, "plant.stage", p.id);
  if (newest && newest.id !== e.id) throw refuse(M.stageLater(p.name), M.undoLaterFirst, ref);
  const [row] = e.entryId ? await tx.select().from(plantStage).where(eq(plantStage.id, e.entryId)) : [];
  if (!row) throw refuse(M.stagesChanged(p.name), M.instead("plant.stage"), ref);
  const later = and(eq(plantStage.plantId, p.id), ne(plantStage.id, row.id), gt(plantStage.time, row.time));
  if (await countRows(tx, plantStage, later)) throw refuse(M.stageLater(p.name), M.instead("plant.stage"), ref);
  await tx.delete(plantStage).where(eq(plantStage.id, row.id));
  // Going back to a stage its species no longer has, or to another than the entry says, would be a guess.
  const stages = (await loadSpecies(tx, p.speciesId)).stages;
  const [first] = await tx.select({ id: plantStage.id }).from(plantStage).where(eq(plantStage.plantId, p.id)).limit(1);
  if (!first || (await currentStage(tx, p.id)) !== was || !stages.includes(was))
    throw refuse(M.stagesChanged(p.name), M.instead("plant.stage"), ref);
  const entryId = await record(tx, {
    action: "change.undo",
    target: ref,
    placeId: await placeOf(tx, { type: "plant", id: p.id }),
    data: { ...undoesRef(e), stage: was, changes: { stage: [is, was] } },
  });
  return {
    entryId,
    changes: [{ text: was === is ? `${p.name} is still ${was}` : `${p.name} is ${was} again, not ${is}` }],
    stays: await keptSince(tx, p, e.time),
  };
}

// ------------------------------------------------------------------------------------------ end

async function undoEnd(tx: Tx, e: PartRow, timeZone: string): Promise<Done> {
  const p = await thePlant(tx, e);
  const ref = plantRef(p);
  if (p.status === "alive") throw refuse(M.backAlready(p.name), null, ref);
  const newest = await newestEntry(tx, "plant.end", p.id);
  if (newest && newest.id !== e.id) throw refuse(M.endedLater(p.name), M.undoLaterFirst, ref);
  const from = (e.data as { from: { label: string } | null }).from;
  const old = await oldPlaceOf(tx, p.id, p.endedAt!, { lock: true });
  const place = old ? ((await placeWords(tx, old.row.id))?.name ?? old.label) : (from?.label ?? "");
  if (from && (!old || old.gone)) throw refuse(M.placeGone(place), M.bringBackNext, ref);
  if (old?.takenBy) throw refuse(M.placeTaken(place, old.takenBy), M.bringBackNext, ref);
  const between = old ? await inBetween(tx, p, old.row.id, p.endedAt!) : [];
  const { entryId, reopened } = await bringBackIn(tx, p.id, { undo: true }, timeZone);
  const changes: UndoLine[] = [
    {
      text: old ? `${p.name} is back in ${place}` : `${p.name} is back in your plants`,
      detail: "As if it never ended: its days keep counting.",
    },
  ];
  if (old?.revives) {
    const [sys] =
      old.target.type === "site" ? await tx.select().from(system).where(eq(system.id, old.homeId)) : [undefined];
    changes.push({
      text: `${place} is in use again`,
      ...(sys?.status === "commissioning" && { detail: "It passes its leak test again before it counts as safe." }),
    });
  }
  if (reopened)
    changes.push({
      text: reopened === 1 ? "Its health issue is open again" : `Its ${reopened} health issues are open again`,
    });
  return { entryId, changes, stays: [...between, ...(await keptSince(tx, p, e.time))] };
}

// ------------------------------------------------------------------------------------------ batches

async function theBatch(tx: Tx, e: ActivityRow) {
  const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, e.targetId!)).for("update");
  if (!row) throw refuse(M.batchGone);
  return row;
}

async function undoCount(tx: Tx, e: PartRow): Promise<Done> {
  const batch = await theBatch(tx, e);
  const info = await batchTarget(tx, batch);
  const { count_id } = (e.data as { undo: { count_id: string } }).undo;
  const latest = async () => {
    const [c] = await tx
      .select()
      .from(batchCount)
      .where(eq(batchCount.batchId, batch.id))
      .orderBy(desc(batchCount.time))
      .limit(1);
    return c ?? null;
  };
  const top = await latest();
  const before = await seedlingsLeft(tx, batch.id);
  const [gone] = await tx
    .delete(batchCount)
    .where(and(eq(batchCount.id, count_id), eq(batchCount.batchId, batch.id)))
    .returning();
  if (!gone) throw refuse(M.countGone, null, info.target);
  const left = await seedlingsLeft(tx, batch.id);
  if (left < 0 && left < before) throw refuse(M.countTooFew, M.countTooFewNext, info.target);
  const now = await latest();
  const entryId = await record(tx, {
    action: "change.undo",
    ...info,
    data: {
      ...undoesRef(e),
      removed: { sprouted: gone.sprouted, alive: gone.alive },
      ...(now && { sprouted: now.sprouted, alive: now.alive }),
      sown: batch.sownCount,
    },
  });
  await heatAfterCountUndone(tx, batch);
  const says = now ? `${now.sprouted} sprouted, ${now.alive} alive` : "";
  return {
    entryId,
    changes: [
      {
        text: `The count of ${gone.sprouted} sprouted, ${gone.alive} alive is removed from ${info.target.label}`,
        detail: !now
          ? "The batch has no count again."
          : top?.id === gone.id
            ? `The batch goes back to the count before: ${says}.`
            : `The later count still holds: ${says}.`,
      },
    ],
    stays: [],
  };
}

async function undoSeedling(tx: Tx, e: PartRow): Promise<Done> {
  const p = await aLivingPlant(tx, e);
  const has = await historyOf(tx, p.id);
  if (has.length) throw refuse(M.batchCantHold(p.name, has), M.deleteFirst(p.name, has), plantRef(p));
  const r = await ungraduateIn(tx, p.id);
  const stays: UndoLine[] = [];
  if (r.kept > 0)
    stays.push({ text: `Reminders of ${p.name}`, detail: "They are kept in Activity: a batch has no reminders." });
  return {
    entryId: r.entryId,
    changes: [
      {
        text: `${p.name} goes back into ${r.batch}`,
        ...(r.photos > 0 && {
          detail: r.photos === 1 ? "Its photo moves to the batch." : `Its ${r.photos} photos move to the batch.`,
        }),
      },
      ...(r.notes > 0
        ? [
            {
              text:
                r.notes === 1
                  ? `The note on ${p.name} moves to the batch`
                  : `The ${r.notes} notes on ${p.name} move to the batch`,
            },
          ]
        : []),
      ...(r.reopened ? [{ text: "The batch opens again." }] : []),
    ],
    stays,
    seedling: { batchId: r.batchId, batch: r.batch, plant: p.name, photos: r.photos, reopened: r.reopened },
    files: r.files,
  };
}

/** What the graduation did besides making plants. */
async function undoGraduation(tx: Tx, e: PartRow): Promise<Done> {
  const batch = await theBatch(tx, e);
  const info = await batchTarget(tx, batch);
  const own = await graduationOwn(tx, e);
  if (!(await takeBackGraduation(tx, batch.id, own))) throw refuse(M.totalsChanged, null, info.target);
  const n = own.given + own.composted;
  const entryId = await record(tx, {
    action: "change.undo",
    ...info,
    data: {
      ...undoesRef(e),
      ...(own.given > 0 && { given_away: own.given }),
      ...(own.composted > 0 && { composted: own.composted }),
      ...(own.closed && { changes: { status: ["done", "active"] } }),
    },
  });
  const what = wordList([
    ...(own.given ? [`${own.given} given away`] : []),
    ...(own.composted ? [`${own.composted} composted`] : []),
  ]);
  return {
    entryId,
    changes: [
      ...(n > 0
        ? [
            {
              text: `${what}: ${n === 1 ? "that seedling counts" : "those seedlings count"} in ${info.target.label} again`,
            },
          ]
        : []),
      ...(own.closed ? [{ text: "The batch opens again." }] : []),
    ],
    stays: [],
  };
}

// ------------------------------------------------------------------------------------------ guides

/** The new entry of an undone guide change. */
const guideUndone = async (tx: Tx, e: PartRow, title: string, covers: Parameters<typeof guidePlace>[1]) =>
  record(tx, {
    action: "change.undo",
    target: { type: "guide", id: e.targetId!, label: title },
    placeId: await guidePlace(tx, covers),
    data: { ...undoesRef(e) },
  });

const sameGuide = (a: GuideSnapshot, b: GuideSnapshot) =>
  a.title === b.title && a.body === b.body && a.targetType === b.targetType && a.targetId === b.targetId;

/** The guide as the change left it, locked; refused when it is gone or says something else by now. */
async function guideAsLeft(tx: Tx, e: PartRow, after: GuideSnapshot) {
  const row = await findGuide(tx, e.targetId!, true);
  if (!row) throw refuse(M.guideGone);
  if (!sameGuide(snapshotOf(row), after)) throw refuse(M.guideChanged, M.guideChangedNext, targetOf(e));
  return row;
}

async function undoGuideAdd(tx: Tx, e: PartRow): Promise<Done> {
  const row = await guideAsLeft(tx, e, (e.data as { undo: { after: GuideSnapshot } }).undo.after);
  const covers = { type: row.targetType, id: row.targetId };
  if ((await countRows(tx, photo, about(photo.ownerType, photo.ownerId, "guide", [row.id]))) > 0)
    throw refuse(M.guidePhotos, M.guidePhotosNext, targetOf(e));
  await removeGuide(tx, row);
  const entryId = await guideUndone(tx, e, row.title, covers);
  return { entryId, changes: [{ text: `The guide "${row.title}" is deleted` }], stays: [] };
}

async function undoGuideChange(tx: Tx, e: PartRow): Promise<Done> {
  const { before, after } = (e.data as { undo: { before: GuideSnapshot; after: GuideSnapshot } }).undo;
  const row = await guideAsLeft(tx, e, after);
  await tx
    .update(guide)
    .set({ ...before, updatedAt: nextUpdatedAt(row.updatedAt), ...changedBy() })
    .where(eq(guide.id, row.id));
  const what = [
    before.title !== after.title && "title",
    before.body !== after.body && "text",
    (before.targetType !== after.targetType || before.targetId !== after.targetId) && "cover",
  ].filter((w): w is string => !!w);
  const entryId = await guideUndone(tx, e, before.title, { type: before.targetType, id: before.targetId });
  return {
    entryId,
    changes: [{ text: `The guide "${before.title}" gets its earlier ${wordList(what)} back` }],
    stays: [],
  };
}

async function undoGuideDelete(tx: Tx, e: PartRow): Promise<Done> {
  const { row, photos } = (e.data as { undo: { row: GuideSnapshot & { createdAt: string }; photos: number } }).undo;
  const [back] = await tx
    .insert(guide)
    .values({ ...row, id: e.targetId!, createdAt: new Date(row.createdAt), updatedAt: clockNow(), ...changedBy() })
    .onConflictDoNothing()
    .returning({ id: guide.id });
  if (!back) throw refuse(M.guideBack);
  const entryId = await guideUndone(tx, e, row.title, { type: row.targetType, id: row.targetId });
  return {
    entryId,
    changes: [{ text: `The guide "${row.title}" is back` }],
    stays: photos > 0 ? [{ text: `${many([photos, "photo", "photos"])} deleted with it can't come back` }] : [],
  };
}

// ------------------------------------------------------------------------------------------ add

/**
 * Every column that can point at a plant, and what undoing an add does about it: `removed` with the plant, `blocks` the
 * undo, `kept` (past records that name it by id only), or `never` (its type column has no plants). A test checks no
 * table is missing here. The averages of external values only exist where `ext_sample` had some.
 */
export const PLANT_REFS: Record<string, "removed" | "blocks" | "kept" | "never"> = {
  placement: "removed",
  plant_stage: "removed",
  plant_recovery: "removed",
  journal_entry: "removed",
  care_rule: "removed",
  task: "removed",
  light_beside: "removed",
  wish: "removed",
  photo: "blocks",
  guide: "blocks",
  harvest: "blocks",
  health_issue: "blocks",
  health_score: "blocks",
  plant: "blocks",
  maintenance: "blocks",
  manual_reading: "blocks",
  product_use: "blocks",
  purchase_line: "blocks",
  purchase_share: "blocks",
  equipment_serves: "blocks",
  env_reading: "blocks",
  ext_mapping: "blocks",
  ext_sample: "blocks",
  ext_sample_5m: "blocks",
  ext_sample_1h: "blocks",
  activity: "kept",
  alert: "never",
  binding: "never",
};
/** The same for a system (and its reservoir and sites): the pot an add made. */
export const SYSTEM_REFS: typeof PLANT_REFS = {
  reservoir: "removed",
  site: "removed",
  system_log: "removed",
  care_rule: "removed",
  task: "removed",
  light_beside: "removed",
  placement: "blocks",
  guide: "blocks",
  commissioning: "blocks",
  target: "blocks",
  binding: "blocks",
  alert: "blocks",
  photo: "blocks",
  maintenance: "blocks",
  manual_reading: "blocks",
  product_use: "blocks",
  purchase_share: "blocks",
  equipment_serves: "blocks",
  env_reading: "blocks",
  ext_mapping: "blocks",
  ext_sample: "blocks",
  ext_sample_5m: "blocks",
  ext_sample_1h: "blocks",
  activity: "kept",
};

/** Reminders the grower set or already answered. Open tasks from the app's own rules are no history. */
async function reminders(tx: Executor, type: "plant" | "system", id: string): Promise<number> {
  const rules = and(eq(careRule.scopeType, type), eq(careRule.scopeId, id), eq(careRule.source, "user"));
  const tasks = and(
    eq(task.scopeType, type),
    eq(task.scopeId, id),
    or(inArray(task.state, ["done", "skipped"]), eq(task.source, "one_off")),
  );
  return (await countRows(tx, careRule, rules)) + (await countRows(tx, task, tasks));
}

/** Everything the plant gained since it was added, in words; empty when it is still as the add left it. */
async function gainedSince(tx: Executor, id: string, add: AddUndo): Promise<string[]> {
  const notes = await tx.select().from(journalEntry).where(eq(journalEntry.plantId, id));
  const noteIds = notes.filter((n) => !n.deletedAt).map((n) => n.id);
  const photos =
    (await countRows(tx, photo, about(photo.ownerType, photo.ownerId, "plant", [id]))) +
    (noteIds.length ? await countRows(tx, photo, about(photo.ownerType, photo.ownerId, "journal", noteIds)) : 0);
  const other = (col: PgColumn, own: string | null) => (own ? ne(col, own) : undefined);
  const moves = await countRows(tx, placement, and(eq(placement.plantId, id), other(placement.id, add.placement)));
  const stages = await countRows(tx, plantStage, and(eq(plantStage.plantId, id), other(plantStage.id, add.stage)));
  const recoveries = await countRows(
    tx,
    plantRecovery,
    and(eq(plantRecovery.plantId, id), other(plantRecovery.id, add.recovery?.id ?? null)),
  );
  const wishes = await countRows(tx, wish, and(eq(wish.gotPlantId, id), other(wish.id, add.wish)));
  const env =
    (await countRows(tx, envReading, about(envReading.targetType, envReading.targetId, "plant", [id]))) +
    (await countRows(tx, extMapping, about(extMapping.targetType, extMapping.targetId, "plant", [id]))) +
    (await countRows(tx, extSample, about(extSample.targetType, extSample.targetId, "plant", [id])));
  return [
    ...(await historyOf(tx, id)),
    ...inWords([
      [moves, "move", "moves"],
      [stages, "stage change", "stage changes"],
      [recoveries, "settling-in period", "settling-in periods"],
      [noteIds.filter((n) => n !== add.note).length, "note", "notes"],
      [photos, "photo", "photos"],
      [await reminders(tx, "plant", id), "reminder", "reminders"],
      [wishes, "wish", "wishes"],
    ]),
    ...(env > 0 ? ["light or sensor readings"] : []),
  ];
}

/** Whether anything but this plant ever used the pot the add made, or anything was logged or set up on it. */
async function potUsed(tx: Executor, systemId: string, plantId: string): Promise<boolean> {
  const sites = (await tx.select({ id: site.id }).from(site).where(eq(site.systemId, systemId))).map((s) => s.id);
  const tanks = (await tx.select({ id: reservoir.id }).from(reservoir).where(eq(reservoir.systemId, systemId))).map(
    (r) => r.id,
  );
  if (sites.length !== 1) return true;
  const sys = [systemId];
  const both = (type: PgColumn, id: PgColumn) =>
    tanks.length
      ? or(about(type, id, "system", sys), about(type, id, "reservoir", tanks))
      : about(type, id, "system", sys);
  const uses: [PgTable, SQL | undefined][] = [
    [placement, and(inArray(placement.siteId, sites), ne(placement.plantId, plantId))],
    [commissioning, eq(commissioning.systemId, systemId)],
    [guide, about(guide.targetType, guide.targetId, "system", sys)],
    [target, eq(target.systemId, systemId)],
    [binding, both(binding.targetType, binding.targetId)],
    [alert, both(alert.scopeType, alert.scopeId)],
    [photo, about(photo.ownerType, photo.ownerId, "system", sys)],
    [maintenance, about(maintenance.scopeType, maintenance.scopeId, "system", sys)],
    [manualReading, about(manualReading.scopeType, manualReading.scopeId, "system", sys)],
    [productUse, about(productUse.targetType, productUse.targetId, "system", sys)],
    [purchaseShare, about(purchaseShare.targetType, purchaseShare.targetId, "system", sys)],
    [equipmentServes, about(equipmentServes.targetType, equipmentServes.targetId, "system", sys)],
    [envReading, about(envReading.targetType, envReading.targetId, "system", sys)],
    [extMapping, about(extMapping.targetType, extMapping.targetId, "system", sys)],
    [extSample, about(extSample.targetType, extSample.targetId, "system", sys)],
  ];
  for (const [table, where] of uses) if (await countRows(tx, table, where)) return true;
  return (await reminders(tx, "system", systemId)) > 0;
}

/** Drops the reminders and light tags of something about to be removed; none of them is history (checked before). */
async function dropUpkeep(tx: Tx, type: "plant" | "system", id: string) {
  await tx.delete(task).where(and(eq(task.scopeType, type), eq(task.scopeId, id)));
  await tx.delete(careRule).where(and(eq(careRule.scopeType, type), eq(careRule.scopeId, id)));
  await tx.delete(lightBeside).where(and(eq(lightBeside.targetType, type), eq(lightBeside.targetId, id)));
}

async function undoAdd(tx: Tx, e: PartRow): Promise<Done> {
  const p = await aLivingPlant(tx, e);
  const ref = plantRef(p);
  const add = (e.data as { undo: AddUndo }).undo;
  const has = await gainedSince(tx, p.id, add);
  if (has.length) throw refuse(M.hasSince(p.name, has), M.endInstead, ref);

  const changes: UndoLine[] = [];
  const stays: UndoLine[] = [];
  const files: string[] = [];
  const placeId = await placeOf(tx, { type: "plant", id: p.id });
  const at = await placeWords(tx, add.placement);
  const notes = await tx
    .select()
    .from(journalEntry)
    .where(eq(journalEntry.plantId, p.id))
    .orderBy(asc(journalEntry.time))
    .for("update");
  const live = notes.filter((n) => !n.deletedAt);
  const [pot] = add.system
    ? await tx.select().from(system).where(eq(system.id, add.system)).for("update")
    : [undefined];
  if (pot && (await potUsed(tx, pot.id, p.id))) throw refuse(M.potUsed(pot.name), M.endInstead, ref);

  changes.push({
    text: `${p.name} is removed from your plants`,
    detail: live.length ? "As if it was never added. Its note is kept in Activity." : "As if it was never added.",
  });
  if (notes.length > live.length) changes.push({ text: DELETED_NOTES });
  const edits = await countRows(
    tx,
    activity,
    and(
      inArray(activity.targetId, pot ? [p.id, pot.id] : [p.id]),
      inArray(activity.action, ["plant.update", "plant.dry_level", "system.update"]),
      gt(activity.time, e.time),
    ),
  );
  if (edits) changes.push({ text: "Edits made since go with it", detail: "Like a new name or its own care settings." });
  if (!pot && at?.spot) changes.push({ text: `${at.spot} is free again` });

  if (add.wish) {
    const [w] = await tx.select().from(wish).where(eq(wish.id, add.wish)).for("update");
    if (w?.gotAt && w.gotPlantId === p.id) {
      await putBackIn(tx, w.id);
      changes.push({ text: "Its wish is back on the wishlist" });
    }
  }
  files.push(
    ...(await deleteOwnedPhotos(
      tx,
      "journal",
      notes.map((n) => n.id),
    )),
  );
  await dropUpkeep(tx, "plant", p.id);
  await tx.delete(plantRecovery).where(eq(plantRecovery.plantId, p.id));
  await tx.delete(journalEntry).where(eq(journalEntry.plantId, p.id));
  await tx.delete(placement).where(eq(placement.plantId, p.id));
  await tx.delete(plantStage).where(eq(plantStage.plantId, p.id));
  await tx.delete(plant).where(eq(plant.id, p.id));

  if (pot) {
    await dropUpkeep(tx, "system", pot.id);
    await tx.delete(systemLog).where(eq(systemLog.systemId, pot.id));
    await tx.delete(site).where(eq(site.systemId, pot.id));
    await tx.delete(reservoir).where(eq(reservoir.systemId, pot.id));
    await tx.delete(system).where(eq(system.id, pot.id));
    if (pot.areaId) await reachChanged(tx, { areas: [pot.areaId] });
    changes.push({ text: `${pot.name}, made for it, is removed` });
  }
  const room = add.room ? await removeRoom(tx, add.room) : null;
  if (room?.removed) changes.push({ text: `${room.name}, the room made for it, is removed` });
  else if (room)
    stays.push({ text: room.name, detail: "The room was made for it, but it is used by something else now." });

  const entryId = await record(tx, {
    action: "change.undo",
    target: ref,
    placeId: room?.removed ? null : placeId,
    data: {
      ...undoesRef(e),
      ...(pot && { pot: { id: pot.id, name: pot.name } }),
      ...(room?.removed && { room: { id: add.room, name: room.name } }),
      ...(live.length && { notes: live.map((n) => ({ time: n.time.toISOString(), text: n.text })) }),
    },
  });
  return { entryId, changes, stays, files };
}

/** Removes the room an add made, when nothing else came to it. */
async function removeRoom(tx: Tx, id: string): Promise<{ name: string; removed: boolean } | null> {
  const [room] = await tx.select().from(location).where(eq(location.id, id)).for("update");
  if (!room) return null;
  const [used] = (await tx.execute(sql`SELECT
      EXISTS (SELECT 1 FROM rack WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM area WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM system WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM vessel WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM equipment WHERE location_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM purchase_share WHERE target_type = 'room' AND target_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM guide WHERE target_type = 'location' AND target_id = ${id.toLowerCase()})
      OR EXISTS (SELECT 1 FROM photo WHERE owner_id = ${id.toLowerCase()}) AS used`)) as unknown as { used: boolean }[];
  if (used!.used) return { name: room.name, removed: false };
  await deleteLocationIn(tx, id);
  return { name: room.name, removed: true };
}
