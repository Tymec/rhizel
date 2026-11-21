import { type HarvestInput, harvestStats, recordHarvestIds } from "@hydrocore/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { harvest, healthIssue, healthScore, journalEntry, plant, treatment } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";
import type { Executor } from "../places/service.js";

const when = (at?: string) => (at ? new Date(at) : new Date());

/** Logs go on any plant, ended ones included: a dead plant's last note is still history. */
export async function assertPlant(tx: Executor, id: string): Promise<void> {
  const [row] = await tx.select({ id: plant.id }).from(plant).where(eq(plant.id, id));
  if (!row) throw new NotFoundError("No such plant");
}

async function findIssue(tx: Executor, plantId: string, issueId: string) {
  const [row] = await tx
    .select()
    .from(healthIssue)
    .where(and(eq(healthIssue.id, issueId), eq(healthIssue.plantId, plantId)));
  if (!row) throw new NotFoundError("No such health issue");
  return row;
}

// ------------------------------------------------------------------------------------ harvests

/** Per-fruit weights win: count and total weight are derived from them. */
function amounts(input: Pick<HarvestInput, "count" | "weight_g" | "fruits_g">) {
  if (input.fruits_g) return { count: input.fruits_g.length, weightG: input.fruits_g.reduce((a, b) => a + b, 0), fruitsG: input.fruits_g };
  return { count: input.count ?? null, weightG: input.weight_g ?? null, fruitsG: null };
}

const harvestView = (r: typeof harvest.$inferSelect) => ({
  id: r.id,
  time: r.time.toISOString(),
  count: r.count,
  weight_g: r.weightG,
  fruits_g: r.fruitsG ?? null,
  quality: r.quality,
  note: r.note,
});

/** Record flags for all of a plant's harvests (a record beats every earlier fruit). */
export async function harvestRecords(db: Executor, plantId: string): Promise<Set<string>> {
  const rows = await db.select({ id: harvest.id, time: harvest.time, fruitsG: harvest.fruitsG }).from(harvest).where(eq(harvest.plantId, plantId));
  return recordHarvestIds(rows.map((r) => ({ id: r.id, time: r.time.toISOString(), fruits_g: r.fruitsG })));
}

export async function addHarvest(db: Db, plantId: string, input: HarvestInput): Promise<{ id: string; record: boolean }> {
  await assertPlant(db, plantId);
  const [row] = await db
    .insert(harvest)
    .values({
      plantId,
      time: when(input.at),
      ...amounts(input),
      quality: input.quality ?? null,
      note: input.note?.trim() || null,
    })
    .returning({ id: harvest.id });
  return { id: row!.id, record: (await harvestRecords(db, plantId)).has(row!.id) };
}

export async function listHarvests(db: Db, plantId: string) {
  await assertPlant(db, plantId);
  const rows = await db.select().from(harvest).where(eq(harvest.plantId, plantId)).orderBy(desc(harvest.time));
  const views = rows.map(harvestView);
  const records = recordHarvestIds(views);
  const harvests = views.map((h) => ({ ...h, record: records.has(h.id) }));
  return { harvests, stats: harvestStats([...views].reverse()) };
}

// ------------------------------------------------------------------------------------ health

export async function addHealthIssue(
  db: Db,
  plantId: string,
  input: { kind: string; name: string; severity: string; started_at?: string; note?: string },
): Promise<{ id: string }> {
  await assertPlant(db, plantId);
  const [row] = await db
    .insert(healthIssue)
    .values({ plantId, kind: input.kind, name: input.name, severity: input.severity, startedAt: when(input.started_at), note: input.note?.trim() || null })
    .returning({ id: healthIssue.id });
  return row!;
}

export async function addTreatment(db: Db, plantId: string, issueId: string, input: { at?: string; what: string; note?: string }): Promise<{ id: string }> {
  await findIssue(db, plantId, issueId);
  const [row] = await db
    .insert(treatment)
    .values({ healthIssueId: issueId, time: when(input.at), what: input.what, note: input.note?.trim() || null })
    .returning({ id: treatment.id });
  return row!;
}

export async function resolveIssue(db: Db, plantId: string, issueId: string, at?: string): Promise<{ id: string; resolved_at: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(healthIssue)
      .set({ resolvedAt: when(at) })
      .where(and(eq(healthIssue.id, issueId), eq(healthIssue.plantId, plantId), sql`${healthIssue.resolvedAt} is null`))
      .returning({ id: healthIssue.id, resolvedAt: healthIssue.resolvedAt });
    if (!row) {
      await findIssue(tx, plantId, issueId);
      throw new ConflictError("This issue is already resolved");
    }
    return { id: row.id, resolved_at: row.resolvedAt!.toISOString() };
  });
}

export async function listHealthIssues(db: Db, plantId: string) {
  await assertPlant(db, plantId);
  const issues = await db
    .select()
    .from(healthIssue)
    .where(eq(healthIssue.plantId, plantId))
    .orderBy(sql`${healthIssue.resolvedAt} is not null`, desc(healthIssue.startedAt));
  const ids = issues.map((i) => i.id);
  const treatments = ids.length
    ? await db.select().from(treatment).where(inArray(treatment.healthIssueId, ids)).orderBy(asc(treatment.time))
    : [];
  return issues.map((i) => ({
    id: i.id,
    kind: i.kind,
    name: i.name,
    severity: i.severity,
    started_at: i.startedAt.toISOString(),
    resolved_at: i.resolvedAt?.toISOString() ?? null,
    note: i.note,
    treatments: treatments
      .filter((x) => x.healthIssueId === i.id)
      .map((x) => ({ id: x.id, time: x.time.toISOString(), what: x.what, note: x.note })),
  }));
}

export async function addHealthScore(db: Db, plantId: string, input: { score: number; at?: string }): Promise<{ id: string }> {
  await assertPlant(db, plantId);
  const [row] = await db.insert(healthScore).values({ plantId, score: input.score, time: when(input.at) }).returning({ id: healthScore.id });
  return row!;
}

export async function listHealthScores(db: Db, plantId: string) {
  await assertPlant(db, plantId);
  const rows = await db.select().from(healthScore).where(eq(healthScore.plantId, plantId)).orderBy(asc(healthScore.time));
  return rows.map((r) => ({ time: r.time.toISOString(), score: r.score }));
}

// ------------------------------------------------------------------------------------ journal

export async function addJournal(db: Db, plantId: string, input: { at?: string; text: string }): Promise<{ id: string }> {
  await assertPlant(db, plantId);
  const [row] = await db.insert(journalEntry).values({ plantId, time: when(input.at), text: input.text }).returning({ id: journalEntry.id });
  return row!;
}
