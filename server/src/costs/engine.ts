import {
  addDays,
  type CostPart,
  type LinkType,
  lineKind,
  type ProductUnit,
  type SpendKind,
  todayIn,
  toSmall,
} from "@rhizel/shared";
import { and, eq, gte, lt, lte, type SQL } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import {
  energyPrice,
  equipment,
  equipmentServes,
  product,
  productContainer,
  productUse,
  purchase,
  purchaseLine,
  purchaseShare,
  seedBatch,
  seedPacket,
} from "../db/schema.js";
import { dayIn, type Landing, loadOccupancy, noonIn, type Occupancy } from "./occupancy.js";
import { priceOn } from "./prices.js";

export type { Landing } from "./occupancy.js";

/**
 * The attribution engine. Every cost starts as a **cost** on its first landing (the share's target, the use's
 * target, the batch a seed went into, what a light serves...), then **passes on** one level: a system to the
 * plants in it, a vessel to its plants and growing batches, a batch to the plants that came out of it. Each
 * resulting row is an **atom**: one cost on one final landing, in fractional minor units (never rounded here).
 *
 * The pieces are pure (costs from rows, pass-on, energy per day) so they can be tested without the database;
 * the loaders read everything a range needs in a fixed number of queries and hand it over.
 */

export type AtomSource = "share" | "plant_link" | "equipment_link" | "use" | "seeds" | "energy";
export type AtomRef = {
  purchase_id?: string;
  line_id?: string;
  use_id?: string;
  equipment_id?: string;
  batch_id?: string;
  maintenance_id?: string;
  treatment_id?: string;
};
export type Atom = {
  day: string;
  minor: number;
  source: AtomSource;
  part: CostPart | null;
  kind: SpendKind;
  first: Landing;
  final: Landing;
  room_id: string | null;
  ref: AtomRef;
  /** Energy atoms only: this atom's share of the day's kWh (counted even when the day has no price). */
  kwh?: number;
  /** The batch a vessel's cost passed through on its way (to the batch itself, or on to its seedlings). */
  via_batch?: string;
};
/** A cost on its first landing, before it passes on. */
export type Cost = Omit<Atom, "final" | "via_batch">;
export type Range = { from: string | null; to: string };

// ------------------------------------------------------------------------------- pass-on (pure)

/**
 * Where a cost on `first` ends up on `day`, as fractions that sum to 1. Systems pass to the plants in them at
 * noon; vessels to their plants and growing batches (evenly per plant or batch), each batch on to the seedlings
 * still on the tray that day (graduates acquired after it; none: it stays on the batch); a cost on a batch itself
 * (its seeds) to every plant that came out of it. Nobody there: it stays. `via` names the batch a vessel's cost
 * passed through.
 */
export function passOn(occ: Occupancy, first: Landing, day: string): { to: Landing; share: number; via?: string }[] {
  const stay = [{ to: first, share: 1 }];
  if (first.id === null) return stay;
  const toPlants = (plants: string[], batchId: string, share: number, via: boolean) => {
    const v = via ? { via: batchId } : {};
    if (plants.length === 0) return [{ to: { type: "batch", id: batchId } as Landing, share, ...v }];
    return plants.map((id) => ({ to: { type: "plant", id } as Landing, share: share / plants.length, ...v }));
  };
  switch (first.type) {
    case "batch":
      return toPlants(occ.plantsOf(first.id, day), first.id, 1, false);
    case "system":
    case "vessel": {
      const { plants, batches } = occ.occupants({ type: first.type, id: first.id }, day);
      const n = plants.length + batches.length;
      if (n === 0) return stay;
      return [
        ...plants.map((id) => ({ to: { type: "plant", id } as Landing, share: 1 / n })),
        ...batches.flatMap((id) => toPlants(occ.seedlingsOf(id, day), id, 1 / n, true)),
      ];
    }
    default:
      return stay;
  }
}

/** A cost split into its atoms. */
export function spread(occ: Occupancy, cost: Cost): Atom[] {
  return passOn(occ, cost.first, cost.day).map(({ to, share, via }) => ({
    ...cost,
    minor: cost.minor * share,
    ...(cost.kwh === undefined ? {} : { kwh: cost.kwh * share }),
    final: to,
    ...(via ? { via_batch: via } : {}),
  }));
}

// ------------------------------------------------------------------------------- energy (pure)

export type EquipmentRow = {
  id: string;
  name: string;
  locationId: string;
  power: string;
  watts: number | null;
  hoursPerDay: number | null;
  inUseSince: string;
  status: string;
  retiredAt: Date | null;
};

/**
 * The kWh an equipment uses on a day it is in use; null when it can't be known. The one place `metered` will
 * plug in (smart plugs): today it gives the estimate for `fixed` only.
 */
export function energyFor(e: EquipmentRow, _day: string): number | null {
  if (e.power !== "fixed" || e.watts == null || e.hoursPerDay == null) return null;
  return (e.watts * e.hoursPerDay) / 1000;
}

/** The days in `range` an equipment is in use: from `in_use_since`, before its retired day, never after today. */
export function inUseDays(e: EquipmentRow, range: Range, today: string, tz: string): string[] {
  const from = range.from && range.from > e.inUseSince ? range.from : e.inUseSince;
  let to = range.to < today ? range.to : today;
  if (e.retiredAt) {
    const last = addDays(dayIn(tz, e.retiredAt), -1);
    if (last < to) to = last;
  }
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export type EnergyDay = {
  equipment_id: string;
  name: string;
  room_id: string;
  watts: number;
  hours_per_day: number;
  day: string;
  kwh: number;
  /** Null when no kWh price was in force that day. */
  minor: number | null;
};

export function energyRows(
  equipments: EquipmentRow[],
  prices: { from_on: string; per_kwh: number }[],
  range: Range,
  today: string,
  tz: string,
): EnergyDay[] {
  const out: EnergyDay[] = [];
  for (const e of equipments) {
    for (const day of inUseDays(e, range, today, tz)) {
      const kwh = energyFor(e, day);
      if (kwh === null) continue;
      const price = priceOn(prices, day);
      out.push({
        equipment_id: e.id,
        name: e.name,
        room_id: e.locationId,
        watts: e.watts ?? 0,
        hours_per_day: e.hoursPerDay ?? 0,
        day,
        kwh,
        minor: price ? kwh * price.per_kwh * 100 : null,
      });
    }
  }
  return out;
}

/**
 * A day's energy split evenly over what the equipment serves now; serving nothing, on its room. A plant it
 * serves directly that isn't alive at noon (not yet acquired, or ended) leaves its share on the room.
 */
export function energyCosts(occ: Occupancy, rows: EnergyDay[], serves: Map<string, Landing[]>): Cost[] {
  return rows.flatMap((r) => {
    const room: Landing = { type: "room", id: r.room_id };
    const targets = serves.get(r.equipment_id) ?? [];
    const lands: Landing[] =
      targets.length === 0
        ? [room]
        : targets.map((x) => (x.type === "plant" && x.id && !occ.aliveAt(x.id, r.day) ? room : x));
    return lands.map((first) => ({
      day: r.day,
      minor: (r.minor ?? 0) / lands.length,
      kwh: r.kwh / lands.length,
      source: "energy" as const,
      part: "electricity" as const,
      kind: "electricity" as const,
      first,
      // Electricity counts on the equipment's room (its current one).
      room_id: r.room_id,
      ref: { equipment_id: r.equipment_id },
    }));
  });
}

// ------------------------------------------------------------------------------- purchases, uses, seeds (pure)

export type LineRow = {
  id: string;
  purchaseId: string;
  boughtOn: string;
  amountMinor: number;
  quantity: number;
  linkType: string | null;
  linkId: string | null;
};
export type ShareRow = { lineId: string; targetType: string; targetId: string; shareMinor: number };
export type UseRow = {
  id: string;
  time: Date;
  amount: number;
  targetType: string;
  targetId: string;
  maintenanceId: string | null;
  treatmentId: string | null;
  productId: string;
  size: number;
  unit: string;
  /** The line its container was bought on (whatever the range), null when untracked. */
  line: LineRow | null;
};
export type PacketRow = { id: string; countKind: string; count: number | null };
export type BatchRow = {
  id: string;
  sownAt: string;
  sownCount: number;
  packetId: string | null;
  packetTaken: number;
};

const kindOf = (l: LineRow) => lineKind((l.linkType as LinkType | null) ?? null);
const lineRef = (l: LineRow) => ({ purchase_id: l.purchaseId, line_id: l.id });

/** Shares on lines bought in the range: each on its target, on the purchase day. */
export function shareCosts(occ: Occupancy, lines: Map<string, LineRow>, shares: ShareRow[]): Cost[] {
  return shares.flatMap((s) => {
    const l = lines.get(s.lineId);
    if (!l) return [];
    const first = { type: s.targetType, id: s.targetId } as Landing;
    return [
      {
        day: l.boughtOn,
        minor: s.shareMinor,
        source: "share" as const,
        part: "bought" as const,
        kind: kindOf(l),
        first,
        room_id: occ.roomOf(first, l.boughtOn),
        ref: lineRef(l),
      },
    ];
  });
}

/** Lines linked to a bought plant (on the plant) or to equipment (on its room, never a plant). */
export function linkCosts(occ: Occupancy, lines: LineRow[], equipmentRoom: Map<string, string>): Cost[] {
  return lines.flatMap((l): Cost[] => {
    if (l.linkType === "plant" && l.linkId) {
      const first: Landing = { type: "plant", id: l.linkId };
      return [
        {
          day: l.boughtOn,
          minor: l.amountMinor,
          source: "plant_link",
          part: "bought",
          kind: kindOf(l),
          first,
          room_id: occ.roomOf(first, l.boughtOn),
          ref: lineRef(l),
        },
      ];
    }
    if (l.linkType === "equipment" && l.linkId) {
      const room = equipmentRoom.get(l.linkId);
      if (!room) return [];
      return [
        {
          day: l.boughtOn,
          minor: l.amountMinor,
          source: "equipment_link",
          part: null,
          kind: kindOf(l),
          first: { type: "room", id: room },
          room_id: room,
          ref: { ...lineRef(l), equipment_id: l.linkId },
        },
      ];
    }
    return [];
  });
}

/** A use of a priced container: amount / container size x the container's price (line amount / quantity). */
export function useCosts(occ: Occupancy, tz: string, uses: UseRow[]): Cost[] {
  return uses.flatMap((u): Cost[] => {
    const l = u.line;
    const size = toSmall(u.size, u.unit as ProductUnit);
    // Only a line for this very product prices its container.
    if (l?.linkType !== "product" || l.linkId !== u.productId || !(size > 0)) return [];
    const day = dayIn(tz, u.time);
    const first = { type: u.targetType, id: u.targetId } as Landing;
    return [
      {
        day,
        minor: (u.amount / size) * (l.amountMinor / l.quantity),
        source: "use",
        part: "shelf",
        kind: "shelf",
        first,
        room_id: occ.roomOf(first, day),
        ref: {
          ...lineRef(l),
          use_id: u.id,
          ...(u.maintenanceId ? { maintenance_id: u.maintenanceId } : {}),
          ...(u.treatmentId ? { treatment_id: u.treatmentId } : {}),
        },
      },
    ];
  });
}

/**
 * Seeds a packet started with: exact, what's left plus what its batches took; approximate, what it came with;
 * unknown, nothing to price a seed by.
 */
export function packetStartedWith(p: PacketRow, allBatches: BatchRow[]): number | null {
  if (p.countKind === "unknown" || p.count === null) return null;
  if (p.countKind !== "exact") return p.count;
  return p.count + allBatches.reduce((a, b) => a + (b.packetId === p.id ? b.packetTaken : 0), 0);
}

/** Each batch sown in range from a priced packet: seeds sown x price per seed, on the batch, on its sowing day. */
export function seedCosts(
  occ: Occupancy,
  sown: BatchRow[],
  allBatches: BatchRow[],
  packets: Map<string, PacketRow>,
  packetLines: Map<string, LineRow>,
): Cost[] {
  return sown.flatMap((b): Cost[] => {
    const p = b.packetId ? packets.get(b.packetId) : undefined;
    const l = b.packetId ? packetLines.get(b.packetId) : undefined;
    if (!p || !l) return [];
    const seeds = packetStartedWith(p, allBatches);
    if (!seeds || seeds <= 0) return [];
    const first: Landing = { type: "batch", id: b.id };
    return [
      {
        day: b.sownAt,
        minor: (l.amountMinor / seeds) * (b.packetTaken > 0 ? b.packetTaken : b.sownCount),
        source: "seeds",
        part: "seeds",
        kind: kindOf(l),
        first,
        room_id: occ.roomOf(first, b.sownAt),
        ref: { ...lineRef(l), batch_id: b.id },
      },
    ];
  });
}

// ------------------------------------------------------------------------------- loaders

const inRange = (r: Range, d: string) => (r.from === null || d >= r.from) && d <= r.to;

async function loadEquipment(db: Executor): Promise<EquipmentRow[]> {
  return db
    .select({
      id: equipment.id,
      name: equipment.name,
      locationId: equipment.locationId,
      power: equipment.power,
      watts: equipment.watts,
      hoursPerDay: equipment.hoursPerDay,
      inUseSince: equipment.inUseSince,
      status: equipment.status,
      retiredAt: equipment.retiredAt,
    })
    .from(equipment)
    .orderBy(equipment.name, equipment.id);
}

const lineCols = {
  id: purchaseLine.id,
  purchaseId: purchaseLine.purchaseId,
  boughtOn: purchase.boughtOn,
  amountMinor: purchaseLine.amountMinor,
  quantity: purchaseLine.quantity,
  linkType: purchaseLine.linkType,
  linkId: purchaseLine.linkId,
};

const boughtIn = (r: Range): SQL | undefined =>
  and(r.from === null ? undefined : gte(purchase.boughtOn, r.from), lte(purchase.boughtOn, r.to));

/** Every cost in the range, as atoms (one per cost per final landing). `now` fixes "today" (tests). */
export async function attribute(db: Executor, tz: string, range: Range, now = new Date()): Promise<Atom[]> {
  const { occ, costs } = await costsIn(db, tz, range, now);
  return costs.flatMap((c) => spread(occ, c));
}

/** Every cost in the range on its first landing, before passing on (and the occupancy to pass it on with). */
export async function costsIn(
  db: Executor,
  tz: string,
  range: Range,
  now = new Date(),
): Promise<{ occ: Occupancy; costs: Cost[] }> {
  const today = todayIn(tz, now);
  // Uses loaded with a day of slack either side (any zone); their local day is filtered exactly below.
  const usesFrom = range.from === null ? undefined : noonIn(tz, range.from).getTime() - 36 * 3_600_000;
  const usesTo = noonIn(tz, range.to).getTime() + 36 * 3_600_000;
  const [occ, rangeLines, packetLineRows, shares, usesRaw, packets, batches, equipments, serves, prices] =
    await Promise.all([
      loadOccupancy(db, tz),
      db
        .select(lineCols)
        .from(purchaseLine)
        .innerJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
        .where(boughtIn(range)),
      // Packet prices, whenever the packet was bought.
      db
        .select(lineCols)
        .from(purchaseLine)
        .innerJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
        .where(eq(purchaseLine.linkType, "packet")),
      db
        .select({
          lineId: purchaseShare.lineId,
          targetType: purchaseShare.targetType,
          targetId: purchaseShare.targetId,
          shareMinor: purchaseShare.shareMinor,
        })
        .from(purchaseShare)
        .innerJoin(purchaseLine, eq(purchaseLine.id, purchaseShare.lineId))
        .innerJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
        .where(boughtIn(range)),
      db
        .select({
          id: productUse.id,
          time: productUse.time,
          amount: productUse.amount,
          targetType: productUse.targetType,
          targetId: productUse.targetId,
          maintenanceId: productUse.maintenanceId,
          treatmentId: productUse.treatmentId,
          productId: productUse.productId,
          size: productContainer.size,
          unit: product.unit,
          line: lineCols,
        })
        .from(productUse)
        .innerJoin(productContainer, eq(productContainer.id, productUse.containerId))
        .innerJoin(product, eq(product.id, productUse.productId))
        // The container's own line, whenever it was bought.
        .leftJoin(purchaseLine, eq(purchaseLine.id, productContainer.purchaseLineId))
        .leftJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
        .where(
          and(
            usesFrom === undefined ? undefined : gte(productUse.time, new Date(usesFrom)),
            lt(productUse.time, new Date(usesTo)),
          ),
        ),
      db.select({ id: seedPacket.id, countKind: seedPacket.countKind, count: seedPacket.count }).from(seedPacket),
      db
        .select({
          id: seedBatch.id,
          sownAt: seedBatch.sownAt,
          sownCount: seedBatch.sownCount,
          packetId: seedBatch.packetId,
          packetTaken: seedBatch.packetTaken,
        })
        .from(seedBatch),
      loadEquipment(db),
      db
        .select({
          equipmentId: equipmentServes.equipmentId,
          type: equipmentServes.targetType,
          id: equipmentServes.targetId,
        })
        .from(equipmentServes),
      db.select({ from_on: energyPrice.fromOn, per_kwh: energyPrice.perKwh }).from(energyPrice),
    ]);

  const lineById = new Map(rangeLines.map((l) => [l.id, l]));
  const packetLines = new Map(packetLineRows.map((l) => [l.linkId!, l]));
  // A left join gives a line of nulls for an untracked container.
  const uses: UseRow[] = usesRaw.map((u) => ({ ...u, line: u.line?.id ? (u.line as LineRow) : null }));
  const servesOf = new Map<string, Landing[]>();
  for (const s of serves) {
    const list = servesOf.get(s.equipmentId) ?? [];
    list.push({ type: s.type, id: s.id } as Landing);
    servesOf.set(s.equipmentId, list);
  }
  const costs: Cost[] = [
    ...shareCosts(occ, lineById, shares),
    ...linkCosts(occ, rangeLines, new Map(equipments.map((e) => [e.id, e.locationId]))),
    ...useCosts(occ, tz, uses),
    ...seedCosts(
      occ,
      batches.filter((b) => inRange(range, b.sownAt)),
      batches,
      new Map(packets.map((p) => [p.id, p])),
      packetLines,
    ),
    ...energyCosts(occ, energyRows(equipments, prices, range, today, tz), servesOf),
  ];
  return { occ, costs: costs.filter((c) => inRange(range, c.day)) };
}

/** Electricity per equipment per day in the range (countable equipment only). */
export async function energyDays(db: Executor, tz: string, range: Range, now = new Date()): Promise<EnergyDay[]> {
  const [equipments, prices] = await Promise.all([
    loadEquipment(db),
    db.select({ from_on: energyPrice.fromOn, per_kwh: energyPrice.perKwh }).from(energyPrice),
  ]);
  return energyRows(equipments, prices, range, todayIn(tz, now), tz);
}

export type NotCounted = {
  equipment_id: string;
  name: string;
  reason: "watts" | "hours" | "metered";
  room_id: string | null;
};

/** Active equipment whose electricity can't be worked out, and why. */
export function notCountedOf(equipments: EquipmentRow[]): NotCounted[] {
  return equipments.flatMap((e): NotCounted[] => {
    if (e.status !== "active") return [];
    const reason =
      e.power === "metered"
        ? "metered"
        : e.power !== "fixed"
          ? null
          : e.watts == null
            ? "watts"
            : e.hoursPerDay == null
              ? "hours"
              : null;
    return reason ? [{ equipment_id: e.id, name: e.name, reason, room_id: e.locationId }] : [];
  });
}

export async function notCounted(db: Executor): Promise<NotCounted[]> {
  return notCountedOf(await loadEquipment(db));
}
