import type { Rack, RackInput } from "@rhizel/shared";
import { and, eq, inArray, or } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import type { Db, Executor } from "../db/client.js";
import { area, equipment, equipmentServes, location, rack, system } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import { moveRackEquipment, pruneServesOf } from "../gear/equipment.js";
import { areaMembers, areaPicksOf, reachChanged } from "../gear/reach.js";

export const rackRef = (r: { id: string; name: string }) => ({ type: "rack", id: r.id, label: r.name });
export const rackView = (r: typeof rack.$inferSelect): Rack => ({
  id: r.id,
  location_id: r.locationId,
  name: r.name,
  aliases: r.aliases,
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
      .values({
        locationId: input.location_id,
        name: input.name,
        aliases: assertAliases(input.name, input.aliases),
        dimsCm: input.dims_cm ?? null,
      })
      .returning();
    await record(tx, { action: "rack.create", target: rackRef(row!), placeId: row!.locationId });
    return rackView(row!);
  });
}

export type RackPatch = { location_id?: string; name?: string; dims_cm?: Rack["dims_cm"]; aliases?: string[] };

/**
 * Moving a rack to another room moves every system (retired ones too) and every piece of equipment on it. Serves that
 * now cross rooms are dropped: equipment left behind stops serving the moved systems, and the moved equipment stops
 * serving what stayed. The systems leave their areas (the areas stay in the old room); lights on the rack that picked
 * an area keep the members that came along.
 */
export async function patchRack(db: Db, id: string, input: RackPatch): Promise<Rack> {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(rack).where(eq(rack.id, id)).for("update");
    if (!old) throw new NotFoundError("No such rack");
    const { location_id, name, dims_cm, aliases } = input;
    if (location_id && location_id !== old.locationId) {
      await assertRoom(tx, location_id);
      // The areas its systems stand in and its equipment picks, share-locked before the systems (deleteArea locks the
      // area, then its items and picks), so an area can't be deleted halfway through the move.
      const rackSystemAreas = tx.select({ id: system.areaId }).from(system).where(eq(system.rackId, old.id));
      const rackGearAreas = tx
        .select({ id: equipmentServes.targetId })
        .from(equipmentServes)
        .innerJoin(equipment, eq(equipment.id, equipmentServes.equipmentId))
        .where(and(eq(equipment.rackId, old.id), eq(equipmentServes.targetType, "area")));
      await tx
        .select({ id: area.id })
        .from(area)
        .where(or(inArray(area.id, rackSystemAreas), inArray(area.id, rackGearAreas)))
        .orderBy(area.id)
        .for("share");
      // Read what the areas hold before the systems leave them: the conversion keeps what came along.
      const onRack = await tx
        .select({ id: system.id, areaId: system.areaId })
        .from(system)
        .where(eq(system.rackId, old.id))
        .orderBy(system.id)
        .for("update");
      const oldAreas = [...new Set(onRack.flatMap((s) => (s.areaId ? [s.areaId] : [])))];
      const gear = await tx.select({ id: equipment.id }).from(equipment).where(eq(equipment.rackId, old.id));
      const members = await areaMembers(tx, [
        ...new Set([
          ...oldAreas,
          ...(await areaPicksOf(
            tx,
            gear.map((g) => g.id),
          )),
        ]),
      ]);
      // Room and area in one statement: the composite key would refuse them one at a time.
      const systems = onRack.length
        ? await tx
            .update(system)
            .set({ locationId: location_id, areaId: null })
            .where(
              inArray(
                system.id,
                onRack.map((s) => s.id),
              ),
            )
            .returning({ id: system.id })
        : [];
      await moveRackEquipment(tx, old.id, location_id, members);
      await pruneServesOf(
        tx,
        "system",
        systems.map((s) => s.id),
        location_id,
      );
      // Lights left on those areas no longer reach the systems that went.
      await reachChanged(tx, { areas: oldAreas });
    }
    const [row] = await tx
      .update(rack)
      .set({
        locationId: location_id ?? old.locationId,
        name: name ?? old.name,
        aliases: aliasPatch(old.aliases, aliases, name ?? old.name),
        dimsCm: dims_cm !== undefined ? dims_cm : old.dimsCm,
      })
      .where(eq(rack.id, old.id))
      .returning();
    const diff = changes(rackView(old), rackView(row!), ["name", "location_id", "dims_cm", "aliases"]);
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
