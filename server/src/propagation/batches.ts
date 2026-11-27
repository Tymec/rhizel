import { randomUUID } from "node:crypto";
import {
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
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { inGroup } from "../activity/context.js";
import { changes, placeOf, record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import { batchCount, plant, plantStage, seedBatch, seedPacket, species } from "../db/schema.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { retimeUses, usesData, writeUses } from "../gear/uses.js";
import { assertPlaceable } from "../places/occupancy.js";
import { type CreateCtx, createPlant, loadSpecies, toPlantViews } from "../plants/service.js";
import { giveSeeds, isUsedUp, lockPacket, takeSeeds } from "./packets.js";

type BatchRow = typeof seedBatch.$inferSelect;

export const onlyLeft = (n: number) => `Only ${n} ${n === 1 ? "seedling is" : "seedlings are"} left in this batch`;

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
async function batchTarget(tx: Executor, row: { id: string; speciesId: string; cultivar: string | null }) {
  const sp = await loadSpecies(tx, row.speciesId);
  const label = row.cultivar ? `${sp.names.common} '${row.cultivar}'` : sp.names.common;
  return { target: { type: "batch", id: row.id, label }, placeId: await placeOf(tx, { type: "batch", id: row.id }) };
}

/** When a sowing's uses happened: now for today's sowing, midday of an earlier day; never later than now. */
const sowingTime = (sownAt: string, tz: string) => {
  const now = new Date();
  if (sownAt >= todayIn(tz, now)) return now;
  const noon = parseLocalTime(`${sownAt}T12:00`, tz) ?? new Date(`${sownAt}T12:00:00Z`);
  return noon > now ? now : noon;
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
        doneAt: after.status === "done" ? (old.status === "done" ? old.doneAt : new Date()) : null,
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
    };
    const diff = changes(before, after, [
      "status",
      "sown_at",
      "sown_count",
      "seed_source",
      "cultivar",
      "first_sprout_on",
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
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, id)).for("update");
    if (!row) throw new NotFoundError("No such seed batch");
    if (input.sprouted > row.sownCount) throw invalid(`Sprouted can't be more than the ${row.sownCount} sown`);
    await tx.insert(batchCount).values({
      batchId: id,
      time: input.at ? new Date(input.at) : new Date(),
      sprouted: input.sprouted,
      alive: input.alive,
    });
    await record(tx, {
      action: "batch.count",
      ...(await batchTarget(tx, row)),
      data: { sprouted: input.sprouted, alive: input.alive, sown: row.sownCount },
    });
    return getBatchView(tx, id, tz);
  });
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

      const sp = await loadSpecies(tx, row.speciesId);
      const ids: string[] = [];
      // A seedling's life starts at sowing: acquired on the sowing day, germinating from then, seedling from now.
      const germinates = sp.stages.includes("germinating");
      const seedling = sp.stages.includes("seedling");
      const now = new Date();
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
            target: p.target === undefined ? { type: "vessel", id: row.vesselId } : p.target,
          },
          ctx,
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
          ...(input.done && row.status !== "done" && { doneAt: new Date() }),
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
      return { batch: await getBatchView(tx, id, tz), plants: views };
    }),
  );
}
