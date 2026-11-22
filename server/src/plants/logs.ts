import { type HarvestInput, type HarvestPatch, harvestStats, recordHarvestIds } from "@hydrocore/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { harvest, healthIssue, healthScore, journalEntry, plant, treatment } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import type { Executor } from "../places/service.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";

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

export async function patchHarvest(db: Db, plantId: string, harvestId: string, input: HarvestPatch) {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(harvest).where(and(eq(harvest.id, harvestId), eq(harvest.plantId, plantId))).for("update");
    if (!old) throw new NotFoundError("No such harvest");
    // New fruit weights replace everything; a new count or weight drops the old per-fruit list.
    const next = input.fruits_g
      ? amounts({ fruits_g: input.fruits_g })
      : input.count !== undefined || input.weight_g !== undefined
        ? { count: input.count ?? old.count, weightG: input.weight_g ?? old.weightG, fruitsG: null }
        : { count: old.count, weightG: old.weightG, fruitsG: old.fruitsG };
    if (next.count === null && next.weightG === null) throw new HttpError(400, "invalid_input", "Enter a count or a weight");
    const [row] = await tx
      .update(harvest)
      .set({
        ...next,
        time: input.at ? new Date(input.at) : old.time,
        quality: input.quality ?? old.quality,
        note: input.note !== undefined ? input.note.trim() || null : old.note,
      })
      .where(eq(harvest.id, old.id))
      .returning();
    return { ...harvestView(row!), record: (await harvestRecords(tx, plantId)).has(old.id) };
  });
}

export async function deleteHarvest(db: Db, plantId: string, harvestId: string): Promise<void> {
  const rows = await db.delete(harvest).where(and(eq(harvest.id, harvestId), eq(harvest.plantId, plantId))).returning({ id: harvest.id });
  if (!rows.length) throw new NotFoundError("No such harvest");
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

export async function patchJournal(db: Db, plantId: string, entryId: string, input: { text?: string; at?: string }) {
  const set: Partial<typeof journalEntry.$inferInsert> = {};
  if (input.text !== undefined) set.text = input.text;
  if (input.at !== undefined) set.time = new Date(input.at);
  const where = and(eq(journalEntry.id, entryId), eq(journalEntry.plantId, plantId), isNull(journalEntry.deletedAt));
  const [row] = Object.keys(set).length
    ? await db.update(journalEntry).set(set).where(where).returning()
    : await db.select().from(journalEntry).where(where);
  if (!row) throw new NotFoundError("No such journal entry");
  return { id: row.id, time: row.time.toISOString(), text: row.text };
}

/** How long a deleted journal entry (and its photos) can still be restored. */
export const JOURNAL_UNDO_MS = 86_400_000;

/** Hides the entry so Undo can restore it with its photos; entries deleted over a day ago are purged. */
export async function deleteJournal(db: Db, photoDir: string, plantId: string, entryId: string): Promise<void> {
  const rows = await db
    .update(journalEntry)
    .set({ deletedAt: new Date() })
    .where(and(eq(journalEntry.id, entryId), eq(journalEntry.plantId, plantId), isNull(journalEntry.deletedAt)))
    .returning({ id: journalEntry.id });
  if (!rows.length) throw new NotFoundError("No such journal entry");
  await purgeDeletedJournal(db, photoDir, new Date(Date.now() - JOURNAL_UNDO_MS));
}

export async function restoreJournal(db: Db, plantId: string, entryId: string): Promise<void> {
  const rows = await db
    .update(journalEntry)
    .set({ deletedAt: null })
    .where(and(eq(journalEntry.id, entryId), eq(journalEntry.plantId, plantId), isNotNull(journalEntry.deletedAt)))
    .returning({ id: journalEntry.id });
  if (!rows.length) throw new NotFoundError("No such deleted journal entry");
}

/** Removes entries deleted before `before`, their photo rows, then their files (after the commit). */
export async function purgeDeletedJournal(db: Db, photoDir: string, before: Date): Promise<void> {
  const files = await db.transaction(async (tx) => {
    const rows = await tx.delete(journalEntry).where(lt(journalEntry.deletedAt, before)).returning({ id: journalEntry.id });
    return rows.length ? deleteOwnedPhotos(tx, "journal", rows.map((r) => r.id)) : [];
  });
  await removePhotoFiles(photoDir, files);
}

export async function deleteHealthScore(db: Db, plantId: string, scoreId: string): Promise<void> {
  const rows = await db.delete(healthScore).where(and(eq(healthScore.id, scoreId), eq(healthScore.plantId, plantId))).returning({ id: healthScore.id });
  if (!rows.length) throw new NotFoundError("No such health score");
}

export async function deleteTreatment(db: Db, plantId: string, issueId: string, treatmentId: string): Promise<void> {
  await findIssue(db, plantId, issueId);
  const rows = await db.delete(treatment).where(and(eq(treatment.id, treatmentId), eq(treatment.healthIssueId, issueId))).returning({ id: treatment.id });
  if (!rows.length) throw new NotFoundError("No such treatment");
}

export async function addJournal(db: Db, plantId: string, input: { at?: string; text: string }): Promise<{ id: string }> {
  await assertPlant(db, plantId);
  const [row] = await db.insert(journalEntry).values({ plantId, time: when(input.at), text: input.text }).returning({ id: journalEntry.id });
  return row!;
}
