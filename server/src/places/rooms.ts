import type { Location, LocationInput } from "@rhizel/shared";
import { and, ne, sql } from "drizzle-orm";
import { record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import { location } from "../db/schema.js";
import { ConflictError } from "../errors.js";

export const roomRef = (r: { id: string; name: string }) => ({ type: "location", id: r.id, label: r.name });

export const locationView = (r: typeof location.$inferSelect): Location => ({
  id: r.id,
  name: r.name,
  sort: r.sort,
  notes: r.notes,
  created_at: r.createdAt.toISOString(),
});

/** Room names are unique ignoring case (names arrive trimmed). */
export async function roomNameFree(db: Executor, name: string, exceptId?: string): Promise<void> {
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
      .values({ name: input.name, sort: input.sort ?? 0, notes: input.notes ?? null })
      .returning();
    await record(tx, { action: "location.create", target: roomRef(row!), placeId: row!.id });
    return locationView(row!);
  });
}
