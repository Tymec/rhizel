import {
  GALLERY_KINDS,
  type GalleryKind,
  type GalleryOwner,
  type GalleryOwnerRef,
  type GalleryOwners,
  type GalleryPage,
  type GalleryPhoto,
  type GalleryQuery,
  todayIn,
} from "@rhizel/shared";
import { and, count, desc, eq, inArray, isNotNull, max, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import { decodeCursor, encodeCursor } from "../db/cursor.js";
import {
  healthIssue,
  journalEntry,
  node,
  photo,
  plant,
  product,
  seedBatch,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { invalid, NotFoundError } from "../errors.js";
import { timezoneFor } from "../settings/service.js";
import { photoView } from "./service.js";

// One photo list across the app's things. A health issue's photo counts for its plant, a note's for its plant or
// seed batch; receipts and packet, equipment, node and product photos never show. Both the REST routes and the
// assistant's tools read through here.

const je = alias(journalEntry, "je");
const hi = alias(healthIssue, "hi");

/** The kind a photo shows under, and the id of the thing. */
const gType = sql<GalleryKind>`case when ${photo.ownerType} = 'journal' and ${je.batchId} is not null then 'batch' when ${photo.ownerType} in ('journal', 'health_issue') then 'plant' else ${photo.ownerType} end`;
const gId = sql<string>`case ${photo.ownerType} when 'journal' then coalesce(${je.plantId}, ${je.batchId})::text when 'health_issue' then ${hi.plantId}::text else ${photo.ownerId} end`;

/** Photos that belong to something the Gallery shows (a note counts only while it isn't deleted). */
const shown = and(
  inArray(photo.ownerType, ["plant", "journal", "health_issue", "batch", "system", "vessel"]),
  sql`not (${photo.ownerType} = 'journal' and (${je.id} is null or ${je.deletedAt} is not null))`,
  sql`not (${photo.ownerType} = 'health_issue' and ${hi.id} is null)`,
) as SQL;

const onJe = sql`${photo.ownerType} = 'journal' and ${je.id}::text = ${photo.ownerId}`;
const onHi = sql`${photo.ownerType} = 'health_issue' and ${hi.id}::text = ${photo.ownerId}`;

type Ref = { type: GalleryKind; id: string };
const key = (r: Ref) => `${r.type}:${r.id}`;
const MISSING = { name: "", active: false };

/** Names and whether each thing is still in use; things that no longer exist are left out of the map. */
async function ownerInfo(db: Executor, refs: Ref[]): Promise<Map<string, { name: string; active: boolean }>> {
  const out = new Map<string, { name: string; active: boolean }>();
  const of = (type: GalleryKind) => [...new Set(refs.filter((r) => r.type === type).map((r) => r.id))];
  const plants = of("plant");
  if (plants.length)
    for (const r of await db
      .select({ id: plant.id, name: plant.name, status: plant.status })
      .from(plant)
      .where(inArray(plant.id, plants)))
      out.set(key({ type: "plant", id: r.id }), { name: r.name, active: r.status === "alive" });
  const batches = of("batch");
  if (batches.length)
    for (const r of await db
      .select({
        id: seedBatch.id,
        cultivar: seedBatch.cultivar,
        status: seedBatch.status,
        common: sql<string | null>`${species.data}->'names'->>'common'`,
      })
      .from(seedBatch)
      .leftJoin(species, eq(species.id, seedBatch.speciesId))
      .where(inArray(seedBatch.id, batches)))
      out.set(key({ type: "batch", id: r.id }), { name: r.cultivar ?? r.common ?? "", active: r.status === "active" });
  const systems = of("system");
  if (systems.length)
    for (const r of await db
      .select({ id: system.id, name: system.name, status: system.status })
      .from(system)
      .where(inArray(system.id, systems)))
      out.set(key({ type: "system", id: r.id }), { name: r.name, active: r.status !== "retired" });
  const vessels = of("vessel");
  if (vessels.length)
    for (const r of await db
      .select({ id: vessel.id, name: vessel.name, status: vessel.status })
      .from(vessel)
      .where(inArray(vessel.id, vessels)))
      out.set(key({ type: "vessel", id: r.id }), { name: r.name, active: r.status === "active" });
  return out;
}

const NO_SUCH: Record<GalleryKind, string> = {
  plant: "No such plant",
  batch: "No such seed batch",
  system: "No such system",
  vessel: "No such vessel",
};

/** The photos of one kind, as plain column comparisons (so the owner index can be used). */
const ofKind = (kind: GalleryKind): SQL => {
  if (kind === "plant")
    return or(
      inArray(photo.ownerType, ["plant", "health_issue"]),
      and(eq(photo.ownerType, "journal"), isNotNull(je.plantId)),
    ) as SQL;
  if (kind === "batch")
    return or(eq(photo.ownerType, "batch"), and(eq(photo.ownerType, "journal"), isNotNull(je.batchId))) as SQL;
  return eq(photo.ownerType, kind) as SQL;
};

/** The photos of one thing: its own, those of its notes, and for a plant also those of its health issues. */
const ofThing = ({ type, id }: Ref): SQL =>
  (type === "plant"
    ? or(
        and(eq(photo.ownerType, "plant"), eq(photo.ownerId, id)),
        and(eq(photo.ownerType, "journal"), eq(je.plantId, id)),
        and(eq(photo.ownerType, "health_issue"), eq(hi.plantId, id)),
      )
    : type === "batch"
      ? or(
          and(eq(photo.ownerType, "batch"), eq(photo.ownerId, id)),
          and(eq(photo.ownerType, "journal"), eq(je.batchId, id)),
        )
      : and(eq(photo.ownerType, type), eq(photo.ownerId, id))) as SQL;

/** The filter as a condition, and the thing it names (looked up: a missing one is a 404). */
async function filterOf(db: Executor, q: GalleryQuery): Promise<{ where: SQL; owner: GalleryOwnerRef | null }> {
  const things = GALLERY_KINDS.flatMap((type) => (q[type] ? [{ type, id: q[type] }] : []));
  if (things.length + (q.kind ? 1 : 0) > 1) throw invalid("Pick one filter");
  const thing = things[0];
  if (thing) {
    const info = (await ownerInfo(db, [thing])).get(key(thing));
    if (!info) throw new NotFoundError(NO_SUCH[thing.type]);
    return {
      where: ofThing(thing),
      owner: { ...thing, name: info.name },
    };
  }
  return { where: q.kind ? ofKind(q.kind) : sql`true`, owner: null };
}

/** Newest first, one filter at most; `next` is the cursor for the page after this one. */
export async function listGallery(
  db: Executor,
  config: Pick<Config, "timezone">,
  q: GalleryQuery,
): Promise<GalleryPage> {
  const { where: filter, owner } = await filterOf(db, q);
  const where = [shown, filter];
  if (q.before) {
    const [time, id] = decodeCursor(q.before);
    where.push(sql`(${photo.takenAt}, ${photo.id}) < (${time}::timestamptz, ${id}::uuid)`);
  }
  const rows = await db
    .select({ row: photo, cursor: sql<string>`${photo.takenAt}::text`, type: gType, owner: gId })
    .from(photo)
    .leftJoin(je, onJe)
    .leftJoin(hi, onHi)
    .where(and(...where))
    .orderBy(desc(photo.takenAt), desc(photo.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);

  const [{ n: total } = { n: 0 }] = await db
    .select({ n: count() })
    .from(photo)
    .leftJoin(je, onJe)
    .leftJoin(hi, onHi)
    .where(and(shown, filter));

  // Whole-month counts for the months this page touches, in the user's time zone.
  const tz = await timezoneFor(db, config);
  const monthOf = (d: Date) => todayIn(tz, d).slice(0, 7);
  const touched = [...new Set(page.map((r) => monthOf(r.row.takenAt)))];
  const months: Record<string, number> = {};
  if (touched.length) {
    const month = sql<string>`to_char(${photo.takenAt} at time zone ${tz}, 'YYYY-MM')`;
    const counted = await db
      .select({ month, n: count() })
      .from(photo)
      .leftJoin(je, onJe)
      .leftJoin(hi, onHi)
      .where(and(shown, filter, inArray(month, touched)))
      .groupBy(sql`1`);
    for (const c of counted) months[c.month] = c.n;
  }

  const info = await ownerInfo(
    db,
    page.map((r) => ({ type: r.type, id: r.owner })),
  );
  const photos: GalleryPhoto[] = page.map((r) => ({
    ...photoView(r.row),
    owner: { type: r.type, id: r.owner, name: (info.get(key({ type: r.type, id: r.owner })) ?? MISSING).name },
  }));
  return {
    photos,
    total,
    months,
    next: rows.length > q.limit && last ? encodeCursor(last.cursor, last.row.id) : null,
    filter_owner: owner,
  };
}

/** Every thing that has photos, the one with the newest photo first (the picker's list). */
export async function galleryOwners(db: Executor): Promise<GalleryOwners> {
  const rows = await db
    .select({
      type: gType,
      id: gId,
      n: count(),
      newest: max(photo.takenAt),
      newestId: sql<string>`(array_agg(${photo.id} order by ${photo.takenAt} desc, ${photo.id} desc))[1]`,
    })
    .from(photo)
    .leftJoin(je, onJe)
    .leftJoin(hi, onHi)
    .where(shown)
    .groupBy(gType, gId);
  const info = await ownerInfo(
    db,
    rows.map((r) => ({ type: r.type, id: r.id })),
  );
  const owners: GalleryOwner[] = rows
    .map((r) => {
      const found = info.get(key(r)) ?? MISSING;
      return {
        type: r.type,
        id: r.id,
        name: found.name,
        count: r.n,
        newest_at: r.newest!.toISOString(),
        thumb_url: `/api/photos/${r.newestId}/thumb`,
        active: found.active,
      };
    })
    .sort((a, b) => b.newest_at.localeCompare(a.newest_at) || a.id.localeCompare(b.id));
  const kinds = { plant: 0, batch: 0, system: 0, vessel: 0 } satisfies Record<GalleryKind, number>;
  for (const o of owners) kinds[o.type] += o.count;
  return { total: owners.reduce((s, o) => s + o.count, 0), kinds, owners };
}

/**
 * The photos of a node or a shelf product, newest first, for the assistant. They aren't Gallery photos (they show on
 * their own page only), so they're read by owner; the cursor is the Gallery's.
 */
export async function listOwnPhotos(
  db: Executor,
  thing: { type: "node" | "product"; id: string },
  q: { before?: string; limit: number },
) {
  const [owner] =
    thing.type === "node"
      ? await db.select({ name: node.name }).from(node).where(eq(node.id, thing.id))
      : await db.select({ name: product.name }).from(product).where(eq(product.id, thing.id));
  if (!owner) throw new NotFoundError(thing.type === "node" ? "No such node" : "No such product");
  const own = and(eq(photo.ownerType, thing.type), eq(photo.ownerId, thing.id))!;
  const where = [own];
  if (q.before) {
    const [time, id] = decodeCursor(q.before);
    where.push(sql`(${photo.takenAt}, ${photo.id}) < (${time}::timestamptz, ${id}::uuid)`);
  }
  const rows = await db
    .select({ row: photo, cursor: sql<string>`${photo.takenAt}::text` })
    .from(photo)
    .where(and(...where))
    .orderBy(desc(photo.takenAt), desc(photo.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const [total] = await db.select({ n: count() }).from(photo).where(own);
  const last = page.at(-1);
  const name = owner.name ?? thing.id;
  return {
    photos: page.map(({ row }) => ({
      id: row.id,
      taken_at: row.takenAt.toISOString(),
      caption: row.caption,
      moved_from: row.movedFrom,
      owner: { ...thing, name },
    })),
    total: total!.n,
    next: rows.length > q.limit && last ? encodeCursor(last.cursor, last.row.id) : null,
  };
}
