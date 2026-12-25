import { randomUUID } from "node:crypto";
import {
  BATCH_MESSAGES,
  type BatchCount,
  type BatchStatus,
  type BatchView,
  daysBetween,
  type GraduateInput,
  PACKET_MESSAGES,
  type PlantView,
  type Pretreatment,
  parseLocalTime,
  type SeedBatchInput,
  type SeedBatchPatch,
  todayIn,
} from "@rhizel/shared";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { inGroup, inGroupWhen } from "../activity/context.js";
import { changes, placeOf, record } from "../activity/record.js";
import { type ActivityRow, markUndone, newestEntry, undoesRef } from "../activity/undone.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import { heatAfterCount, settleHeatTasks } from "../care/heatTasks.js";
import { clockNow } from "../clock.js";
import type { Db, Executor, Tx } from "../db/client.js";
import {
  activity,
  batchCount,
  careRule,
  equipmentServes,
  guide,
  harvest,
  healthIssue,
  healthScore,
  journalEntry,
  lightBeside,
  maintenance,
  manualReading,
  photo,
  placement,
  plant,
  plantRecovery,
  plantStage,
  productUse,
  purchaseLine,
  purchaseShare,
  seedBatch,
  seedPacket,
  species,
  task,
  vessel,
} from "../db/schema.js";
import { deleteEnvReadingsFor } from "../env/readings.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { lockTrayHeaters } from "../gear/heat.js";
import { gearOf } from "../gear/reach.js";
import { retimeUses, usesData, writeUses } from "../gear/uses.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { assertPlaceable } from "../places/occupancy.js";
import { type CreateCtx, createPlant, loadSpecies, toPlantViews } from "../plants/service.js";
import { giveSeeds, isUsedUp, lockPacket, takeSeeds } from "./packets.js";

type BatchRow = typeof seedBatch.$inferSelect;

const onlyLeft = (n: number) => `Only ${n} ${n === 1 ? "seedling is" : "seedlings are"} left in this batch`;

/** Views for batch rows in a fixed number of queries. */
export async function toBatchViews(tx: Executor, rows: BatchRow[], tz = "UTC"): Promise<BatchView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const counts = await tx
    .select()
    .from(batchCount)
    .where(inArray(batchCount.batchId, ids))
    .orderBy(asc(batchCount.time));
  const grads = await tx
    .select({ id: plant.originBatchId, n: count() })
    .from(plant)
    .where(inArray(plant.originBatchId, ids))
    .groupBy(plant.originBatchId);
  const gradById = new Map(grads.map((g) => [g.id!, g.n]));
  const packetIds = [...new Set(rows.flatMap((r) => (r.packetId ? [r.packetId] : [])))];
  const packets = packetIds.length
    ? await tx
        .select({ id: seedPacket.id, cultivar: seedPacket.cultivar, data: species.data })
        .from(seedPacket)
        .innerJoin(species, eq(species.id, seedPacket.speciesId))
        .where(inArray(seedPacket.id, packetIds))
    : [];
  const packetName = new Map(
    packets.map((p) => [p.id, p.cultivar ?? (p.data as { names: { common: string } }).names.common]),
  );

  const gear = await gearOf(
    tx,
    rows.map((r) => ({ type: "batch" as const, id: r.id })),
  );

  return rows.map((r) => {
    const mine = counts.filter((c) => c.batchId === r.id);
    const graduated = gradById.get(r.id) ?? 0;
    const latestAlive = mine.length ? mine[mine.length - 1]!.alive : r.sownCount;
    const maxSprouted = mine.length ? Math.max(...mine.map((c) => c.sprouted)) : null;
    const first = mine.find((c) => c.sprouted > 0);
    // A batch entered long after sowing, counted at entry time (no date given), says nothing about when they
    // came up: unknown, unless the grower sets first_sprout_on. Back-dated counts are trusted.
    const backfilled =
      first &&
      first.time.getTime() >= r.createdAt.getTime() - 3_600_000 &&
      daysBetween(r.sownAt, todayIn(tz, r.createdAt)) > 3;
    const firstSprout = backfilled ? undefined : first;
    return {
      id: r.id,
      aliases: r.aliases,
      heated: gear.get(`batch:${r.id}`)?.heated ?? null,
      gear: gear.get(`batch:${r.id}`)?.gear ?? [],
      vessel_id: r.vesselId,
      species_id: r.speciesId,
      cultivar: r.cultivar,
      seed_source: r.seedSource,
      sown_at: r.sownAt,
      sown_count: r.sownCount,
      pretreatment: r.pretreatment as Pretreatment,
      status: r.status as BatchStatus,
      given_away: r.givenAway,
      composted: r.composted,
      counts: mine.map((c) => ({ time: c.time.toISOString(), sprouted: c.sprouted, alive: c.alive })),
      graduated,
      remaining: Math.max(0, latestAlive - graduated - r.givenAway - r.composted),
      germination_rate: maxSprouted === null ? null : maxSprouted / r.sownCount,
      first_sprout_on: r.firstSproutOn,
      days_to_first_sprout: r.firstSproutOn
        ? Math.max(0, daysBetween(r.sownAt, r.firstSproutOn))
        : firstSprout
          ? Math.max(0, daysBetween(r.sownAt, todayIn(tz, firstSprout.time)))
          : null,
      packet_id: r.packetId,
      packet_taken: r.packetTaken,
      packet_linked_later: r.packetLinkedLater,
      packet: r.packetId ? { id: r.packetId, name: packetName.get(r.packetId) ?? "" } : null,
    };
  });
}

export async function getBatchView(tx: Executor, id: string, tz = "UTC"): Promise<BatchView> {
  const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, id));
  if (!row) throw new NotFoundError("No such seed batch");
  return (await toBatchViews(tx, [row], tz))[0]!;
}

export async function listBatches(
  db: Db,
  q: { vessel_id?: string; status?: BatchStatus },
  tz = "UTC",
): Promise<BatchView[]> {
  const filters: SQL[] = [];
  if (q.vessel_id) filters.push(eq(seedBatch.vesselId, q.vessel_id));
  if (q.status) filters.push(eq(seedBatch.status, q.status));
  const rows = await db
    .select()
    .from(seedBatch)
    .where(and(...filters))
    .orderBy(desc(seedBatch.sownAt), desc(seedBatch.createdAt));
  return toBatchViews(db, rows, tz);
}

/** A batch as an activity target: "Habanero 'Red'" with its vessel's room. */
export async function batchTarget(tx: Executor, row: { id: string; speciesId: string; cultivar: string | null }) {
  const sp = await loadSpecies(tx, row.speciesId);
  const label = row.cultivar ? `${sp.names.common} '${row.cultivar}'` : sp.names.common;
  return { target: { type: "batch", id: row.id, label }, placeId: await placeOf(tx, { type: "batch", id: row.id }) };
}

/** When a sowing's uses happened: now for today's sowing, midday of an earlier day; never later than now. */
const sowingTime = (sownAt: string, tz: string) => {
  const now = clockNow();
  if (sownAt >= todayIn(tz, now)) return now;
  const noon = parseLocalTime(`${sownAt}T12:00`, tz) ?? new Date(`${sownAt}T12:00:00Z`);
  return noon.getTime() > now.getTime() ? now : noon;
};

export async function createBatch(db: Db, input: SeedBatchInput, ctx: CreateCtx, tz = "UTC"): Promise<BatchView> {
  return db.transaction(async (tx) => {
    await assertPlaceable(tx, { type: "vessel", id: input.vessel_id });
    // From a packet (locked: two sowings or a sowing and a delete can't both win), species and cultivar come from it.
    const packet = await lockPacket(tx, input.packet_id);
    if (isUsedUp(packet)) throw new ConflictError(PACKET_MESSAGES.usedUp);
    const take = await takeSeeds(tx, packet, input.sown_count);
    const [row] = await tx
      .insert(seedBatch)
      .values({
        vesselId: input.vessel_id,
        speciesId: packet.speciesId,
        cultivar: packet.cultivar,
        seedSource: null,
        sownAt: input.sown_at ?? ctx.today,
        sownCount: input.sown_count,
        pretreatment: input.pretreatment ?? {},
        packetId: packet.id,
        packetTaken: take.taken,
        aliases: assertAliases(null, input.aliases),
      })
      .returning();
    const uses = await writeUses(tx, input.uses ?? [], {
      time: sowingTime(row!.sownAt, tz),
      target: { type: "batch", id: row!.id },
      context: "sowing",
    });
    await record(tx, {
      action: "batch.create",
      ...(await batchTarget(tx, row!)),
      data: {
        sown_count: row!.sownCount,
        sown_at: row!.sownAt,
        vessel_id: row!.vesselId,
        packet_id: packet.id,
        ...(take.before !== take.after ? { packet_count: { before: take.before, after: take.after } } : {}),
        ...usesData(uses),
      },
    });
    await settleHeatTasks(tx);
    return (await toBatchViews(tx, [row!], tz))[0]!;
  });
}

/** Status, or corrections to what was entered at sowing. */
export async function patchBatch(db: Db, id: string, input: SeedBatchPatch, tz = "UTC"): Promise<BatchView> {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(seedBatch).where(eq(seedBatch.id, id)).for("update");
    if (!old) throw new NotFoundError("No such seed batch");
    const view = (await toBatchViews(tx, [old], tz))[0]!;
    const sprouted = Math.max(0, ...view.counts.map((c) => c.sprouted));
    const after = {
      status: input.status ?? old.status,
      sown_at: input.sown_at ?? old.sownAt,
      sown_count: input.sown_count ?? old.sownCount,
      seed_source: input.seed_source !== undefined ? input.seed_source || null : old.seedSource,
      cultivar: input.cultivar !== undefined ? input.cultivar || null : old.cultivar,
      first_sprout_on: input.first_sprout_on !== undefined ? input.first_sprout_on : old.firstSproutOn,
      aliases: aliasPatch(old.aliases, input.aliases),
    };
    if (after.sown_count < sprouted)
      throw invalid(`${sprouted} have already sprouted, so at least ${sprouted} were sown`);
    if (after.first_sprout_on && after.first_sprout_on < after.sown_at)
      throw invalid("The first sprout can't be before sowing");
    const seeds = await packetChanges(tx, old, input, after.sown_count);
    if ((old.packetId || input.packet_id) && input.packet_id !== null && input.seed_source != null)
      throw invalid("The packet is this batch's source");
    const [row] = await tx
      .update(seedBatch)
      .set({
        status: after.status,
        sownAt: after.sown_at,
        sownCount: after.sown_count,
        seedSource: after.seed_source,
        cultivar: after.cultivar,
        firstSproutOn: after.first_sprout_on,
        aliases: after.aliases,
        doneAt: after.status === "done" ? (old.status === "done" ? old.doneAt : clockNow()) : null,
        packetId: seeds.packetId,
        packetTaken: seeds.taken,
        packetLinkedLater: seeds.linkedLater,
      })
      .where(eq(seedBatch.id, id))
      .returning();
    // A corrected sowing day moves what was used at sowing (and onto the container open that day).
    if (after.sown_at !== old.sownAt)
      await retimeUses(tx, { type: "batch", id }, "sowing", sowingTime(after.sown_at, tz));
    const before = {
      status: old.status,
      sown_at: old.sownAt,
      sown_count: old.sownCount,
      seed_source: old.seedSource,
      cultivar: old.cultivar,
      first_sprout_on: old.firstSproutOn,
      aliases: old.aliases,
    };
    const diff = changes(before, after, [
      "status",
      "sown_at",
      "sown_count",
      "seed_source",
      "cultivar",
      "first_sprout_on",
      "aliases",
    ]);
    const linkDiff = old.packetId !== seeds.packetId ? { packet_id: [old.packetId, seeds.packetId] } : {};
    const allDiff = diff || Object.keys(linkDiff).length ? { ...diff, ...linkDiff } : null;
    if (allDiff)
      await record(tx, {
        action: "batch.update",
        ...(await batchTarget(tx, row!)),
        data: {
          changes: allDiff,
          ...(seeds.count ? { packet_id: seeds.count.packetId, packet_count: seeds.count.change } : {}),
        },
      });
    await settleHeatTasks(tx);
    return (await toBatchViews(tx, [row!], tz))[0]!;
  });
}

/**
 * What a batch edit does to its packet (design: seed stash, batch edits): a sown-count change moves seeds through
 * packet_taken on an exact packet; a packet-less batch can be linked (takes nothing) and a later link unlinked.
 */
async function packetChanges(
  tx: Executor,
  old: BatchRow,
  input: SeedBatchPatch,
  sownCount: number,
): Promise<{
  packetId: string | null;
  taken: number;
  linkedLater: boolean;
  count: { packetId: string; change: { before: number | null; after: number | null } } | null;
}> {
  // Link or unlink.
  if (input.packet_id !== undefined && input.packet_id !== old.packetId) {
    if (input.packet_id === null) {
      // Only a link made after sowing can be undone; a batch sown from the packet keeps it (whatever its count kind).
      if (!old.packetLinkedLater) throw invalid("This batch was sown from the packet");
      await lockPacket(tx, old.packetId!);
      return { packetId: null, taken: 0, linkedLater: false, count: null };
    }
    if (old.packetId) throw invalid("This batch already has a packet");
    const p = await lockPacket(tx, input.packet_id);
    if (p.speciesId !== old.speciesId) throw invalid("This packet is a different species");
    return { packetId: p.id, taken: 0, linkedLater: true, count: null };
  }
  if (!old.packetId || sownCount === old.sownCount)
    return { packetId: old.packetId, taken: old.packetTaken, linkedLater: old.packetLinkedLater, count: null };
  const p = await lockPacket(tx, old.packetId);
  if (p.countKind !== "exact")
    return { packetId: p.id, taken: old.packetTaken, linkedLater: old.packetLinkedLater, count: null };
  if (sownCount > old.sownCount) {
    const t = await takeSeeds(tx, p, sownCount - old.sownCount);
    return {
      packetId: p.id,
      taken: old.packetTaken + t.taken,
      linkedLater: old.packetLinkedLater,
      count: { packetId: p.id, change: t },
    };
  }
  const back = Math.min(old.sownCount - sownCount, old.packetTaken);
  if (back === 0) return { packetId: p.id, taken: old.packetTaken, linkedLater: old.packetLinkedLater, count: null };
  const g = await giveSeeds(tx, p, back);
  return {
    packetId: p.id,
    taken: old.packetTaken - back,
    linkedLater: old.packetLinkedLater,
    count: { packetId: p.id, change: g },
  };
}

export async function setBatchStatus(db: Db, id: string, status: BatchStatus, tz = "UTC"): Promise<BatchView> {
  return patchBatch(db, id, { status }, tz);
}

export async function addCount(db: Db, id: string, input: BatchCount, tz = "UTC"): Promise<BatchView> {
  // Grouped: the count can open a reminder on its tray.
  return inGroupWhen(true, () =>
    db.transaction(async (tx) => {
      // Before the batch, in the order a move locks them: the reminder must not open for heat that is just leaving.
      const [at] = await tx.select({ vesselId: seedBatch.vesselId }).from(seedBatch).where(eq(seedBatch.id, id));
      if (at) await lockTrayHeaters(tx, at.vesselId);
      const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, id)).for("update");
      if (!row) throw new NotFoundError("No such seed batch");
      if (input.sprouted > row.sownCount) throw invalid(`Sprouted can't be more than the ${row.sownCount} sown`);
      const [made] = await tx
        .insert(batchCount)
        .values({
          batchId: id,
          time: input.at ? new Date(input.at) : clockNow(),
          sprouted: input.sprouted,
          alive: input.alive,
        })
        .returning({ id: batchCount.id });
      await record(tx, {
        action: "batch.count",
        ...(await batchTarget(tx, row)),
        data: { sprouted: input.sprouted, alive: input.alive, sown: row.sownCount, undo: { count_id: made!.id } },
      });
      await heatAfterCount(tx, row, tz);
      return getBatchView(tx, id, tz);
    }),
  );
}

/** Seedlings become plants; the rest are given away or composted. All or nothing. */
export async function graduate(
  db: Db,
  id: string,
  input: GraduateInput,
  ctx: CreateCtx,
  tz = "UTC",
): Promise<{ batch: BatchView; plants: PlantView[] }> {
  // The batch entry and one plant.create per seedling share a group.
  return inGroup(randomUUID(), () =>
    db.transaction(async (tx) => {
      const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, id)).for("update");
      if (!row) throw new NotFoundError("No such seed batch");
      if (row.status === "done") throw new ConflictError("This batch is done");
      const { remaining } = (await toBatchViews(tx, [row], tz))[0]!;
      const given = input.given_away ?? 0;
      const composted = input.composted ?? 0;
      if (input.plants.length + given + composted > remaining) throw invalid(onlyLeft(remaining));

      // A sprout still in the batch's own vessel is a batch member, not a plant (counts track it); moving out is
      // what makes it one. No target used to mean "stay in the batch's vessel", so it's refused the same way.
      const home = input.plants.find(
        (p) => p.target === undefined || (p.target?.type === "vessel" && p.target.id === row.vesselId),
      );
      if (home) {
        const [v] = await tx.select({ name: vessel.name }).from(vessel).where(eq(vessel.id, row.vesselId));
        throw invalid(BATCH_MESSAGES.stillInBatch(home.name, v?.name ?? "its vessel"));
      }

      const sp = await loadSpecies(tx, row.speciesId);
      const ids: string[] = [];
      // A seedling's life starts at sowing: acquired on the sowing day, germinating from then, seedling from now.
      const germinates = sp.stages.includes("germinating");
      const seedling = sp.stages.includes("seedling");
      const now = clockNow();
      for (const p of input.plants) {
        const plantId = await createPlant(
          tx,
          {
            name: p.name,
            species_id: row.speciesId,
            cultivar: row.cultivar ?? undefined,
            origin: "seed",
            origin_batch_id: row.id,
            acquired_at: row.sownAt,
            stage: germinates ? "germinating" : seedling ? "seedling" : undefined,
            target: p.target ?? null,
          },
          // It moves into its pot or system now, so that place's care restarts from today, not from sowing.
          { ...ctx, placedAt: now },
        );
        if (germinates && seedling) await tx.insert(plantStage).values({ plantId, stage: "seedling", time: now });
        ids.push(plantId);
      }
      await tx
        .update(seedBatch)
        .set({
          givenAway: row.givenAway + given,
          composted: row.composted + composted,
          status: input.done ? "done" : row.status,
          ...(input.done && row.status !== "done" && { doneAt: clockNow() }),
        })
        .where(eq(seedBatch.id, id));

      const plantRows = ids.length ? await tx.select().from(plant).where(inArray(plant.id, ids)) : [];
      const views = await toPlantViews(tx, plantRows);
      const order = new Map(ids.map((x, i) => [x, i]));
      views.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      await record(tx, {
        action: "batch.graduate",
        ...(await batchTarget(tx, row)),
        data: {
          plants: ids.length,
          given_away: given,
          composted,
          ...(input.done && row.status !== "done" && { changes: { status: [row.status, "done"] } }),
        },
      });
      await settleHeatTasks(tx);
      return { batch: await getBatchView(tx, id, tz), plants: views };
    }),
  );
}

/**
 * Undo a graduation that came too early: the plant goes back into its origin batch as a seedling (graduated − 1,
 * so one more is left in the batch), its notes, its photos and its notes' photos move to the batch, and the plant
 * record is removed (not ended). A done batch opens again. Refused for a
 * plant with history that can't move to a batch (harvests, health, care logs, readings, uses, costs, cuttings).
 */
export async function ungraduate(
  db: Db,
  photoDir: string,
  plantId: string,
  tz = "UTC",
): Promise<{ batch: BatchView; plant_id: string }> {
  const { view, files } = await db.transaction(async (tx) => {
    const done = await ungraduateIn(tx, plantId);
    return { view: await getBatchView(tx, done.batchId, tz), files: done.files };
  });
  await removePhotoFiles(photoDir, files);
  return { batch: view, plant_id: plantId };
}

/**
 * `ungraduate` inside the caller's transaction, which removes `files` once it is committed. The seedling's own
 * `plant.create` entry is marked undone, and the graduation's too when nothing of it is left.
 */
export async function ungraduateIn(
  tx: Tx,
  plantId: string,
): Promise<{
  entryId: string;
  batchId: string;
  batch: string;
  plant: string;
  photos: number;
  notes: number;
  kept: number;
  reopened: boolean;
  files: string[];
}> {
  const { plant: p, batch: row } = await canUngraduate(tx, plantId, true);

  const batchRef = { type: "batch", id: row.id } as const;
  // Its own photos and the photos of its notes go to the batch; a note's text becomes its photo's caption.
  const moved = await tx
    .update(photo)
    .set({ ownerType: batchRef.type, ownerId: batchRef.id, movedFrom: p.name })
    .where(and(eq(photo.ownerType, "plant"), eq(photo.ownerId, plantId)))
    .returning({ id: photo.id });
  // Locked: a photo added to one of its notes meanwhile waits for this and then finds the note gone.
  const notes = await tx
    .select()
    .from(journalEntry)
    .where(eq(journalEntry.plantId, plantId))
    .orderBy(asc(journalEntry.time))
    .for("update");
  const live = notes.filter((n) => !n.deletedAt);
  let photos = moved.length;
  for (const n of live) {
    const caption = n.text.trim().slice(0, 500) || null;
    const owned = and(eq(photo.ownerType, "journal"), eq(photo.ownerId, n.id));
    photos += (
      await tx
        .update(photo)
        .set({
          ownerType: batchRef.type,
          ownerId: batchRef.id,
          movedFrom: p.name,
          caption: sql`coalesce(${photo.caption}, ${caption})`,
        })
        .where(owned)
        .returning({ id: photo.id })
    ).length;
  }
  // Notes already deleted (waiting to be purged) go with their photos, as the purge would have done.
  const gone = await deleteOwnedPhotos(
    tx,
    "journal",
    notes.filter((n) => n.deletedAt).map((n) => n.id),
  );
  await tx.delete(journalEntry).where(and(eq(journalEntry.plantId, plantId), isNotNull(journalEntry.deletedAt)));
  await tx.update(journalEntry).set({ plantId: null, batchId: row.id }).where(eq(journalEntry.plantId, plantId));
  const scope = (t: typeof careRule | typeof task) => and(eq(t.scopeType, "plant"), eq(t.scopeId, plantId));
  // A batch can't hold reminders: the grower's own rules and the finished tasks are kept in the activity entry.
  const rules = await tx
    .select({ kind: careRule.kind, every_days: careRule.everyDays, text: careRule.text, enabled: careRule.enabled })
    .from(careRule)
    .where(and(scope(careRule), eq(careRule.source, "user")));
  const finished = await tx
    .select({ kind: task.kind, due: task.due, state: task.state, text: task.text, done_at: task.doneAt })
    .from(task)
    .where(and(scope(task), inArray(task.state, ["done", "skipped"])))
    .orderBy(asc(task.due));
  await tx.delete(task).where(scope(task));
  await tx.delete(careRule).where(scope(careRule));
  await tx.delete(plantRecovery).where(eq(plantRecovery.plantId, plantId));
  // A light's beside tag on it is no history: it goes with the plant (picks block the undo above).
  await tx.delete(lightBeside).where(and(eq(lightBeside.targetType, "plant"), eq(lightBeside.targetId, plantId)));
  await tx.delete(placement).where(eq(placement.plantId, plantId));
  await tx.delete(plantStage).where(eq(plantStage.plantId, plantId));
  // A wish it was got from keeps its got state (got_plant_id clears on delete).
  await deleteEnvReadingsFor(tx, "plant", [plantId]);
  await tx.delete(plant).where(eq(plant.id, plantId));
  const reopen = row.status === "done";
  if (reopen) await tx.update(seedBatch).set({ status: "active", doneAt: null }).where(eq(seedBatch.id, row.id));

  const added = await newestEntry(tx, "plant.create", plantId);
  const target = await batchTarget(tx, row);
  const entryId = await record(tx, {
    action: "batch.ungraduate",
    ...target,
    data: {
      ...undoesRef(added),
      plant: { id: p.id, name: p.name },
      photos,
      ...(live.length && { notes_moved: live.length }),
      ...(rules.length && { care_rules: rules }),
      ...(finished.length && {
        tasks: finished.map((t) => ({ ...t, done_at: t.done_at?.toISOString() ?? null })),
      }),
      ...(reopen && { changes: { status: ["done", "active"] } }),
    },
  });
  if (added) {
    await markUndone(tx, added.id, entryId);
    if (added.groupId) await settleGraduation(tx, added.groupId, entryId);
  }
  await settleHeatTasks(tx);
  return {
    entryId,
    batchId: row.id,
    batch: target.target.label,
    plant: p.name,
    photos,
    notes: live.length,
    kept: rules.length + finished.length,
    reopened: reopen,
    files: gone,
  };
}

/**
 * What a graduation did besides making plants: seedlings given away or composted, and a batch closed with it (`closed`
 * only while it still is: a seedling put back opens it again).
 */
export async function graduationOwn(tx: Executor, e: ActivityRow) {
  const d = e.data as { given_away?: number; composted?: number; changes?: { status?: [string, string] } };
  let closed = false;
  if (d.changes?.status?.[1] === "done") {
    const [b] = await tx.select().from(seedBatch).where(eq(seedBatch.id, e.targetId!));
    // Closed again later is another change.
    closed = b?.status === "done" && b.doneAt !== null && b.doneAt <= e.time;
  }
  return { given: d.given_away ?? 0, composted: d.composted ?? 0, closed };
}

/** Marks the group's graduation undone when all its plants are back and it did nothing else. */
async function settleGraduation(tx: Executor, groupId: string, by: string): Promise<void> {
  const rows = await tx
    .select()
    .from(activity)
    .where(
      and(
        eq(activity.groupId, groupId),
        inArray(activity.action, ["batch.graduate", "plant.create"]),
        isNull(activity.undoneBy),
      ),
    );
  const [grad] = rows.filter((r) => r.action === "batch.graduate");
  if (!grad || rows.length > 1) return;
  const own = await graduationOwn(tx, grad);
  if (!own.given && !own.composted && !own.closed) await markUndone(tx, grad.id, by);
}

/** Takes back what a graduation did besides making plants; false when the batch's numbers can't give it back. */
export async function takeBackGraduation(
  tx: Tx,
  batchId: string,
  own: { given: number; composted: number; closed: boolean },
): Promise<boolean> {
  const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, batchId)).for("update");
  if (!row) throw new NotFoundError("No such seed batch");
  if (row.givenAway < own.given || row.composted < own.composted) return false;
  await tx
    .update(seedBatch)
    .set({
      givenAway: row.givenAway - own.given,
      composted: row.composted - own.composted,
      ...(own.closed && { status: "active", doneAt: null }),
    })
    .where(eq(seedBatch.id, batchId));
  await settleHeatTasks(tx);
  return true;
}

/** Seedlings in the batch now, by its last count; below 0 when more left it than that count says were there. */
export async function seedlingsLeft(tx: Executor, batchId: string): Promise<number> {
  const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, batchId));
  const [last] = await tx
    .select({ alive: batchCount.alive })
    .from(batchCount)
    .where(eq(batchCount.batchId, batchId))
    .orderBy(desc(batchCount.time))
    .limit(1);
  const [grown] = await tx.select({ n: count() }).from(plant).where(eq(plant.originBatchId, batchId));
  return (last?.alive ?? row!.sownCount) - grown!.n - row!.givenAway - row!.composted;
}

/** The plant and its batch when the plant can go back (locked for the undo), else the refusal the grower sees. */
export async function canUngraduate(tx: Executor, plantId: string, lock = false) {
  const pq = tx.select().from(plant).where(eq(plant.id, plantId));
  const [p] = lock ? await pq.for("update") : await pq;
  if (!p) throw new NotFoundError("No such plant");
  if (!p.originBatchId) throw invalid(BATCH_MESSAGES.notFromBatch(p.name));
  if (p.status !== "alive") throw new ConflictError(BATCH_MESSAGES.ended(p.name));
  const bq = tx.select().from(seedBatch).where(eq(seedBatch.id, p.originBatchId));
  const [batch] = lock ? await bq.for("update") : await bq;
  if (!batch) throw new NotFoundError("No such seed batch");
  const blocking = await historyOf(tx, plantId);
  if (blocking.length) throw new ConflictError(BATCH_MESSAGES.hasHistory(p.name, blocking));
  return { plant: p, batch, label: (await batchTarget(tx, batch)).target.label };
}

/** What a plant has that a batch can't hold, in the grower's words; empty when it can go back. */
export async function historyOf(tx: Executor, plantId: string): Promise<string[]> {
  const has = async (q: Promise<{ n: number }[]>) => ((await q)[0]?.n ?? 0) > 0;
  const n = { n: count() };
  const scoped = <T extends typeof maintenance | typeof manualReading>(t: T) =>
    and(eq(t.scopeType, "plant"), eq(t.scopeId, plantId));
  const target = <T extends typeof productUse | typeof purchaseShare | typeof equipmentServes>(t: T) =>
    and(eq(t.targetType, "plant"), eq(t.targetId, plantId));
  const checks: [string, Promise<{ n: number }[]>][] = [
    ["harvests", tx.select(n).from(harvest).where(eq(harvest.plantId, plantId))],
    ["health issues", tx.select(n).from(healthIssue).where(eq(healthIssue.plantId, plantId))],
    ["health scores", tx.select(n).from(healthScore).where(eq(healthScore.plantId, plantId))],
    ["care logs", tx.select(n).from(maintenance).where(scoped(maintenance))],
    ["readings", tx.select(n).from(manualReading).where(scoped(manualReading))],
    ["products used on it", tx.select(n).from(productUse).where(target(productUse))],
    ["costs shared to it", tx.select(n).from(purchaseShare).where(target(purchaseShare))],
    [
      "a purchase",
      tx
        .select(n)
        .from(purchaseLine)
        .where(and(eq(purchaseLine.linkType, "plant"), eq(purchaseLine.linkId, plantId))),
    ],
    ["equipment serving it", tx.select(n).from(equipmentServes).where(target(equipmentServes))],
    [
      "guides",
      tx
        .select(n)
        .from(guide)
        .where(and(eq(guide.targetType, "plant"), eq(guide.targetId, plantId))),
    ],
    ["plants grown from it", tx.select(n).from(plant).where(eq(plant.parentPlantId, plantId))],
  ];
  const out: string[] = [];
  for (const [label, q] of checks) if (await has(q)) out.push(label);
  return out;
}
