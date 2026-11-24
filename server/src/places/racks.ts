import type { Rack, RackInput } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import { location, rack, system } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";

export const rackRef = (r: { id: string; name: string }) => ({ type: "rack", id: r.id, label: r.name });
export const rackView = (r: typeof rack.$inferSelect): Rack => ({
  id: r.id,
  location_id: r.locationId,
  name: r.name,
  dims_cm: (r.dimsCm as Rack["dims_cm"]) ?? null,
  created_at: r.createdAt.toISOString(),
});

async function assertRoom(db: Executor, id: string) {
  const [row] = await db.select({ id: location.id }).from(location).where(eq(location.id, id));
  if (!row) throw new HttpError(400, "invalid_input", "Unknown room");
}

export async function createRack(db: Db, input: RackInput): Promise<Rack> {
  await assertRoom(db, input.location_id);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(rack)
      .values({ locationId: input.location_id, name: input.name, dimsCm: input.dims_cm ?? null })
      .returning();
    await record(tx, { action: "rack.create", target: rackRef(row!), placeId: row!.locationId });
    return rackView(row!);
  });
}

export type RackPatch = { location_id?: string; name?: string; dims_cm?: Rack["dims_cm"] };

/** Moving a rack to another room moves every system on it (retired ones too). */
export async function patchRack(db: Db, id: string, input: RackPatch): Promise<Rack> {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(rack).where(eq(rack.id, id)).for("update");
    if (!old) throw new NotFoundError("No such rack");
    const { location_id, name, dims_cm } = input;
    if (location_id && location_id !== old.locationId) {
      await assertRoom(tx, location_id);
      await tx.update(system).set({ locationId: location_id }).where(eq(system.rackId, old.id));
    }
    const [row] = await tx
      .update(rack)
      .set({
        locationId: location_id ?? old.locationId,
        name: name ?? old.name,
        dimsCm: dims_cm !== undefined ? dims_cm : old.dimsCm,
      })
      .where(eq(rack.id, old.id))
      .returning();
    const diff = changes(rackView(old), rackView(row!), ["name", "location_id", "dims_cm"]);
    if (diff)
      await record(tx, {
        action: "rack.update",
        target: rackRef(row!),
        placeId: row!.locationId,
        data: { changes: diff },
      });
    return rackView(row!);
  });
}
