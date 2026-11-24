import { type Layout, type PlacementTarget, siteLabel } from "@hydrocore/shared";
import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { placement, plant, site, system, vessel } from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";

export const OCCUPANCY_MESSAGES = {
  siteGone: "That site no longer exists",
  vesselArchived: "That vessel is archived",
  systemHasPlants: "Move or end the plants in this system first",
  moveOff: (spots: string[]) => `Move the plants off ${spots.join(" and ")} first`,
  siteTaken: (spot: string, plant: string) => `${spot} already has ${plant}`,
} as const;

/** Sites (of `siteIds`) that have open placements, with how many plants are on each. */
export async function occupiedSites(
  tx: Executor,
  siteIds: string[],
): Promise<{ site_id: string; site_key: string; plants: number }[]> {
  if (siteIds.length === 0) return [];
  const rows = await tx
    .select({ site_id: site.id, site_key: site.siteKey, plants: count(placement.id) })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .where(and(inArray(placement.siteId, siteIds), isNull(placement.validTo)))
    .groupBy(site.id, site.siteKey)
    .orderBy(asc(site.siteKey));
  return rows;
}

/**
 * A plant can go into an active site of a non-retired system, or an active vessel.
 * Locks the target row so a concurrent layout change or archive waits for us.
 */
export async function assertPlaceable(tx: Executor, target: PlacementTarget): Promise<{ location_id: string }> {
  if (target.type === "site") {
    const [row] = await tx
      .select({
        status: site.status,
        siteKey: site.siteKey,
        systemStatus: system.status,
        locationId: system.locationId,
        layout: system.layout,
      })
      .from(site)
      .innerJoin(system, eq(system.id, site.systemId))
      .where(eq(site.id, target.id))
      // An update lock: two plants racing for the same grid spot queue up here.
      .for("update", { of: site });
    if (!row) throw new NotFoundError("No such site");
    if (row.status !== "active" || row.systemStatus === "retired")
      throw new HttpError(400, "invalid_input", OCCUPANCY_MESSAGES.siteGone);
    // A grid spot is one net pot: one plant. A single container (pot, glass) can hold several.
    const layout = row.layout as Layout;
    if (layout.type === "grid") {
      const [taken] = await tx
        .select({ name: plant.name })
        .from(placement)
        .innerJoin(plant, eq(plant.id, placement.plantId))
        .where(and(eq(placement.siteId, target.id), isNull(placement.validTo)))
        .limit(1);
      if (taken) throw new ConflictError(OCCUPANCY_MESSAGES.siteTaken(siteLabel(layout, row.siteKey), taken.name));
    }
    return { location_id: row.locationId };
  }
  const [row] = await tx
    .select({ status: vessel.status, locationId: vessel.locationId })
    .from(vessel)
    .where(eq(vessel.id, target.id))
    .for("share");
  if (!row) throw new NotFoundError("No such vessel");
  if (row.status !== "active") throw new HttpError(400, "invalid_input", OCCUPANCY_MESSAGES.vesselArchived);
  return { location_id: row.locationId };
}

/** Open placements in any site of the system. */
export async function systemPlantCount(tx: Executor, systemId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .where(and(eq(site.systemId, systemId), isNull(placement.validTo)));
  return row!.n;
}
