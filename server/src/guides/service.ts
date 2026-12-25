import {
  GUIDE_MESSAGES,
  type GuideCoversInput,
  type GuideInput,
  GuideInputSchema,
  type GuideListItem,
  type GuidePatch,
  type GuideQuery,
  type GuideTarget,
  type GuideView,
  guidePhotoIds,
  type Species,
} from "@rhizel/shared";
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { currentActor } from "../activity/context.js";
import { changes, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import {
  area,
  binding,
  equipment,
  guide,
  location,
  node,
  photo,
  plant,
  reservoir,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import type { EventBus } from "../events/bus.js";
import { affectsOf, spotOf } from "../gear/reach.js";
import { photoView } from "../photos/service.js";
import { deleteOwnedPhotos, removePhotoFiles } from "../photos/store.js";
import { guidePlace } from "./place.js";

export type GuideRow = typeof guide.$inferSelect;
type Ref = { type: GuideTarget; id: string };
const key = (r: { type: string; id: string }) => `${r.type}:${r.id}`;

const isUuid = (s: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
/** Species and nodes have text ids; everything else a uuid, kept lower case so the same thing matches. */
const canonical = (r: Ref): Ref | null => {
  if (r.type === "species" || r.type === "node") return r;
  return isUuid(r.id) ? { type: r.type, id: r.id.toLowerCase() } : null;
};

const NAMED = { plant, location, area, system, vessel, equipment } as const;

/** The things' names, one query per type; a deleted thing is left out. */
export async function targetNames(db: Executor, refs: Ref[]): Promise<Map<string, string>> {
  const byType = new Map<GuideTarget, Set<string>>();
  for (const r of refs) byType.set(r.type, (byType.get(r.type) ?? new Set()).add(r.id));
  const out = new Map<string, string>();
  for (const [type, set] of byType) {
    const ids = [...set];
    let rows: { id: string; name: string | null }[];
    if (type === "species") {
      rows = (
        await db.select({ id: species.id, data: species.data }).from(species).where(inArray(species.id, ids))
      ).map((s) => ({ id: s.id, name: (s.data as Species).names.common }));
    } else if (type === "node") {
      rows = await db.select({ id: node.id, name: node.name }).from(node).where(inArray(node.id, ids));
    } else {
      const table = NAMED[type];
      rows = await db.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, ids));
    }
    for (const row of rows) out.set(`${type}:${row.id}`, row.name ?? row.id);
  }
  return out;
}

const coversOf = (row: Pick<GuideRow, "targetType" | "targetId">): Ref => ({
  type: row.targetType,
  id: row.targetId,
});

type ListRow = Omit<GuideRow, "body">;
const toItem = (row: ListRow, names: Map<string, string>): GuideListItem => ({
  id: row.id,
  title: row.title,
  covers: { ...coversOf(row), name: names.get(key(coversOf(row))) ?? null },
  created_at: row.createdAt.toISOString(),
  updated_at: row.updatedAt.toISOString(),
  changed_by: { type: row.changedByType, label: row.changedByLabel },
});

/** The thing a new or re-pointed guide covers, with its canonical id and name; 400 when there's no such thing. */
async function existingTarget(db: Executor, input: GuideCoversInput) {
  const ref = canonical(input);
  const name = ref && (await targetNames(db, [ref])).get(key(ref));
  if (!ref || name === null || name === undefined) throw invalid(GUIDE_MESSAGES.noTarget);
  return { ...ref, name };
}

export const changedBy = () => {
  const actor = currentActor();
  if (!actor) throw new Error("guides: no actor");
  return { changedByType: actor.type, changedByLabel: actor.label };
};

export const announce = (bus: EventBus | undefined, id: string) =>
  bus?.emit({ type: "live", event: { type: "guide", id } });

/** After an undo: tells open pages about the guides it changed. */
export function announceUndone(
  bus: EventBus | undefined,
  parts: { target: { type: string; id: string } | null; can: boolean }[],
) {
  for (const p of parts) if (p.can && p.target?.type === "guide") announce(bus, p.target.id);
}

export async function findGuide(db: Executor, id: string, lock = false): Promise<GuideRow | undefined> {
  if (!isUuid(id)) return undefined;
  const q = db.select().from(guide).where(eq(guide.id, id));
  const [row] = lock ? await q.for("update") : await q;
  return row;
}

async function viewOf(db: Executor, row: GuideRow): Promise<GuideView> {
  const names = await targetNames(db, [coversOf(row)]);
  const ids = guidePhotoIds(row.body);
  const found = ids.length ? await db.select().from(photo).where(inArray(photo.id, ids)) : [];
  const byId = new Map(found.map((p) => [p.id, p]));
  return {
    ...toItem(row, names),
    body: row.body,
    photos: ids.flatMap((id) => (byId.has(id) ? [photoView(byId.get(id)!)] : [])),
  };
}

export async function getGuide(db: Executor, id: string): Promise<GuideView> {
  const row = await findGuide(db, id);
  if (!row) throw new NotFoundError(GUIDE_MESSAGES.gone);
  return viewOf(db, row);
}

const listColumns = {
  id: guide.id,
  title: guide.title,
  targetType: guide.targetType,
  targetId: guide.targetId,
  createdAt: guide.createdAt,
  updatedAt: guide.updatedAt,
  changedByType: guide.changedByType,
  changedByLabel: guide.changedByLabel,
};

/**
 * What reaches a thing, closest first. A plant: its own, its kind's, its system's or vessel's, its area's, its
 * room's, its equipment's and those of a node on its pot. A room: its own, then its areas'. Anything else: its own
 * only.
 */
async function reachOf(db: Executor, target: Ref): Promise<Ref[]> {
  if (target.type === "location") {
    const areas = await db.select({ id: area.id }).from(area).where(eq(area.locationId, target.id));
    return [target, ...areas.map((a): Ref => ({ type: "area", id: a.id }))];
  }
  if (target.type !== "plant") return [target];
  const [p] = await db.select({ speciesId: plant.speciesId }).from(plant).where(eq(plant.id, target.id));
  if (!p) return [target];
  const out: Ref[] = [target, { type: "species", id: p.speciesId }];
  const spot = await spotOf(db, { type: "plant", id: target.id });
  if (!spot) return out;
  out.push({ type: spot.home.type, id: spot.home.id });
  if (spot.area) out.push({ type: "area", id: spot.area });
  out.push({ type: "location", id: spot.room });
  for (const a of await affectsOf(db, { type: "plant", id: target.id }))
    out.push({ type: "equipment", id: a.equipment.id });
  if (spot.home.type === "system") {
    const nodes = await db
      .selectDistinct({ id: node.id })
      .from(binding)
      .innerJoin(node, and(eq(node.id, binding.nodeId), ne(node.status, "removed")))
      .leftJoin(reservoir, and(eq(binding.targetType, "reservoir"), eq(reservoir.id, binding.targetId)))
      .where(
        and(
          isNull(binding.validTo),
          or(
            and(eq(binding.targetType, "system"), eq(binding.targetId, spot.home.id)),
            eq(reservoir.systemId, spot.home.id),
          ),
        ),
      )
      .orderBy(node.id);
    for (const n of nodes) out.push({ type: "node", id: n.id });
  }
  return out;
}

const likeText = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

export async function listGuides(db: Executor, query: GuideQuery = {}): Promise<GuideListItem[]> {
  const conds = [];
  const q = query.q?.trim();
  if (q) conds.push(or(ilike(guide.title, likeText(q)), ilike(guide.body, likeText(q))));
  let target: Ref | null = null;
  let reach: Ref[] = [];
  if (query.for_type && query.for_id) {
    target = canonical({ type: query.for_type, id: query.for_id });
    if (!target) return [];
    reach = await reachOf(db, target);
    conds.push(or(...reach.map((r) => and(eq(guide.targetType, r.type), eq(guide.targetId, r.id)))));
  }
  const rows = await db
    .select(listColumns)
    .from(guide)
    .where(and(...conds))
    .orderBy(desc(guide.updatedAt), desc(guide.id));
  if (target) {
    const room = target.type === "location";
    // A room's areas are equal to each other, so newest first holds across them.
    const rank = new Map(reach.map((r, i) => [key(r), room ? Math.min(i, 1) : i]));
    // A stable sort: newest first stays the order among guides for the same thing.
    rows.sort((a, b) => rank.get(key(coversOf(a)))! - rank.get(key(coversOf(b)))!);
  }
  const names = await targetNames(db, rows.map(coversOf));
  return rows.map((r) => toItem(r, names));
}

/** How many guides reach a thing. */
export const countGuidesFor = async (db: Executor, type: GuideTarget, id: string) =>
  (await listGuides(db, { for_type: type, for_id: id })).length;

export async function createGuide(db: Db, bus: EventBus | undefined, input: GuideInput): Promise<GuideView> {
  const { title, body, covers } = GuideInputSchema.parse(input);
  const out = await db.transaction(async (tx) => {
    const target = await existingTarget(tx, covers);
    const [row] = await tx
      .insert(guide)
      .values({ title, body, targetType: target.type, targetId: target.id, ...changedBy() })
      .returning();
    await record(tx, {
      action: "guide.create",
      target: { type: "guide", id: row!.id, label: row!.title },
      placeId: await guidePlace(tx, target),
      data: { covers: target, undo: { after: snapshotOf(row!) } },
    });
    return viewOf(tx, row!);
  });
  announce(bus, out.id);
  return out;
}

/** What a guide says, as far as undo compares and puts back. */
export const snapshotOf = (row: Pick<GuideRow, "title" | "body" | "targetType" | "targetId">) => ({
  title: row.title,
  body: row.body,
  targetType: row.targetType,
  targetId: row.targetId,
});
export type GuideSnapshot = ReturnType<typeof snapshotOf>;

/** Later than the last one, so `expected_updated_at` tells any two versions apart. */
export const nextUpdatedAt = (last: Date) => new Date(Math.max(clockNow().getTime(), last.getTime() + 1));

export async function patchGuide(db: Db, bus: EventBus | undefined, id: string, patch: GuidePatch): Promise<GuideView> {
  let changed = false;
  const out = await db.transaction(async (tx) => {
    const row = await findGuide(tx, id, true);
    if (!row) throw new NotFoundError(GUIDE_MESSAGES.gone);
    const expected = patch.expected_updated_at;
    if (expected !== undefined && Date.parse(expected) !== row.updatedAt.getTime())
      throw new ConflictError(GUIDE_MESSAGES.changed);
    const wanted = patch.covers && canonical(patch.covers);
    // The same covers as before needs no check, so a guide for a deleted thing can still be edited.
    const target =
      patch.covers && !(wanted && key(wanted) === key(coversOf(row)))
        ? await existingTarget(tx, patch.covers)
        : undefined;
    const before = snapshotOf(row);
    const after: GuideSnapshot = {
      title: patch.title ?? row.title,
      body: patch.body ?? row.body,
      targetType: target?.type ?? row.targetType,
      targetId: target?.id ?? row.targetId,
    };
    if (!changes(before, after, ["title", "body", "targetType", "targetId"])) return viewOf(tx, row);
    changed = true;
    const [saved] = await tx
      .update(guide)
      .set({ ...after, updatedAt: nextUpdatedAt(row.updatedAt), ...changedBy() })
      .where(eq(guide.id, row.id))
      .returning();
    const names = await targetNames(tx, [coversOf(row), coversOf(saved!)]);
    await record(tx, {
      action: "guide.update",
      target: { type: "guide", id: saved!.id, label: saved!.title },
      placeId: await guidePlace(tx, coversOf(saved!)),
      data: {
        covers: { ...coversOf(saved!), name: names.get(key(coversOf(saved!))) ?? null },
        changes: {
          ...changes(before, after, ["title"]),
          ...(target && { covers: [names.get(key(coversOf(row))) ?? null, target.name] }),
        },
        ...(before.body !== after.body && { body_changed: true }),
        undo: { before, after },
      },
    });
    return viewOf(tx, saved!);
  });
  if (changed) announce(bus, out.id);
  return out;
}

export async function deleteGuide(db: Db, bus: EventBus | undefined, photoDir: string, id: string) {
  const files = await db.transaction(async (tx) => {
    const row = await findGuide(tx, id, true);
    if (!row) throw new NotFoundError(GUIDE_MESSAGES.gone);
    const files = await removeGuide(tx, row);
    await record(tx, {
      action: "guide.delete",
      target: { type: "guide", id: row.id, label: row.title },
      placeId: await guidePlace(tx, coversOf(row)),
      data: {
        covers: { ...coversOf(row), name: (await targetNames(tx, [coversOf(row)])).get(key(coversOf(row))) ?? null },
        undo: {
          row: { ...snapshotOf(row), createdAt: row.createdAt.toISOString() },
          photos: files.photos,
        },
      },
    });
    return files.files;
  });
  await removePhotoFiles(photoDir, files);
  announce(bus, id);
  return { deleted: true };
}

/** Deletes the guide and the photos taken for it; `files` are removed by the caller after commit. */
export async function removeGuide(tx: Executor, row: GuideRow): Promise<{ files: string[]; photos: number }> {
  const [n] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(photo)
    .where(and(eq(photo.ownerType, "guide"), eq(photo.ownerId, row.id)));
  const files = await deleteOwnedPhotos(tx, "guide", [row.id]);
  await tx.delete(guide).where(eq(guide.id, row.id));
  return { files, photos: n!.n };
}
