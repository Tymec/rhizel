import { parseLocalTime, todayIn } from "@rhizel/shared";
import { asc, max } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { batchCount, equipment, placement, plant, seedBatch, site, system, vessel } from "../db/schema.js";
import { endedGaps } from "../plants/gaps.js";

/** Where a cost lands. `room` and `general` never pass anything on. */
export type Landing = {
  type: "plant" | "system" | "vessel" | "batch" | "equipment" | "room" | "general";
  id: string | null;
};

/** The instant that is 12:00 on `day` in `tz` (DST-safe: the zone's offset on that day). */
export function noonIn(tz: string, day: string): Date {
  const d = parseLocalTime(`${day}T12:00`, tz);
  if (!d) throw new Error(`Bad day or zone: ${day} ${tz}`);
  return d;
}

/** The grower's calendar day of an instant. */
export const dayIn = (tz: string, at: Date): string => todayIn(tz, at);

export type OccupancyData = {
  placements: {
    plantId: string;
    siteId: string | null;
    vesselId: string | null;
    validFrom: Date;
    validTo: Date | null;
  }[];
  sites: { id: string; systemId: string }[];
  plants: { id: string; originBatchId: string | null; acquiredAt: string; endedAt: Date | null }[];
  batches: {
    id: string;
    vesselId: string;
    sownAt: string;
    status: string;
    doneAt: Date | null;
    /** The latest batch count's time (legacy done batches end there at the earliest). */
    lastCountAt: Date | null;
  }[];
  systems: { id: string; locationId: string }[];
  vessels: { id: string; locationId: string }[];
  equipment: { id: string; locationId: string }[];
  /** Stretches a plant was ended before being brought back. */
  gaps?: { plantId: string; from: Date; to: Date }[];
};

type Placed = OccupancyData["placements"][number];

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};
const openAt = (p: Placed, t: number) => p.validFrom.getTime() <= t && (p.validTo === null || p.validTo.getTime() > t);

/**
 * Who sits where, on any day, from rows loaded once. Pure: no queries, so the engine resolves every cost in
 * memory. A plant is in a system/vessel at an instant when a placement there is open then and the plant hadn't
 * ended yet; a batch is in its vessel from its sowing day through the day it was marked done.
 */
export class Occupancy {
  private readonly bySystem = new Map<string, Placed[]>();
  private readonly byVessel = new Map<string, Placed[]>();
  private readonly byPlant = new Map<string, Placed[]>();
  private readonly endedAt = new Map<string, number | null>();
  private readonly gaps = new Map<string, { from: Date; to: Date }[]>();
  private readonly acquiredOn = new Map<string, string>();
  private readonly batchesByVessel = new Map<string, { id: string; from: string; to: string | null }[]>();
  private readonly plantsByBatch = new Map<string, string[]>();
  private readonly batchVessel = new Map<string, string>();
  private readonly roomOfSystem = new Map<string, string>();
  private readonly roomOfVessel = new Map<string, string>();
  private readonly roomOfEquipment = new Map<string, string>();
  private readonly noons = new Map<string, number>();
  private readonly siteSystem: Map<string, string>;

  constructor(
    data: OccupancyData,
    private readonly tz: string,
  ) {
    this.siteSystem = new Map(data.sites.map((s) => [s.id, s.systemId]));
    for (const p of data.placements) {
      push(this.byPlant, p.plantId, p);
      if (p.vesselId) push(this.byVessel, p.vesselId, p);
      const sys = p.siteId ? this.siteSystem.get(p.siteId) : undefined;
      if (sys) push(this.bySystem, sys, p);
    }
    for (const g of data.gaps ?? []) push(this.gaps, g.plantId, g);
    const graduatedOn = new Map<string, string>();
    for (const pl of data.plants) {
      this.endedAt.set(pl.id, pl.endedAt?.getTime() ?? null);
      this.acquiredOn.set(pl.id, pl.acquiredAt);
      if (pl.originBatchId) {
        push(this.plantsByBatch, pl.originBatchId, pl.id);
        const last = graduatedOn.get(pl.originBatchId);
        if (!last || pl.acquiredAt > last) graduatedOn.set(pl.originBatchId, pl.acquiredAt);
      }
    }
    for (const b of data.batches) {
      this.batchVessel.set(b.id, b.vesselId);
      push(this.batchesByVessel, b.vesselId, { id: b.id, from: b.sownAt, to: this.batchEnd(b, graduatedOn.get(b.id)) });
    }
    for (const s of data.systems) this.roomOfSystem.set(s.id, s.locationId);
    for (const v of data.vessels) this.roomOfVessel.set(v.id, v.locationId);
    for (const e of data.equipment) this.roomOfEquipment.set(e.id, e.locationId);
  }

  /** The last day a batch sits in its vessel (inclusive); null while it's active. */
  private batchEnd(b: OccupancyData["batches"][number], graduated: string | undefined): string | null {
    if (b.doneAt) return dayIn(this.tz, b.doneAt);
    if (b.status === "active") return null;
    // Done before done_at existed: the latest sign of life, else just its sowing day.
    const counted = b.lastCountAt ? dayIn(this.tz, b.lastCountAt) : null;
    return [b.sownAt, counted, graduated].reduce<string>((a, x) => (x && x > a ? x : a), b.sownAt);
  }

  noon(day: string): number {
    let t = this.noons.get(day);
    if (t === undefined) {
      t = noonIn(this.tz, day).getTime();
      this.noons.set(day, t);
    }
    return t;
  }

  /** Plants in a system or vessel at noon of `day`, in placement order. */
  plantsIn(target: { type: "system" | "vessel"; id: string }, day: string): string[] {
    const t = this.noon(day);
    const rows = (target.type === "system" ? this.bySystem : this.byVessel).get(target.id) ?? [];
    const out = new Set<string>();
    for (const p of rows) if (openAt(p, t) && !this.endedBy(p.plantId, day)) out.add(p.plantId);
    return [...out];
  }

  /** Whether a plant was ended at noon of `day`. */
  endedBy(plantId: string, day: string): boolean {
    const ended = this.endedAt.get(plantId);
    const noon = this.noon(day);
    if (ended != null && ended <= noon) return true;
    return this.gaps.get(plantId)?.some((g) => g.from.getTime() <= noon && g.to.getTime() > noon) ?? false;
  }

  /** Whether a plant was alive at noon of `day`: acquired on or before it and not yet ended. */
  aliveAt(plantId: string, day: string): boolean {
    const acquired = this.acquiredOn.get(plantId);
    return acquired !== undefined && acquired <= day && !this.endedBy(plantId, day);
  }

  /** Whether a system is still there: undoing an added plant removes the pot made for it, past days and all. */
  hasSystem(id: string): boolean {
    return this.roomOfSystem.has(id);
  }

  /** Batches growing in a vessel on `day`. */
  batchesIn(vesselId: string, day: string): string[] {
    return (this.batchesByVessel.get(vesselId) ?? [])
      .filter((b) => b.from <= day && (b.to === null || b.to >= day))
      .map((b) => b.id);
  }

  /**
   * The plants that came out of a batch and hadn't ended by noon of `day`. Plants that graduate later still
   * count (a batch's seed cost on its sowing day reaches its eventual graduates).
   */
  plantsOf(batchId: string, day: string): string[] {
    return (this.plantsByBatch.get(batchId) ?? []).filter((id) => !this.endedBy(id, day));
  }

  /**
   * The seedlings of a batch still on its tray on `day`: graduates acquired after that day (one acquired on the day
   * has left the tray). A vessel's dated costs reach only these.
   */
  seedlingsOf(batchId: string, day: string): string[] {
    return (this.plantsByBatch.get(batchId) ?? []).filter((id) => (this.acquiredOn.get(id) ?? "") > day);
  }

  occupants(target: { type: "system" | "vessel"; id: string }, day: string): { plants: string[]; batches: string[] } {
    return {
      plants: this.plantsIn(target, day),
      batches: target.type === "vessel" ? this.batchesIn(target.id, day) : [],
    };
  }

  /**
   * Where a plant stood at the instant `at` (failing that, at noon of `day`, its own day): its system, if it was in
   * one, and its room.
   */
  placeOfPlant(plantId: string, at: Date, day: string): { system: string | null; room: string | null } {
    const rows = this.byPlant.get(plantId) ?? [];
    const noon = this.noon(day);
    return this.placeOf(rows.find((x) => openAt(x, at.getTime())) ?? rows.find((x) => openAt(x, noon)));
  }

  /**
   * Where a harvest was grown: where the plant stood then, or, logged after the plant ended or left its place, the
   * last place it had by then.
   */
  placeOfHarvest(plantId: string, at: Date, day: string): { system: string | null; room: string | null } {
    const stood = this.placeOfPlant(plantId, at, day);
    if (stood.system !== null || stood.room !== null) return stood;
    return this.placeOf((this.byPlant.get(plantId) ?? []).findLast((x) => x.validFrom.getTime() <= at.getTime()));
  }

  private placeOf(p: Placed | undefined): { system: string | null; room: string | null } {
    const system = (p?.siteId ? this.siteSystem.get(p.siteId) : undefined) ?? null;
    const room = p?.vesselId ? this.roomOfVessel.get(p.vesselId) : system ? this.roomOfSystem.get(system) : undefined;
    return { system, room: room ?? null };
  }

  /** The room a landing is in on `day`: a plant by its placement at noon, the rest by their own room. */
  roomOf(landing: Landing, day: string): string | null {
    if (landing.id === null) return null;
    switch (landing.type) {
      case "room":
        return landing.id;
      case "system":
        return this.roomOfSystem.get(landing.id) ?? null;
      case "vessel":
        return this.roomOfVessel.get(landing.id) ?? null;
      case "equipment":
        return this.roomOfEquipment.get(landing.id) ?? null;
      case "batch": {
        const v = this.batchVessel.get(landing.id);
        return v ? (this.roomOfVessel.get(v) ?? null) : null;
      }
      case "plant":
        return this.placeOfPlant(landing.id, new Date(this.noon(day)), day).room;
      case "general":
        return null;
    }
  }
}

/** Everything occupancy needs, in a fixed number of queries. */
export async function loadOccupancy(db: Executor, tz: string): Promise<Occupancy> {
  const [placements, sites, plants, batches, counts, systems, vessels, gear, gaps] = await Promise.all([
    db
      .select({
        plantId: placement.plantId,
        siteId: placement.siteId,
        vesselId: placement.vesselId,
        validFrom: placement.validFrom,
        validTo: placement.validTo,
      })
      .from(placement)
      .orderBy(asc(placement.validFrom), asc(placement.plantId)),
    db.select({ id: site.id, systemId: site.systemId }).from(site),
    db
      .select({
        id: plant.id,
        originBatchId: plant.originBatchId,
        acquiredAt: plant.acquiredAt,
        endedAt: plant.endedAt,
      })
      .from(plant)
      .orderBy(asc(plant.acquiredAt), asc(plant.id)),
    db
      .select({
        id: seedBatch.id,
        vesselId: seedBatch.vesselId,
        sownAt: seedBatch.sownAt,
        status: seedBatch.status,
        doneAt: seedBatch.doneAt,
      })
      .from(seedBatch)
      .orderBy(asc(seedBatch.sownAt), asc(seedBatch.id)),
    db
      .select({ batchId: batchCount.batchId, last: max(batchCount.time) })
      .from(batchCount)
      .groupBy(batchCount.batchId),
    db.select({ id: system.id, locationId: system.locationId }).from(system),
    db.select({ id: vessel.id, locationId: vessel.locationId }).from(vessel),
    db.select({ id: equipment.id, locationId: equipment.locationId }).from(equipment),
    endedGaps(db),
  ]);
  const last = new Map(counts.map((c) => [c.batchId, c.last]));
  return new Occupancy(
    {
      placements,
      sites,
      plants,
      batches: batches.map((b) => ({ ...b, lastCountAt: last.get(b.id) ?? null })),
      systems,
      vessels,
      equipment: gear,
      gaps,
    },
    tz,
  );
}

/** Plants (and, for a vessel, batches) in a system or vessel at noon of `day` in `tz`. */
export async function occupantsAt(
  db: Executor,
  tz: string,
  target: { type: "system" | "vessel"; id: string },
  day: string,
): Promise<{ plants: string[]; batches: string[] }> {
  return (await loadOccupancy(db, tz)).occupants(target, day);
}
