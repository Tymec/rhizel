import type { Species } from "@rhizel/shared";
import { and, inArray, isNull } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import {
  equipment,
  location,
  placement,
  plant,
  seedBatch,
  type seedPacket,
  site,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { loadSpecies } from "../plants/service.js";

/** What a purchase shows for a thing or target that has been deleted since. */
export const DELETED = "Deleted";

/** "Hot pepper 'Habanada'". */
export const packetLabel = (cultivar: string | null, common: string) => (cultivar ? `${common} '${cultivar}'` : common);

/** "Hot pepper 'Habanada'", like a batch's label. */
export async function packetTarget(tx: Executor, row: typeof seedPacket.$inferSelect) {
  const sp = await loadSpecies(tx, row.speciesId);
  return { target: { type: "packet", id: row.id, label: packetLabel(row.cultivar, sp.names.common) } };
}

/** The room each target is in now (a plant by its open placement), in a fixed number of queries; null when none. */
export async function targetRooms(tx: Executor, targets: { targetType: string; targetId: string }[]) {
  const ids = (type: string) => [...new Set(targets.filter((t) => t.targetType === type).map((t) => t.targetId))];
  const [plantIds, batchIds, gearIds] = [ids("plant"), ids("batch"), ids("equipment")];
  const [places, batches] = await Promise.all([
    plantIds.length
      ? tx
          .select({ plantId: placement.plantId, siteId: placement.siteId, vesselId: placement.vesselId })
          .from(placement)
          .where(and(inArray(placement.plantId, plantIds), isNull(placement.validTo)))
      : [],
    batchIds.length
      ? tx
          .select({ id: seedBatch.id, vesselId: seedBatch.vesselId })
          .from(seedBatch)
          .where(inArray(seedBatch.id, batchIds))
      : [],
  ]);
  const siteIds = [...new Set(places.flatMap((p) => (p.siteId ? [p.siteId] : [])))];
  const sites = siteIds.length
    ? await tx.select({ id: site.id, systemId: site.systemId }).from(site).where(inArray(site.id, siteIds))
    : [];
  const sysIds = [...new Set([...ids("system"), ...sites.map((x) => x.systemId)])];
  const vesIds = [
    ...new Set([...ids("vessel"), ...batches.map((b) => b.vesselId), ...places.flatMap((p) => p.vesselId ?? [])]),
  ];
  const [systems, vessels, rooms, gear] = await Promise.all([
    sysIds.length
      ? tx.select({ id: system.id, loc: system.locationId }).from(system).where(inArray(system.id, sysIds))
      : [],
    vesIds.length
      ? tx.select({ id: vessel.id, loc: vessel.locationId }).from(vessel).where(inArray(vessel.id, vesIds))
      : [],
    tx.select({ id: location.id, name: location.name }).from(location),
    gearIds.length
      ? tx.select({ id: equipment.id, loc: equipment.locationId }).from(equipment).where(inArray(equipment.id, gearIds))
      : [],
  ]);
  const roomName = new Map(rooms.map((r) => [r.id, r.name]));
  const sysRoom = new Map(systems.map((x) => [x.id, x.loc]));
  const vesRoom = new Map(vessels.map((x) => [x.id, x.loc]));
  const siteRoom = new Map(sites.map((x) => [x.id, sysRoom.get(x.systemId)]));
  const plantRoom = new Map(
    places.map((p) => [
      p.plantId,
      p.vesselId ? vesRoom.get(p.vesselId) : p.siteId ? siteRoom.get(p.siteId) : undefined,
    ]),
  );
  const gearRoom = new Map(gear.map((x) => [x.id, x.loc]));
  const batchRoom = new Map(batches.map((b) => [b.id, vesRoom.get(b.vesselId)]));
  return (type: string, id: string): string | null => {
    const loc =
      type === "system"
        ? sysRoom.get(id)
        : type === "vessel"
          ? vesRoom.get(id)
          : type === "plant"
            ? plantRoom.get(id)
            : type === "batch"
              ? batchRoom.get(id)
              : type === "equipment"
                ? gearRoom.get(id)
                : undefined;
    return (loc && roomName.get(loc)) || null;
  };
}

/** Target names for use rows: one lookup per target type present. */
export async function useTargetNames(tx: Executor, uses: { targetType: string; targetId: string }[]) {
  const names = new Map<string, string>();
  const plain = (table: typeof system | typeof vessel | typeof plant | typeof equipment) => (ids: string[]) =>
    tx.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, ids));
  const lookups: Record<string, (ids: string[]) => Promise<{ id: string; name: string }[]>> = {
    system: plain(system),
    vessel: plain(vessel),
    plant: plain(plant),
    equipment: plain(equipment),
    batch: async (ids) => {
      const batches = await tx
        .select({ id: seedBatch.id, cultivar: seedBatch.cultivar, speciesId: seedBatch.speciesId })
        .from(seedBatch)
        .where(inArray(seedBatch.id, ids));
      if (batches.length === 0) return [];
      const sp = await tx
        .select({ id: species.id, data: species.data })
        .from(species)
        .where(inArray(species.id, [...new Set(batches.map((b) => b.speciesId))]));
      const common = new Map(sp.map((x) => [x.id, (x.data as Species).names.common]));
      return batches.map((b) => ({ id: b.id, name: packetLabel(b.cultivar, common.get(b.speciesId) ?? b.speciesId) }));
    },
  };
  await Promise.all(
    Object.entries(lookups).map(async ([type, find]) => {
      const ids = [...new Set(uses.filter((u) => u.targetType === type).map((u) => u.targetId))];
      if (ids.length === 0) return;
      for (const r of await find(ids)) names.set(`${type}:${r.id}`, r.name);
    }),
  );
  return (type: string, id: string) => names.get(`${type}:${id}`) ?? "";
}
