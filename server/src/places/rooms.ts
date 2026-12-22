import type { Location, LocationInput } from "@rhizel/shared";
import { and, count, eq, ne, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import type { Db, Executor } from "../db/client.js";
import { equipment, location, rack, system, vessel } from "../db/schema.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { deleteRoomAreas } from "./areas.js";

const roomRef = (r: { id: string; name: string }) => ({ type: "location", id: r.id, label: r.name });

export const locationView = (r: typeof location.$inferSelect): Location => ({
  id: r.id,
  name: r.name,
  aliases: r.aliases,
  sort: r.sort,
  notes: r.notes,
  created_at: r.createdAt.toISOString(),
});

/** Room names are unique ignoring case (names arrive trimmed). */
async function roomNameFree(db: Executor, name: string, exceptId?: string): Promise<void> {
  const same = sql`lower(${location.name}) = lower(${name})`;
  const [row] = await db
    .select({ id: location.id })
    .from(location)
    .where(exceptId ? and(same, ne(location.id, exceptId)) : same);
  if (row) throw new ConflictError(`There's already a room called “${name}”`);
}

/** A new room (the app's Add room and the assistant's create_location). */
export async function createLocation(db: Db, input: LocationInput): Promise<Location> {
  await roomNameFree(db, input.name);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(location)
      .values({
        name: input.name,
        aliases: assertAliases(input.name, input.aliases),
        sort: input.sort ?? 0,
        notes: input.notes ?? null,
      })
      .returning();
    await record(tx, { action: "location.create", target: roomRef(row!), placeId: row!.id });
    return locationView(row!);
  });
}

/** The room with this name (ignoring case), or a new one; for the short add of a plant. Inside the caller's transaction. */
export async function findOrCreateRoom(tx: Executor, name: string): Promise<{ id: string; made: boolean }> {
  // Room names are unique in the app only: two adds naming a new room at once must not both create it.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`room:${name.toLowerCase()}`}))`);
  const [found] = await tx
    .select({ id: location.id })
    .from(location)
    .where(sql`lower(${location.name}) = lower(${name})`);
  if (found) return { id: found.id, made: false };
  const [row] = await tx.insert(location).values({ name }).returning();
  await record(tx, { action: "location.create", target: roomRef(row!), placeId: row!.id });
  return { id: row!.id, made: true };
}

export async function patchLocation(db: Db, id: string, input: Partial<LocationInput>): Promise<Location> {
  if (input.name !== undefined) await roomNameFree(db, input.name, id);
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(location).where(eq(location.id, id)).for("update");
    if (!old) throw new NotFoundError("No such room");
    // Drizzle refuses an empty SET, so an empty body is a plain read.
    if (Object.keys(input).length === 0) return locationView(old);
    const [row] = await tx
      .update(location)
      .set({ ...input, aliases: aliasPatch(old.aliases, input.aliases, input.name ?? old.name) })
      .where(eq(location.id, old.id))
      .returning();
    const diff = changes(old, row!, ["name", "sort", "notes", "aliases"]);
    if (diff)
      await record(tx, { action: "location.update", target: roomRef(row!), placeId: row!.id, data: { changes: diff } });
    return locationView(row!);
  });
}

const ROOM_NOT_EMPTY =
  "This room still has racks, systems, vessels or equipment (retired and archived ones count too), so it can't be deleted";

/** Only an empty room can go; archived vessels and retired systems count, they keep their history. */
export async function deleteLocation(db: Db, id: string): Promise<{ id: string; name: string }> {
  return db.transaction((tx) => deleteLocationIn(tx, id));
}

/** `deleteLocation` inside the caller's transaction. */
export async function deleteLocationIn(tx: Executor, id: string): Promise<{ id: string; name: string }> {
  const [row] = await tx.select().from(location).where(eq(location.id, id)).for("update");
  if (!row) throw new NotFoundError("No such room");
  const [racks] = await tx.select({ n: count() }).from(rack).where(eq(rack.locationId, row.id));
  const [systems] = await tx.select({ n: count() }).from(system).where(eq(system.locationId, row.id));
  const [vessels] = await tx.select({ n: count() }).from(vessel).where(eq(vessel.locationId, row.id));
  const [gear] = await tx.select({ n: count() }).from(equipment).where(eq(equipment.locationId, row.id));
  if (racks!.n > 0 || systems!.n > 0 || vessels!.n > 0 || gear!.n > 0) throw new ConflictError(ROOM_NOT_EMPTY);
  await deleteRoomAreas(tx, row.id);
  await tx.delete(location).where(eq(location.id, row.id));
  await record(tx, { action: "location.delete", target: roomRef(row), placeId: row.id });
  return { id: row.id, name: row.name };
}
