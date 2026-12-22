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
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import {
  energyPrice,
  equipment,
  equipmentPeriod,
  product,
  productContainer,
  productUse,
  purchase,
  purchaseLine,
  purchaseShare,
  seedBatch,
  seedPacket,
} from "../db/schema.js";
import { type Metered, type MeteredDay, meteredEnergy, wattsReadingOn } from "../external/energy.js";
import { usedWatts } from "../gear/energy.js";
import { reachOfMany } from "../gear/reach.js";
import { dayIn, type Landing, loadOccupancy, noonIn, type Occupancy } from "./occupancy.js";
import { priceOn } from "./prices.js";

/**
 * The attribution engine. Every cost starts as a **cost** on its first landing (the share's target, the use's
 * target, the batch a seed went into, what a light serves...), then **passes on** one level: a system to the
 * plants in it, a vessel to its plants and growing batches, a batch to the plants that came out of it. Each
 * resulting row is an **atom**: one cost on one final landing, in fractional minor units (never rounded here).
 *
 * The pieces are pure (costs from rows, pass-on, energy per day) so they can be tested without the database;
 * the loaders read everything a range needs in a fixed number of queries and hand it over.
 */

type AtomSource = "share" | "plant_link" | "equipment_link" | "use" | "seeds" | "energy";
type AtomRef = {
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
function passOn(occ: Occupancy, first: Landing, day: string): { to: Landing; share: number; via?: string }[] {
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

type EquipmentRow = {
  id: string;
  name: string;
  locationId: string;
  power: string;
  watts: number | null;
  hoursPerDay: number | null;
  level: number | null;
  levelMax: number | null;
  measuredWatts: number | null;
  measuredLevel: number | null;
  inUseSince: string;
  status: string;
  retiredAt: Date | null;
};

/** What an equipment ran on from `startsAt` until its next period (see `equipment_period`). */
type PeriodRow = {
  equipmentId: string;
  startsAt: Date;
  active: boolean;
  power: string;
  watts: number | null;
  hoursPerDay: number | null;
  /** What the estimate used then; null on periods from before MZ gear data (they cost `watts`). */
  usedWatts: number | null;
  serves: Landing[];
};

/** A period with the local day it starts on. */
type DayPeriod = Omit<PeriodRow, "startsAt"> & { from: string };

/**
 * An equipment's periods by local start day, oldest first; the latest change on a day wins that whole day. With no
 * periods (rows made outside the app's services), its current settings make one, ending on its retired day.
 */
function dayPeriods(e: EquipmentRow, periods: PeriodRow[], serves: Landing[], tz: string): DayPeriod[] {
  const own = periods.filter((p) => p.equipmentId === e.id).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const list: PeriodRow[] = own.length
    ? own
    : [
        {
          equipmentId: e.id,
          startsAt: new Date(0),
          active: true,
          power: e.power,
          watts: e.watts,
          hoursPerDay: e.hoursPerDay,
          usedWatts: usedWatts(e),
          serves,
        },
        ...(e.retiredAt
          ? [
              {
                equipmentId: e.id,
                startsAt: e.retiredAt,
                active: false,
                power: e.power,
                watts: e.watts,
                hoursPerDay: e.hoursPerDay,
                usedWatts: usedWatts(e),
                serves,
              },
            ]
          : []),
      ];
  const out: DayPeriod[] = [];
  for (const { startsAt, ...p } of list) {
    const from = dayIn(tz, startsAt);
    if (out.length && out[out.length - 1]!.from === from) out.pop();
    out.push({ ...p, from });
  }
  return out;
}

/** The period a day falls in; days before the first period use the first. */
function periodOn(list: DayPeriod[], day: string): DayPeriod {
  let best = list[0]!;
  for (const p of list) if (p.from <= day) best = p;
  return best;
}

/** The fixed estimate's kWh for a day; null when it can't be known. */
function estimateOf(p: Pick<PeriodRow, "watts" | "usedWatts" | "hoursPerDay">): number | null {
  const watts = p.usedWatts ?? p.watts;
  if (watts == null || p.hoursPerDay == null) return null;
  return (watts * p.hoursPerDay) / 1000;
}

type DayEnergy = { kwh: number; watts: number; hours: number; metered: boolean; estimated: boolean };

/**
 * The kWh an equipment uses on a day it is in use; null when it can't be known. `fixed`: the estimate. `metered`
 * (counted by its plug): the plug's watts held over the day; when they cover under half of it (today: of its hours
 * so far), the estimate instead, marked estimated.
 */
function energyFor(
  p: Pick<PeriodRow, "power" | "watts" | "usedWatts" | "hoursPerDay">,
  metered: MeteredDay | undefined,
): DayEnergy | null {
  const estimate = (estimated: boolean): DayEnergy | null => {
    const kwh = estimateOf(p);
    return kwh === null
      ? null
      : { kwh, watts: p.usedWatts ?? p.watts ?? 0, hours: p.hoursPerDay ?? 0, metered: false, estimated };
  };
  if (p.power === "fixed") return estimate(false);
  if (p.power !== "metered") return null;
  if (metered && metered.hours > 0 && metered.hours * 2 >= metered.length)
    return {
      kwh: metered.kwh,
      watts: (metered.kwh * 1000) / metered.hours,
      hours: metered.hours,
      metered: true,
      estimated: false,
    };
  return estimate(true);
}

/** The days in `range` an equipment may be in use: from `in_use_since`, never after today. */
function inUseDays(e: EquipmentRow, range: Range, today: string): string[] {
  const from = range.from && range.from > e.inUseSince ? range.from : e.inUseSince;
  const to = range.to < today ? range.to : today;
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export type EnergyDay = {
  equipment_id: string;
  name: string;
  room_id: string;
  /** Metered days: the plug's average over the hours it was known. */
  watts: number;
  hours_per_day: number;
  day: string;
  kwh: number;
  /** Counted by its plug. */
  metered: boolean;
  /** A metered day its plug covered under half of: the estimate stands in. */
  estimated: boolean;
  /** Null when no kWh price was in force that day. */
  minor: number | null;
  /** What the equipment served that day. */
  serves: Landing[];
};

/** Each equipment's in-use days counted by its plug, first to last (what to read plug watts for). */
function meteredWant(
  equipments: EquipmentRow[],
  periods: PeriodRow[],
  range: Range,
  today: string,
  tz: string,
): { id: string; from: string; to: string }[] {
  return equipments.flatMap((e) => {
    const list = dayPeriods(e, periods, [], tz);
    if (!list.some((p) => p.power === "metered")) return [];
    const days = inUseDays(e, range, today).filter((d) => {
      const p = periodOn(list, d);
      return p.active && p.power === "metered";
    });
    return days.length ? [{ id: e.id, from: days[0]!, to: days[days.length - 1]! }] : [];
  });
}

/**
 * Electricity per equipment per in-use day, each day worked out from the period it fell in (so changing watts,
 * hours or serves, or retiring and restoring, never rewrites the past). `serves` is the current serves, used only
 * for equipment with no periods.
 */
function energyRows(
  equipments: EquipmentRow[],
  periods: PeriodRow[],
  serves: Map<string, Landing[]>,
  prices: { from_on: string; per_kwh: number }[],
  range: Range,
  today: string,
  tz: string,
  metered: Metered = new Map(),
): EnergyDay[] {
  const out: EnergyDay[] = [];
  for (const e of equipments) {
    const list = dayPeriods(e, periods, serves.get(e.id) ?? [], tz);
    for (const day of inUseDays(e, range, today)) {
      const p = periodOn(list, day);
      if (!p.active) continue;
      const got = energyFor(p, metered.get(e.id)?.get(day));
      if (got === null) continue;
      const price = priceOn(prices, day);
      out.push({
        equipment_id: e.id,
        name: e.name,
        room_id: e.locationId,
        watts: got.watts,
        hours_per_day: got.hours,
        day,
        kwh: got.kwh,
        metered: got.metered,
        estimated: got.estimated,
        minor: price ? got.kwh * price.per_kwh * 100 : null,
        serves: p.serves,
      });
    }
  }
  return out;
}

/**
 * A day's energy split evenly over what the equipment served that day; serving nothing, on its room. A plant it
 * serves directly that isn't alive at noon (not yet acquired, or ended) leaves its share on the room, and so does a
 * system that was removed since.
 */
function energyCosts(occ: Occupancy, rows: EnergyDay[]): Cost[] {
  const nobody = (x: Landing, day: string) =>
    x.id !== null && ((x.type === "plant" && !occ.aliveAt(x.id, day)) || (x.type === "system" && !occ.hasSystem(x.id)));
  return rows.flatMap((r) => {
    const room: Landing = { type: "room", id: r.room_id };
    const lands: Landing[] = r.serves.length === 0 ? [room] : r.serves.map((x) => (nobody(x, r.day) ? room : x));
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

type LineRow = {
  id: string;
  purchaseId: string;
  boughtOn: string;
  amountMinor: number;
  quantity: number;
  linkType: string | null;
  linkId: string | null;
};
type ShareRow = { lineId: string; targetType: string; targetId: string; shareMinor: number };
type UseRow = {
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
type PacketRow = { id: string; countKind: string; count: number | null };
type BatchRow = {
  id: string;
  sownAt: string;
  sownCount: number;
  packetId: string | null;
  packetTaken: number;
};

const kindOf = (l: LineRow) => lineKind((l.linkType as LinkType | null) ?? null);
const lineRef = (l: LineRow) => ({ purchase_id: l.purchaseId, line_id: l.id });

/** Shares on lines bought in the range: each on its target, on the purchase day. */
function shareCosts(occ: Occupancy, lines: Map<string, LineRow>, shares: ShareRow[]): Cost[] {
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
function linkCosts(occ: Occupancy, lines: LineRow[], equipmentRoom: Map<string, string>): Cost[] {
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
function useCosts(occ: Occupancy, tz: string, uses: UseRow[]): Cost[] {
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

/** Seeds a batch used from its packet: what it took, or what it sowed when that is more (linked later, approximate). */
const seedsUsed = (b: BatchRow) => Math.max(b.packetTaken, b.sownCount);

/**
 * Seeds to price a packet's seed by: exact, what's left plus what its batches took; approximate, what it came with;
 * unknown, nothing. Never fewer than its batches used, so a packet never charges more than it cost (a batch linked
 * later, or an approximate packet sown past its count).
 */
function packetStartedWith(p: PacketRow, allBatches: BatchRow[]): number | null {
  if (p.countKind === "unknown" || p.count === null) return null;
  const own = allBatches.filter((b) => b.packetId === p.id);
  const started = p.countKind === "exact" ? p.count + own.reduce((a, b) => a + b.packetTaken, 0) : p.count;
  return Math.max(
    started,
    own.reduce((a, b) => a + seedsUsed(b), 0),
  );
}

/** Each batch sown in range from a priced packet: seeds sown x price per seed, on the batch, on its sowing day. */
function seedCosts(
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
        minor: (l.amountMinor / seeds) * seedsUsed(b),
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

/** What every equipment reaches now (its scope expanded: an area pick lands on its members, never on the area). */
export async function loadServes(db: Executor): Promise<Map<string, Landing[]>> {
  const rows = await db.select({ id: equipment.id, wholeRoom: equipment.wholeRoom }).from(equipment);
  return (await reachOfMany(db, rows)) as Map<string, Landing[]>;
}

async function loadPeriods(db: Executor): Promise<PeriodRow[]> {
  const rows = await db.select().from(equipmentPeriod);
  return rows.map((r) => ({
    equipmentId: r.equipmentId,
    startsAt: r.startsAt,
    active: r.active,
    power: r.power,
    watts: r.watts,
    hoursPerDay: r.hoursPerDay,
    usedWatts: r.usedWatts,
    serves: r.serves as Landing[],
  }));
}

async function loadEquipment(db: Executor): Promise<EquipmentRow[]> {
  return db
    .select({
      id: equipment.id,
      name: equipment.name,
      locationId: equipment.locationId,
      power: equipment.power,
      watts: equipment.watts,
      hoursPerDay: equipment.hoursPerDay,
      level: equipment.level,
      levelMax: equipment.levelMax,
      measuredWatts: equipment.measuredWatts,
      measuredLevel: equipment.measuredLevel,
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

/** The instant to count `today` up to: now, or noon when it isn't today any more (or yet). */
export function nowOn(tz: string, today: string, now = clockNow()): Date {
  return todayIn(tz, now) === today ? now : noonIn(tz, today);
}

/** Every cost in the range, as atoms (one per cost per final landing). `now` fixes "today" (tests). */
export async function attribute(db: Executor, tz: string, range: Range, now = clockNow()): Promise<Atom[]> {
  const { occ, costs } = await costsIn(db, tz, range, now);
  return costs.flatMap((c) => spread(occ, c));
}

/** Every cost in the range on its first landing, before passing on (and the occupancy to pass it on with, and the electricity). */
export async function costsIn(
  db: Executor,
  tz: string,
  range: Range,
  now = clockNow(),
): Promise<{ occ: Occupancy; costs: Cost[]; energy: EnergyDay[] }> {
  // Uses loaded with a day of slack either side (any zone); their local day is filtered exactly below.
  const usesFrom = range.from === null ? undefined : noonIn(tz, range.from).getTime() - 36 * 3_600_000;
  const usesTo = noonIn(tz, range.to).getTime() + 36 * 3_600_000;
  const [occ, rangeLines, packetLineRows, shares, usesRaw, packets, batches, equipments, servesOf, prices, periods] =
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
      loadServes(db),
      db.select({ from_on: energyPrice.fromOn, per_kwh: energyPrice.perKwh }).from(energyPrice),
      loadPeriods(db),
    ]);

  const lineById = new Map(rangeLines.map((l) => [l.id, l]));
  const packetLines = new Map(packetLineRows.map((l) => [l.linkId!, l]));
  // A left join gives a line of nulls for an untracked container.
  const uses: UseRow[] = usesRaw.map((u) => ({ ...u, line: u.line?.id ? (u.line as LineRow) : null }));
  const energy = await energyRowsOf(db, equipments, periods, servesOf, prices, range, now, tz);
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
    ...energyCosts(occ, energy),
  ];
  return { occ, costs: costs.filter((c) => inRange(range, c.day)), energy };
}

/** Electricity per equipment per day in the range (countable equipment only). */
export async function energyDays(db: Executor, tz: string, range: Range, now = clockNow()): Promise<EnergyDay[]> {
  const [equipments, periods, serves, prices] = await Promise.all([
    loadEquipment(db),
    loadPeriods(db),
    loadServes(db),
    db.select({ from_on: energyPrice.fromOn, per_kwh: energyPrice.perKwh }).from(energyPrice),
  ]);
  return energyRowsOf(db, equipments, periods, serves, prices, range, now, tz);
}

/** `energyRows` with the plug watts of metered days read first. */
async function energyRowsOf(
  db: Executor,
  equipments: EquipmentRow[],
  periods: PeriodRow[],
  serves: Map<string, Landing[]>,
  prices: { from_on: string; per_kwh: number }[],
  range: Range,
  now: Date,
  tz: string,
): Promise<EnergyDay[]> {
  const today = todayIn(tz, now);
  const metered = await meteredEnergy(db, meteredWant(equipments, periods, range, today, tz), tz, now);
  return energyRows(equipments, periods, serves, prices, range, today, tz, metered);
}

export type NotCounted = {
  equipment_id: string;
  name: string;
  reason: "watts" | "hours" | "metered";
  room_id: string | null;
};

/**
 * Active equipment whose electricity can't be worked out, and why. `metered`: counted by a plug it has no watts
 * reading from any more, and no estimate to fall back on.
 */
function notCountedOf(equipments: EquipmentRow[], plugged: Set<string>): NotCounted[] {
  return equipments.flatMap((e): NotCounted[] => {
    if (e.status !== "active") return [];
    const reason =
      e.power === "metered"
        ? plugged.has(e.id) || (usedWatts(e) != null && e.hoursPerDay != null)
          ? null
          : "metered"
        : e.power !== "fixed"
          ? null
          : usedWatts(e) == null
            ? "watts"
            : e.hoursPerDay == null
              ? "hours"
              : null;
    return reason ? [{ equipment_id: e.id, name: e.name, reason, room_id: e.locationId }] : [];
  });
}

export async function notCounted(db: Executor): Promise<NotCounted[]> {
  const [equipments, plugged] = await Promise.all([loadEquipment(db), wattsReadingOn(db)]);
  return notCountedOf(equipments, plugged);
}
