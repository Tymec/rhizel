import type { CameraSeen, ServeTarget } from "@rhizel/shared";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { type equipment, placement, plant, seedBatch, site, species, system, vessel } from "../db/schema.js";
import { reachOfMany } from "../gear/reach.js";

/**
 * What a camera looks at now, by its equipment scope: the live systems, vessels and plants it reaches (everything in
 * the room for a whole-room one), the plants placed in them, and the open seed batches in those vessels.
 */
export async function seenBy(tx: Executor, row: typeof equipment.$inferSelect): Promise<CameraSeen[]> {
  const picks = row.wholeRoom ? [] : ((await reachOfMany(tx, [row])).get(row.id) ?? []);
  const ids = (type: ServeTarget) => picks.filter((p) => p.type === type).map((p) => p.id);
  // Stale picks (a retired system, something moved to another room) are left out.
  const systems = await tx
    .select({ id: system.id, name: system.name })
    .from(system)
    .where(
      and(
        eq(system.locationId, row.locationId),
        ne(system.status, "retired"),
        row.wholeRoom ? undefined : inArray(system.id, ids("system")),
      ),
    );
  const vessels = await tx
    .select({ id: vessel.id, name: vessel.name })
    .from(vessel)
    .where(
      and(
        eq(vessel.locationId, row.locationId),
        eq(vessel.status, "active"),
        row.wholeRoom ? undefined : inArray(vessel.id, ids("vessel")),
      ),
    );
  const systemIds = systems.map((s) => s.id);
  const vesselIds = vessels.map((v) => v.id);
  const plants = await tx
    .select({ id: plant.id, name: plant.name })
    .from(placement)
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .leftJoin(site, eq(site.id, placement.siteId))
    .leftJoin(system, eq(system.id, site.systemId))
    .leftJoin(vessel, eq(vessel.id, placement.vesselId))
    .where(
      and(
        isNull(placement.validTo),
        eq(plant.status, "alive"),
        or(
          inArray(system.id, systemIds),
          inArray(vessel.id, vesselIds),
          and(
            inArray(plant.id, ids("plant")),
            or(eq(system.locationId, row.locationId), eq(vessel.locationId, row.locationId)),
          ),
        ),
      ),
    );
  const batches = await tx
    .select({
      id: seedBatch.id,
      name: sql<string>`coalesce(${seedBatch.cultivar}, ${species.data}->'names'->>'common', '')`,
    })
    .from(seedBatch)
    .innerJoin(species, eq(species.id, seedBatch.speciesId))
    .where(and(inArray(seedBatch.vesselId, vesselIds), eq(seedBatch.status, "active")));
  const of = (type: CameraSeen["type"], rows: { id: string; name: string }[]): CameraSeen[] =>
    rows.map((r) => ({ type, id: r.id, name: r.name })).sort((a, b) => a.name.localeCompare(b.name));
  return [...of("system", systems), ...of("vessel", vessels), ...of("batch", batches), ...of("plant", plants)];
}
