import { randomUUID } from "node:crypto";
import {
  type BatchCount,
  type BatchStatus,
  type BatchView,
  daysBetween,
  type GraduateInput,
  type PlantView,
  type Pretreatment,
  type SeedBatchInput,
  todayIn,
} from "@rhizel/shared";
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { inGroup } from "../activity/context.js";
import { changes, placeOf, record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import { batchCount, plant, seedBatch } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { assertPlaceable } from "../places/occupancy.js";
import { type CreateCtx, createPlant, loadSpecies, toPlantViews } from "../plants/service.js";

type BatchRow = typeof seedBatch.$inferSelect;

const invalid = (message: string) => new HttpError(400, "invalid_input", message);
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

  return rows.map((r) => {
    const mine = counts.filter((c) => c.batchId === r.id);
    const graduated = gradById.get(r.id) ?? 0;
    const latestAlive = mine.length ? mine[mine.length - 1]!.alive : r.sownCount;
    const maxSprouted = mine.length ? Math.max(...mine.map((c) => c.sprouted)) : null;
    const firstSprout = mine.find((c) => c.sprouted > 0);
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
      days_to_first_sprout: firstSprout ? Math.max(0, daysBetween(r.sownAt, todayIn(tz, firstSprout.time))) : null,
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

export async function createBatch(db: Db, input: SeedBatchInput, ctx: CreateCtx, tz = "UTC"): Promise<BatchView> {
  return db.transaction(async (tx) => {
    await assertPlaceable(tx, { type: "vessel", id: input.vessel_id });
    await loadSpecies(tx, input.species_id);
    const [row] = await tx
      .insert(seedBatch)
      .values({
        vesselId: input.vessel_id,
        speciesId: input.species_id,
        cultivar: input.cultivar || null,
        seedSource: input.seed_source || null,
        sownAt: input.sown_at ?? ctx.today,
        sownCount: input.sown_count,
        pretreatment: input.pretreatment ?? {},
      })
      .returning();
    await record(tx, {
      action: "batch.create",
      ...(await batchTarget(tx, row!)),
      data: { sown_count: row!.sownCount, sown_at: row!.sownAt, vessel_id: row!.vesselId },
    });
    return (await toBatchViews(tx, [row!], tz))[0]!;
  });
}

export async function setBatchStatus(db: Db, id: string, status: BatchStatus, tz = "UTC"): Promise<BatchView> {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(seedBatch).where(eq(seedBatch.id, id)).for("update");
    if (!old) throw new NotFoundError("No such seed batch");
    const [row] = await tx.update(seedBatch).set({ status }).where(eq(seedBatch.id, id)).returning();
    const diff = changes({ status: old.status }, { status }, ["status"]);
    if (diff) await record(tx, { action: "batch.update", ...(await batchTarget(tx, old)), data: { changes: diff } });
    return (await toBatchViews(tx, [row!], tz))[0]!;
  });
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
      for (const p of input.plants) {
        ids.push(
          await createPlant(
            tx,
            {
              name: p.name,
              species_id: row.speciesId,
              cultivar: row.cultivar ?? undefined,
              origin: "seed",
              origin_batch_id: row.id,
              stage: sp.stages.includes("seedling") ? "seedling" : undefined,
              target: p.target === undefined ? { type: "vessel", id: row.vesselId } : p.target,
            },
            ctx,
          ),
        );
      }
      await tx
        .update(seedBatch)
        .set({
          givenAway: row.givenAway + given,
          composted: row.composted + composted,
          status: input.done ? "done" : row.status,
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
