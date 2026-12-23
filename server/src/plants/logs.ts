import {
  type HarvestInput,
  type HarvestList,
  type HarvestPatch,
  type HealthIssuePatch,
  type HealthIssueView,
  type HealthScorePatch,
  harvestStats,
  recordHarvestIds,
  type TimelineEvent,
  todayIn,
  type UseLine,
} from "@rhizel/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { JOURNAL_PURGE, withActor } from "../activity/context.js";
import { withVia } from "../activity/query.js";
import { type ActivityInput, changes, placeOf, record } from "../activity/record.js";
import { when } from "../care/logs.js";
import { clockMs, clockNow } from "../clock.js";
import { harvestValueMinor, marketPricesBySpecies, priceOn } from "../costs/prices.js";
import type { Db, Executor, Tx } from "../db/client.js";
import { harvest, healthIssue, healthScore, journalEntry, plant, seedBatch, treatment } from "../db/schema.js";
import { ConflictError, HttpError, invalid, isUniqueViolation, NotFoundError } from "../errors.js";
import { usesData, writeUses } from "../gear/uses.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { batchTarget } from "../propagation/batches.js";

/** Logs go on any plant, ended ones included: a dead plant's last note is still history. */
async function assertPlant(tx: Executor, id: string): Promise<void> {
  const [row] = await tx.select({ id: plant.id }).from(plant).where(eq(plant.id, id));
  if (!row) throw new NotFoundError("No such plant");
}

/** The plant as an activity target, with the room it's in now. */
export async function plantTarget(tx: Executor, plantId: string) {
  const [p] = await tx.select({ id: plant.id, name: plant.name }).from(plant).where(eq(plant.id, plantId));
  if (!p) throw new NotFoundError("No such plant");
  return {
    target: { type: "plant", id: p.id, label: p.name },
    placeId: await placeOf(tx, { type: "plant", id: p.id }),
  };
}

const snippet = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text);

async function findIssue(tx: Executor, plantId: string, issueId: string) {
  const [row] = await tx
    .select()
    .from(healthIssue)
    .where(and(eq(healthIssue.id, issueId), eq(healthIssue.plantId, plantId)));
  if (!row) throw new NotFoundError("No such health issue");
  return row;
}

// ---------------------------------------------------------------------------------------- harvests

/** Per-fruit weights win: count and total weight are derived from them. */
function amounts(input: Pick<HarvestInput, "count" | "weight_g" | "fruits_g">) {
  if (input.fruits_g)
    return {
      count: input.fruits_g.length,
      weightG: input.fruits_g.reduce((a, b) => a + b, 0),
      fruitsG: input.fruits_g,
    };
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
  value_minor: r.valueMinor,
});

/**
 * Values harvests of one plant: `value_minor` is the effective value (the grower's own figure, else the market price in
 * force on the harvest's local day), `value_from` says which, `override_minor` is the stored figure.
 */
async function harvestValuer(tx: Executor, plantId: string, timeZone: string) {
  const [owner] = await tx.select({ speciesId: plant.speciesId }).from(plant).where(eq(plant.id, plantId));
  if (!owner) throw new NotFoundError("No such plant");
  const prices = await marketPricesBySpecies(tx, owner.speciesId);
  return (r: typeof harvest.$inferSelect) => {
    const { value_minor: override, ...view } = harvestView(r);
    const value = harvestValueMinor({ ...view, value_minor: override }, priceOn(prices, todayIn(timeZone, r.time)));
    return { ...view, value_minor: value.minor, value_from: value.from, override_minor: override };
  };
}

async function harvestWithValue(tx: Executor, row: typeof harvest.$inferSelect, timeZone: string) {
  return (await harvestValuer(tx, row.plantId, timeZone))(row);
}

/** Record flags for all of a plant's harvests (a record beats every earlier fruit). */
async function harvestRecords(db: Executor, plantId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: harvest.id, time: harvest.time, fruitsG: harvest.fruitsG })
    .from(harvest)
    .where(eq(harvest.plantId, plantId));
  return recordHarvestIds(rows.map((r) => ({ id: r.id, time: r.time.toISOString(), fruits_g: r.fruitsG })));
}

export async function addHarvest(db: Db, plantId: string, input: HarvestInput, timeZone: string) {
  return db.transaction(async (tx) => {
    const at = await plantTarget(tx, plantId);
    const values = {
      plantId,
      time: when(input.at),
      ...amounts(input),
      quality: input.quality ?? null,
      note: input.note?.trim() || null,
      valueMinor: input.value_minor ?? null,
    };
    const [row] = await tx.insert(harvest).values(values).returning();
    await record(tx, {
      action: "harvest.add",
      ...at,
      entry: { type: "harvest", id: row!.id },
      data: {
        count: values.count,
        weight_g: values.weightG,
        ...(values.valueMinor !== null && { value_minor: values.valueMinor }),
      },
    });
    return {
      ...(await harvestWithValue(tx, row!, timeZone)),
      record: (await harvestRecords(tx, plantId)).has(row!.id),
    };
  });
}

export async function patchHarvest(db: Db, plantId: string, harvestId: string, input: HarvestPatch, timeZone: string) {
  return db.transaction(async (tx) => {
    const [old] = await tx
      .select()
      .from(harvest)
      .where(and(eq(harvest.id, harvestId), eq(harvest.plantId, plantId)))
      .for("update");
    if (!old) throw new NotFoundError("No such harvest");
    // New fruit weights replace everything; a new count or weight drops the old per-fruit list.
    const next = input.fruits_g
      ? amounts({ fruits_g: input.fruits_g })
      : input.count !== undefined || input.weight_g !== undefined
        ? { count: input.count ?? old.count, weightG: input.weight_g ?? old.weightG, fruitsG: null }
        : { count: old.count, weightG: old.weightG, fruitsG: old.fruitsG };
    if (next.count === null && next.weightG === null)
      throw new HttpError(400, "invalid_input", "Enter a count or a weight");
    const [row] = await tx
      .update(harvest)
      .set({
        ...next,
        time: input.at ? new Date(input.at) : old.time,
        quality: input.quality ?? old.quality,
        note: input.note !== undefined ? input.note.trim() || null : old.note,
        valueMinor: input.value_minor !== undefined ? input.value_minor : old.valueMinor,
      })
      .where(eq(harvest.id, old.id))
      .returning();
    const diff = changes(harvestView(old), harvestView(row!), [
      "time",
      "count",
      "weight_g",
      "fruits_g",
      "quality",
      "note",
      "value_minor",
    ]);
    if (diff)
      await record(tx, {
        action: "harvest.update",
        ...(await plantTarget(tx, plantId)),
        entry: { type: "harvest", id: old.id },
        data: { changes: diff },
      });
    return { ...(await harvestWithValue(tx, row!, timeZone)), record: (await harvestRecords(tx, plantId)).has(old.id) };
  });
}

export async function deleteHarvest(db: Db, plantId: string, harvestId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx
      .delete(harvest)
      .where(and(eq(harvest.id, harvestId), eq(harvest.plantId, plantId)))
      .returning();
    if (!rows.length) throw new NotFoundError("No such harvest");
    const h = rows[0]!;
    await record(tx, {
      action: "harvest.delete",
      ...(await plantTarget(tx, plantId)),
      entry: { type: "harvest", id: h.id },
      data: { count: h.count, weight_g: h.weightG, time: h.time.toISOString() },
    });
  });
}

export async function listHarvests(db: Db, plantId: string, timeZone: string): Promise<HarvestList> {
  const value = await harvestValuer(db, plantId, timeZone);
  const rows = await db.select().from(harvest).where(eq(harvest.plantId, plantId)).orderBy(desc(harvest.time));
  const views = rows.map(harvestView);
  const records = recordHarvestIds(views);
  const harvests = rows.map((r) => ({ ...value(r), record: records.has(r.id) }));
  return { harvests, stats: harvestStats([...views].reverse()) };
}

// ------------------------------------------------------------------------------------------ health

export async function addHealthIssue(
  db: Db,
  plantId: string,
  input: { kind: string; name: string; severity: string; started_at?: string; note?: string },
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const at = await plantTarget(tx, plantId);
    // Locked, so a plant being ended right now finishes first and the issue can't slip past it.
    const [owner] = await tx.select({ endedAt: plant.endedAt }).from(plant).where(eq(plant.id, plantId)).for("share");
    const [row] = await tx
      .insert(healthIssue)
      .values({
        plantId,
        kind: input.kind,
        name: input.name,
        severity: input.severity,
        startedAt: when(input.started_at),
        note: input.note?.trim() || null,
      })
      .returning({ id: healthIssue.id });
    await record(tx, {
      action: "health_issue.add",
      ...at,
      entry: { type: "health_issue", id: row!.id },
      data: { kind: input.kind, name: input.name, severity: input.severity },
    });
    // Noted after the plant was gone: kept on its history, not left open.
    if (owner?.endedAt) await resolveEndedIssues(tx, plantId, owner.endedAt, at);
    return row!;
  });
}

/** An ended plant has nothing left to treat: its open issues end with it (but never before they started). */
export async function resolveEndedIssues(
  tx: Tx,
  plantId: string,
  endedAt: Date,
  ref: Pick<ActivityInput, "target" | "placeId">,
): Promise<void> {
  const resolved = await tx
    .update(healthIssue)
    .set({
      resolvedAt: sql`greatest(${healthIssue.startedAt}, ${endedAt.toISOString()}::timestamptz)`,
      // concat_ws skips a missing note; the grower's own words stay first.
      note: sql`concat_ws(E'\\n', ${healthIssue.note}, 'plant ended')`,
    })
    .where(and(eq(healthIssue.plantId, plantId), isNull(healthIssue.resolvedAt)))
    .returning({ id: healthIssue.id, name: healthIssue.name });
  for (const issue of resolved)
    await record(tx, {
      ...ref,
      action: "health_issue.resolve",
      entry: { type: "health_resolved", id: issue.id },
      data: { name: issue.name },
    });
}

/** Corrects an issue: name, kind, severity, note, or an earlier (or later) start, which must stay before its end. */
export async function patchHealthIssue(
  db: Db,
  plantId: string,
  issueId: string,
  input: HealthIssuePatch,
): Promise<HealthIssueView> {
  await db.transaction(async (tx) => {
    const old = await findIssue(tx, plantId, issueId);
    const started = input.started_at ? new Date(input.started_at) : old.startedAt;
    if (old.resolvedAt && started > old.resolvedAt)
      throw new HttpError(400, "invalid_input", "It can't start after it was resolved");
    const after = {
      kind: input.kind ?? old.kind,
      name: input.name ?? old.name,
      severity: input.severity ?? old.severity,
      startedAt: started,
      note: input.note !== undefined ? input.note?.trim() || null : old.note,
    };
    await tx.update(healthIssue).set(after).where(eq(healthIssue.id, issueId));
    const view = (r: typeof after) => ({
      kind: r.kind,
      name: r.name,
      severity: r.severity,
      started_at: r.startedAt.toISOString(),
      note: r.note,
    });
    const diff = changes(view(old), view(after), ["kind", "name", "severity", "started_at", "note"]);
    if (diff)
      await record(tx, {
        action: "health_issue.update",
        ...(await plantTarget(tx, plantId)),
        entry: { type: "health_issue", id: issueId },
        data: { name: after.name, changes: diff },
      });
  });
  return (await listHealthIssues(db, plantId)).find((i) => i.id === issueId)!;
}

export async function addTreatment(
  db: Db,
  plantId: string,
  issueId: string,
  input: { at?: string; what: string; note?: string; uses?: UseLine[] },
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const issue = await findIssue(tx, plantId, issueId);
    const [row] = await tx
      .insert(treatment)
      .values({ healthIssueId: issueId, time: when(input.at), what: input.what, note: input.note?.trim() || null })
      .returning({ id: treatment.id, time: treatment.time });
    const uses = await writeUses(tx, input.uses ?? [], {
      time: row!.time,
      target: { type: "plant", id: plantId },
      context: "treatment",
      treatmentId: row!.id,
    });
    await record(tx, {
      action: "treatment.add",
      ...(await plantTarget(tx, plantId)),
      entry: { type: "treatment", id: row!.id },
      data: { issue: issue.name, what: input.what, ...usesData(uses) },
    });
    return { id: row!.id };
  });
}

export async function deleteTreatment(db: Db, plantId: string, issueId: string, treatmentId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const issue = await findIssue(tx, plantId, issueId);
    const rows = await tx
      .delete(treatment)
      .where(and(eq(treatment.id, treatmentId), eq(treatment.healthIssueId, issueId)))
      .returning();
    if (!rows.length) throw new NotFoundError("No such treatment");
    await record(tx, {
      action: "treatment.delete",
      ...(await plantTarget(tx, plantId)),
      entry: { type: "treatment", id: treatmentId },
      data: { issue: issue.name, what: rows[0]!.what },
    });
  });
}

export async function resolveIssue(
  db: Db,
  plantId: string,
  issueId: string,
  at?: string,
): Promise<{ id: string; resolved_at: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(healthIssue)
      .set({ resolvedAt: when(at) })
      .where(and(eq(healthIssue.id, issueId), eq(healthIssue.plantId, plantId), isNull(healthIssue.resolvedAt)))
      .returning({ id: healthIssue.id, name: healthIssue.name, resolvedAt: healthIssue.resolvedAt });
    if (!row) {
      await findIssue(tx, plantId, issueId); // 404 when it doesn't exist at all
      throw new ConflictError("This issue is already resolved");
    }
    await record(tx, {
      action: "health_issue.resolve",
      ...(await plantTarget(tx, plantId)),
      entry: { type: "health_resolved", id: row.id },
      data: { name: row.name },
    });
    return { id: row.id, resolved_at: row.resolvedAt!.toISOString() };
  });
}

export async function listHealthIssues(db: Db, plantId: string): Promise<HealthIssueView[]> {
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

export async function addHealthScore(
  db: Db,
  plantId: string,
  input: { score: number; at?: string },
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const at = await plantTarget(tx, plantId);
    const [row] = await tx
      .insert(healthScore)
      .values({ plantId, score: input.score, time: when(input.at) })
      .returning({ id: healthScore.id });
    await record(tx, {
      action: "health_score.add",
      ...at,
      entry: { type: "health_score", id: row!.id },
      data: { score: input.score },
    });
    return row!;
  });
}

export async function patchHealthScore(
  db: Db,
  plantId: string,
  scoreId: string,
  input: HealthScorePatch,
): Promise<{ id: string; time: string; score: number }> {
  return db.transaction(async (tx) => {
    const owned = and(eq(healthScore.id, scoreId), eq(healthScore.plantId, plantId));
    const [old] = await tx.select().from(healthScore).where(owned).for("update");
    if (!old) throw new NotFoundError("No such health score");
    const set = { score: input.score, time: input.at === undefined ? undefined : when(input.at) };
    const [row] =
      set.score === undefined && set.time === undefined
        ? [old]
        : await tx.update(healthScore).set(set).where(owned).returning();
    const view = (r: typeof old) => ({ time: r.time.toISOString(), score: r.score });
    const diff = changes(view(old), view(row!), ["time", "score"]);
    if (diff)
      await record(tx, {
        action: "health_score.update",
        ...(await plantTarget(tx, plantId)),
        entry: { type: "health_score", id: scoreId },
        data: { score: row!.score, changes: diff },
      });
    return { id: scoreId, ...view(row!) };
  });
}

export async function deleteHealthScore(db: Db, plantId: string, scoreId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx
      .delete(healthScore)
      .where(and(eq(healthScore.id, scoreId), eq(healthScore.plantId, plantId)))
      .returning();
    if (!rows.length) throw new NotFoundError("No such health score");
    await record(tx, {
      action: "health_score.delete",
      ...(await plantTarget(tx, plantId)),
      entry: { type: "health_score", id: scoreId },
      data: { score: rows[0]!.score },
    });
  });
}

export async function listHealthScores(db: Db, plantId: string) {
  await assertPlant(db, plantId);
  const rows = await db
    .select()
    .from(healthScore)
    .where(eq(healthScore.plantId, plantId))
    .orderBy(asc(healthScore.time));
  return rows.map((r) => ({ time: r.time.toISOString(), score: r.score }));
}

// ----------------------------------------------------------------------------------------- journal

/** What a note is about: a plant (its id) or a seed batch. */
export type NoteOwner = string | { batchId: string };

/** The owner an assistant named: a plant id or a batch id, never both. */
export function noteOwner({ plant_id, batch_id }: { plant_id?: string; batch_id?: string }): NoteOwner {
  if (plant_id && !batch_id) return plant_id;
  if (batch_id && !plant_id) return { batchId: batch_id };
  throw invalid("Give plant_id or batch_id, one of the two");
}

/** The note's owner as an activity target; throws when there's no such plant or batch. */
export async function noteTarget(tx: Executor, owner: NoteOwner) {
  if (typeof owner === "string") return plantTarget(tx, owner);
  const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, owner.batchId));
  if (!row) throw new NotFoundError("No such seed batch");
  return batchTarget(tx, row);
}

const notesOf = (owner: NoteOwner) =>
  typeof owner === "string" ? eq(journalEntry.plantId, owner) : eq(journalEntry.batchId, owner.batchId);

/** A batch's notes, newest first, shaped as the History shows a plant's. */
export async function listBatchNotes(db: Db, batchId: string): Promise<TimelineEvent[]> {
  const [row] = await db.select({ id: seedBatch.id }).from(seedBatch).where(eq(seedBatch.id, batchId));
  if (!row) throw new NotFoundError("No such seed batch");
  const rows = await db
    .select()
    .from(journalEntry)
    .where(and(eq(journalEntry.batchId, batchId), isNull(journalEntry.deletedAt)))
    .orderBy(desc(journalEntry.time), desc(journalEntry.id));
  return withVia(
    db,
    rows.map((r) => ({ id: `journal:${r.id}`, kind: "journal", time: r.time.toISOString(), data: { text: r.text } })),
  );
}

export async function addJournal(
  db: Db | Tx,
  owner: NoteOwner,
  input: { id?: string; at?: string; text: string },
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const at = await noteTarget(tx, owner);
    // A note made offline brings its own id; a resend with the same key never gets here (offline/idempotency).
    if (
      input.id &&
      (await tx.select({ id: journalEntry.id }).from(journalEntry).where(eq(journalEntry.id, input.id))).length
    )
      throw new ConflictError("That note already exists");
    const [row] = await tx
      .insert(journalEntry)
      .values({
        ...(input.id ? { id: input.id } : {}),
        ...(typeof owner === "string" ? { plantId: owner } : { batchId: owner.batchId }),
        time: when(input.at),
        text: input.text,
      })
      .returning({ id: journalEntry.id })
      .catch((err: unknown) => {
        // Two notes racing for one client id: the second is told, not a server error.
        if (isUniqueViolation(err, "journal_entry_pkey")) throw new ConflictError("That note already exists");
        throw err;
      });
    await record(tx, {
      action: "journal.add",
      ...at,
      entry: { type: "journal", id: row!.id },
      data: { text: snippet(input.text) },
    });
    return row!;
  });
}

export async function patchJournal(db: Db, owner: NoteOwner, entryId: string, input: { text?: string; at?: string }) {
  const set: Partial<typeof journalEntry.$inferInsert> = {};
  if (input.text !== undefined) set.text = input.text;
  if (input.at !== undefined) set.time = new Date(input.at);
  const where = and(eq(journalEntry.id, entryId), notesOf(owner), isNull(journalEntry.deletedAt));
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(journalEntry).where(where).for("update");
    if (!old) throw new NotFoundError("No such journal entry");
    const [row] = Object.keys(set).length ? await tx.update(journalEntry).set(set).where(where).returning() : [old];
    const view = (j: typeof old) => ({ time: j.time.toISOString(), text: j.text });
    const diff = changes(view(old), view(row!), ["time", "text"]);
    if (diff)
      await record(tx, {
        action: "journal.update",
        ...(await noteTarget(tx, owner)),
        entry: { type: "journal", id: old.id },
        data: { changes: diff },
      });
    return { id: row!.id, time: row!.time.toISOString(), text: row!.text };
  });
}

/** How long a deleted journal entry (and its photos) can still be restored. */
const JOURNAL_UNDO_MS = 86_400_000;

/** Hides the entry so Undo can restore it with its photos; entries deleted over a day ago are purged. */
export async function deleteJournal(db: Db, photoDir: string, owner: NoteOwner, entryId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx
      .update(journalEntry)
      .set({ deletedAt: clockNow() })
      .where(and(eq(journalEntry.id, entryId), notesOf(owner), isNull(journalEntry.deletedAt)))
      .returning();
    if (!rows.length) throw new NotFoundError("No such journal entry");
    await record(tx, {
      action: "journal.delete",
      ...(await noteTarget(tx, owner)),
      entry: { type: "journal", id: rows[0]!.id },
      data: { text: snippet(rows[0]!.text) },
    });
  });
  await withActor(JOURNAL_PURGE, () => purgeDeletedJournal(db, photoDir, new Date(clockMs() - JOURNAL_UNDO_MS)));
}

export async function restoreJournal(db: Db, owner: NoteOwner, entryId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx
      .update(journalEntry)
      .set({ deletedAt: null })
      .where(and(eq(journalEntry.id, entryId), notesOf(owner), isNotNull(journalEntry.deletedAt)))
      .returning();
    if (!rows.length) throw new NotFoundError("No such deleted journal entry");
    await record(tx, {
      action: "journal.restore",
      ...(await noteTarget(tx, owner)),
      entry: { type: "journal", id: rows[0]!.id },
      data: { text: snippet(rows[0]!.text) },
    });
  });
}

/** Removes entries deleted before `before`, their photo rows, then their files (after the commit). */
async function purgeDeletedJournal(db: Db, photoDir: string, before: Date): Promise<void> {
  const files = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(journalEntry)
      .where(lt(journalEntry.deletedAt, before))
      .returning({ id: journalEntry.id });
    if (!rows.length) return [];
    await record(tx, { action: "journal.purge", data: { count: rows.length } });
    return deleteOwnedPhotos(
      tx,
      "journal",
      rows.map((r) => r.id),
    );
  });
  await removePhotoFiles(photoDir, files);
}
