import { createHash, randomUUID } from "node:crypto";
import {
  isUndoAction,
  UNDO_MESSAGES as M,
  type UndoAction,
  type UndoBlock,
  type UndoInput,
  type UndoLine,
  type UndoPart,
  type UndoPreview,
  type UndoResult,
  wordList,
} from "@rhizel/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Config } from "../config.js";
import { type Db, isUuid, type Tx } from "../db/client.js";
import { activity, plant, seedBatch } from "../db/schema.js";
import { ConflictError, GONE_MESSAGE, HttpError, isForeignKeyViolation, NotFoundError } from "../errors.js";
import { removePhotoFiles } from "../photos/store.js";
import { timezoneFor } from "../settings/service.js";
import { inGroup } from "./context.js";
import { cheapBlock, isUndoEntry, partsOf, targetOf } from "./undoable.js";
import type { ActivityRow } from "./undone.js";
import { type Done, isBlock, type PartRow, undoPart } from "./undoParts.js";

/**
 * Undo a change from Activity. The check and the undo run the same code: every part is really undone, newest first,
 * each in its own savepoint, and the check then rolls everything back. So the check can't promise what the undo
 * wouldn't do, and a part that can't go back leaves the others alone.
 */

type Outcome = Omit<UndoPreview, "check"> & { check: string; done: { part: PartRow; done: Done }[] };

const block = (why: string, next: string | null = null, open: UndoBlock["open"] = null): UndoBlock => ({
  why,
  next,
  open,
});

/** The entry and everything undoable logged with it, newest first (by the database: a Date has no microseconds). */
async function load(tx: Tx, id: string): Promise<{ entry: ActivityRow; group: ActivityRow[] }> {
  const [entry] = isUuid(id) ? await tx.select().from(activity).where(eq(activity.id, id)) : [];
  if (!entry) throw new NotFoundError(M.gone);
  const group = entry.groupId
    ? await tx
        .select()
        .from(activity)
        .where(eq(activity.groupId, entry.groupId))
        .orderBy(desc(activity.time), desc(activity.id))
    : [entry];
  return { entry, group };
}

/** The parts to undo, or why there are none. */
function choose(entry: ActivityRow, group: ActivityRow[], all: boolean): PartRow[] | UndoBlock {
  if (isUndoEntry(entry)) return block(M.isUndo);
  const parts = partsOf(group);
  if (all) {
    if (parts.length) return parts;
    return block(group.some((r) => r.undoneBy) ? M.already : M.noUndo(entry.action));
  }
  // A graduation is its seedlings and what else it did: putting back "the graduation" puts them all back.
  if (entry.action === "batch.graduate") {
    const own = parts.filter((r) => r.action === "plant.create" || r.id === entry.id);
    return own.length ? own : block(M.already);
  }
  if (entry.undoneBy) return block(M.already);
  const part = parts.find((r) => r.id === entry.id);
  return part ? [part] : block(M.noUndo(entry.action));
}

/**
 * Locks what the parts are about before anything is changed, plants first and each kind in id order: two undos that
 * share a plant wait for each other instead of deadlocking, and the second then finds the entry undone.
 */
async function lockTargets(tx: Tx, parts: PartRow[]): Promise<void> {
  const ids = (type: string) => [
    ...new Set(parts.filter((p) => p.targetType === type && isUuid(p.targetId!)).map((p) => p.targetId!)),
  ];
  const plants = ids("plant");
  const batches = ids("batch");
  if (plants.length) {
    const rows = await tx
      .select({ batch: plant.originBatchId })
      .from(plant)
      .where(inArray(plant.id, plants))
      .orderBy(asc(plant.id))
      .for("update");
    for (const r of rows) if (r.batch && !batches.includes(r.batch)) batches.push(r.batch);
  }
  if (batches.length)
    await tx
      .select({ id: seedBatch.id })
      .from(seedBatch)
      .where(inArray(seedBatch.id, batches))
      .orderBy(asc(seedBatch.id))
      .for("update");
}

async function runPart(tx: Tx, part: PartRow, group: ActivityRow[], timeZone: string): Promise<Done | UndoBlock> {
  const early = cheapBlock(part, group);
  if (early) return early;
  try {
    return await tx.transaction((sp) => undoPart(sp, part, group, timeZone));
  } catch (err) {
    const refused = isBlock(err);
    if (refused) return refused;
    if (isForeignKeyViolation(err)) return block(GONE_MESSAGE, null, targetOf(part));
    // The app's own refusals (a place that is full, a plant that ended) are written for the grower.
    if (err instanceof HttpError && err.statusCode < 500) return block(err.message, null, targetOf(part));
    throw err;
  }
}

const unique = (lines: UndoLine[]) => {
  const seen = new Set<string>();
  return lines.filter((l) => {
    const key = JSON.stringify([l.text, l.detail]);
    return !seen.has(key) && !!seen.add(key);
  });
};

/** All parts' lines as one list, with the seedlings of one batch in one line. */
function merged(done: Done[]): { changes: UndoLine[]; stays: UndoLine[] } {
  const batches = new Set<string>();
  const changes = done.flatMap((d) => {
    if (!d.seedling) return d.changes;
    const { batchId, batch } = d.seedling;
    if (batches.has(batchId)) return [];
    batches.add(batchId);
    const back = done.flatMap((x) => (x.seedling?.batchId === batchId ? [x.seedling] : []));
    if (back.length === 1) return d.changes;
    // Undone newest first, told in the order they were added.
    const names = back.map((b) => b.plant).reverse();
    const photos = back.reduce((n, b) => n + b.photos, 0);
    return [
      {
        text: `${wordList(names)} go back into ${batch}`,
        ...(photos > 0 && {
          detail: photos === 1 ? "Their photo moves to the batch." : `Their ${photos} photos move to the batch.`,
        }),
      },
      ...(back.some((b) => b.reopened) ? [REOPENS] : []),
    ];
  });
  // The same line may come from the graduation's own part and from a seedling: told once, at the end.
  const reopens = changes.some((c) => c.text === REOPENS.text);
  return {
    changes: [...unique(changes.filter((c) => c.text !== REOPENS.text)), ...(reopens ? [REOPENS] : [])],
    stays: unique(done.flatMap((d) => d.stays)),
  };
}
const REOPENS: UndoLine = { text: "The batch opens again." };

async function undoAll(tx: Tx, id: string, all: boolean, timeZone: string): Promise<Outcome> {
  const first = await load(tx, id);
  const wanted = choose(first.entry, first.group, all);
  if (Array.isArray(wanted)) await lockTargets(tx, wanted);
  // Again, now that nobody else can undo them: another undo may have been waited for.
  const { entry, group } = await load(tx, id);
  const chosen = choose(entry, group, all);
  if (!Array.isArray(chosen)) return finish(entry.id, all, [], [], chosen);

  const parts: UndoPart[] = [];
  const done: Outcome["done"] = [];
  for (const row of chosen) {
    const r = await runPart(tx, row, group, timeZone);
    const ok = "entryId" in r;
    parts.push({
      entry_id: row.id,
      action: row.action,
      target: targetOf(row),
      can: ok,
      changes: ok ? r.changes : [],
      stays: ok ? r.stays : [],
      blocked: ok ? null : r,
    });
    if (ok) done.push({ part: row, done: r });
  }
  let refusal: UndoBlock | null = null;
  if (!done.length) {
    const blocks = parts.map((p) => p.blocked!);
    const same = <K extends keyof UndoBlock>(k: K) =>
      blocks.every((b) => JSON.stringify(b[k]) === JSON.stringify(blocks[0]![k])) ? blocks[0]![k] : null;
    refusal = block(same("why") ?? M.noneCan, same("why") && same("next"), same("open"));
  }
  return finish(entry.id, all, parts, done, refusal);
}

function finish(
  entryId: string,
  all: boolean,
  parts: UndoPart[],
  done: Outcome["done"],
  refusal: UndoBlock | null,
): Outcome {
  const seen = { entry_id: entryId, all, can: done.length, parts, ...merged(done.map((d) => d.done)), refusal };
  const check = createHash("sha256").update(JSON.stringify(seen)).digest("hex").slice(0, 32);
  return { ...seen, check, done };
}

const ROLLBACK = Symbol("rollback");

/** What undoing this would do, and what can't be undone and why. Changes nothing. */
export async function previewUndo(db: Db, config: Config, id: string, all: boolean): Promise<UndoPreview> {
  const tz = await timezoneFor(db, config);
  let out: Outcome | undefined;
  try {
    await inGroup(randomUUID(), () =>
      db.transaction(async (tx) => {
        out = await undoAll(tx, id, all, tz);
        throw ROLLBACK;
      }),
    );
  } catch (err) {
    if (err !== ROLLBACK) throw err;
  }
  const { done: _, ...preview } = out!;
  return preview;
}

/** Undoes what can be undone. Refused when nothing can, or when it would come out other than in the check seen. */
export async function undoChange(db: Db, config: Config, id: string, input: UndoInput): Promise<UndoResult> {
  const tz = await timezoneFor(db, config);
  const out = await inGroup(randomUUID(), () =>
    db.transaction(async (tx) => {
      const r = await undoAll(tx, id, input.all ?? false, tz);
      if (r.refusal) throw new ConflictError([r.refusal.why, r.refusal.next].filter(Boolean).join(" "));
      if (input.check !== undefined && input.check !== r.check) throw new ConflictError(M.moved);
      return r;
    }),
  );
  await removePhotoFiles(
    config.photoDir,
    out.done.flatMap((d) => d.done.files ?? []),
  );
  const { done, check: _, refusal: __, ...rest } = out;
  return { ...rest, entries: done.map((d) => ({ id: d.done.entryId, undoes: d.part.id })) };
}

/** The changes about one thing that the entries say can still be undone, newest first; for the assistant. */
export async function undoableChanges(
  db: Db,
  target: { type: string; id: string },
  limit = 10,
): Promise<{ entry_id: string; action: UndoAction; time: string }[]> {
  const rows = await db
    .select()
    .from(activity)
    .where(and(eq(activity.targetType, target.type), eq(activity.targetId, target.id)))
    .orderBy(desc(activity.time), desc(activity.id))
    .limit(100);
  const groups = [...new Set(rows.flatMap((r) => (r.groupId ? [r.groupId] : [])))];
  const mates = groups.length ? await db.select().from(activity).where(inArray(activity.groupId, groups)) : [];
  const out: { entry_id: string; action: UndoAction; time: string }[] = [];
  for (const r of rows) {
    if (r.undoneBy || !isUndoAction(r.action)) continue;
    const group = r.groupId ? mates.filter((m) => m.groupId === r.groupId) : [r];
    const can =
      r.action === "batch.graduate" ? partsOf(group).some((p) => !cheapBlock(p, group)) : !cheapBlock(r, group);
    if (can) out.push({ entry_id: r.id, action: r.action, time: r.time.toISOString() });
  }
  return out.slice(0, limit);
}
