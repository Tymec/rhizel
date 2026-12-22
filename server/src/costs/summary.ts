import { type CostSummary, type LinkType, lineKind, type SpendKind, todayIn } from "@rhizel/shared";
import { and, eq, gte, lt, lte } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import {
  energyPrice,
  equipment,
  harvest,
  location,
  marketPrice,
  plant,
  purchase,
  purchaseLine,
  purchaseShare,
} from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { energyDays, notCounted, type Range } from "./engine.js";
import { apportion, moneyContext, roundMinor, sumOf } from "./money.js";
import { dayIn, type Landing, loadOccupancy, noonIn } from "./occupancy.js";
import { harvestValueMinor, priceOn } from "./prices.js";
import { listPurchases } from "./purchases.js";

const inRange = (r: Range, d: string) => (r.from === null || d >= r.from) && d <= r.to;
/** Kills float noise in summed kWh and grams. */
const tidy = (n: number) => Number(n.toFixed(6));

/** Rounded entries of a list that add up to `total`, zero entries dropped, biggest first. */
function rounded<T>(entries: [T, number][], total: number): [T, number][] {
  const minors = apportion(
    entries.map(([, v]) => v),
    total,
  );
  return entries
    .map(([k], i): [T, number] => [k, minors[i]!])
    .filter(([, v]) => v !== 0)
    .sort((a, b) => b[1] - a[1]);
}

/**
 * Harvests in a range, valued by the market price on their local day (or the grower's own figure). `keep` picks
 * one place's.
 */
export async function grownIn(
  db: Executor,
  tz: string,
  range: Range,
  keep?: (plantId: string, at: Date, day: string) => boolean,
) {
  // A day of slack either side (any zone); the local day is filtered exactly below.
  const from = range.from === null ? undefined : new Date(noonIn(tz, range.from).getTime() - 36 * 3_600_000);
  const to = new Date(noonIn(tz, range.to).getTime() + 36 * 3_600_000);
  const [rows, prices] = await Promise.all([
    db
      .select({
        plantId: harvest.plantId,
        time: harvest.time,
        count: harvest.count,
        weightG: harvest.weightG,
        valueMinor: harvest.valueMinor,
        speciesId: plant.speciesId,
      })
      .from(harvest)
      .innerJoin(plant, eq(plant.id, harvest.plantId))
      .where(and(from ? gte(harvest.time, from) : undefined, lt(harvest.time, to))),
    db
      .select({
        speciesId: marketPrice.speciesId,
        from_on: marketPrice.fromOn,
        per_kg: marketPrice.perKg,
        per_piece: marketPrice.perPiece,
      })
      .from(marketPrice),
  ]);
  let minor = 0;
  let grams = 0;
  let pieces = 0;
  for (const h of rows) {
    const day = dayIn(tz, h.time);
    if (!inRange(range, day) || (keep && !keep(h.plantId, h.time, day))) continue;
    const price = priceOn(
      prices.filter((p) => p.speciesId === h.speciesId),
      day,
    );
    minor += harvestValueMinor({ weight_g: h.weightG, count: h.count, value_minor: h.valueMinor }, price).minor ?? 0;
    grams += h.weightG ?? 0;
    pieces += h.count ?? 0;
  }
  return { minor, grams: tidy(grams), pieces };
}

/**
 * The Costs page: money out of the wallet in the range (purchases on their day, in full, and electricity per day),
 * where it went by kind and by room (both adding up to the spent total), electricity per equipment, value grown.
 * With `room`, the same for that room alone, so that the rooms and No room add up to the whole home. `now` fixes
 * "today" (tests).
 */
export async function costSummary(
  db: Db,
  config: Config,
  range: Range,
  opts: { now?: Date; locale?: string; room?: string } = {},
): Promise<CostSummary> {
  const now = opts.now ?? clockNow();
  const { tz, currency } = await moneyContext(db, config, opts.locale);
  const today = todayIn(tz, now);
  const bought = and(
    range.from === null ? undefined : gte(purchase.boughtOn, range.from),
    lte(purchase.boughtOn, range.to),
  );
  const [lines, shares, energy, prices, occ, equipments, rooms, nc, purchases] = await Promise.all([
    db
      .select({
        id: purchaseLine.id,
        purchaseId: purchaseLine.purchaseId,
        amountMinor: purchaseLine.amountMinor,
        linkType: purchaseLine.linkType,
        linkId: purchaseLine.linkId,
        boughtOn: purchase.boughtOn,
      })
      .from(purchaseLine)
      .innerJoin(purchase, eq(purchase.id, purchaseLine.purchaseId))
      .where(bought),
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
      .where(bought),
    energyDays(db, tz, range, now),
    db.select({ from_on: energyPrice.fromOn, per_kwh: energyPrice.perKwh }).from(energyPrice),
    loadOccupancy(db, tz),
    db.select({ id: equipment.id, locationId: equipment.locationId }).from(equipment),
    db.select({ id: location.id, name: location.name }).from(location),
    notCounted(db),
    listPurchases(db, range),
  ]);

  const add = <K>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v);

  // Where a line's money sits: its share targets' rooms on the purchase day; a link to equipment or a plant, its room.
  const equipmentRoom = new Map(equipments.map((e) => [e.id, e.locationId]));
  const sharesOf = new Map<string, typeof shares>();
  for (const s of shares) sharesOf.set(s.lineId, [...(sharesOf.get(s.lineId) ?? []), s]);
  const roomName = new Map(rooms.map((r) => [r.id, r.name]));
  const room = opts.room;
  if (room !== undefined && !roomName.has(room)) throw new NotFoundError("No such room");
  // A room id with no room behind it (gone, or never one) counts on No room.
  const known = (id: string | null) => (id !== null && roomName.has(id) ? id : null);
  const roomsOf = (l: (typeof lines)[number]): [string | null, number][] => {
    const own = sharesOf.get(l.id) ?? [];
    let at: [string | null, number][];
    if (own.length > 0)
      at = [
        ...own.map((s): [string | null, number] => [
          occ.roomOf({ type: s.targetType, id: s.targetId } as Landing, l.boughtOn),
          s.shareMinor,
        ]),
        // Shares always add up to the line; anything left over stays roomless.
        [null, l.amountMinor - sumOf(own.map((s) => s.shareMinor))],
      ];
    else if (l.linkType === "equipment" && l.linkId) at = [[equipmentRoom.get(l.linkId) ?? null, l.amountMinor]];
    else if (l.linkType === "plant" && l.linkId)
      at = [[occ.roomOf({ type: "plant", id: l.linkId }, l.boughtOn), l.amountMinor]];
    else at = [[null, l.amountMinor]];
    return at.map(([id, v]) => [known(id), v]);
  };

  // Bought money is whole minor units per line and share; only electricity has fractions.
  const boughtByRoom = new Map<string | null, number>();
  const byKind = new Map<SpendKind, number>();
  const partOfPurchase = new Map<string, number>();
  for (const l of lines) {
    for (const [id, v] of roomsOf(l)) {
      add(boughtByRoom, id, v);
      if (room !== undefined && id !== room) continue;
      add(byKind, lineKind((l.linkType as LinkType | null) ?? null), v);
      if (room !== undefined) add(partOfPurchase, l.purchaseId, v);
    }
  }
  const byRoom = new Map(boughtByRoom);
  for (const e of energy) add(byRoom, known(e.room_id), e.minor ?? 0);

  const allBought = sumOf(lines.map((l) => l.amountMinor));
  const allSpent = allBought + roundMinor(sumOf(energy.map((e) => e.minor ?? 0)));
  const roomRows = rounded([...byRoom], allSpent);
  const roomMinor = (id: string | null) => roomRows.find(([r]) => r === id)?.[1] ?? 0;
  const mine = room === undefined ? energy : energy.filter((e) => e.room_id === room);
  // A room's total is its row of the whole home's by-room split, so rooms and No room add up to it.
  const spent = room === undefined ? allSpent : roomMinor(room);
  const boughtMinor = room === undefined ? allBought : (boughtByRoom.get(room) ?? 0);
  const electricityMinor = spent - boughtMinor;
  add(byKind, "electricity", electricityMinor);

  const grown = await grownIn(
    db,
    tz,
    range,
    room === undefined ? undefined : (plantId, at, day) => occ.placeOfHarvest(plantId, at, day).room === room,
  );

  // Electricity per equipment.
  type Row = Omit<CostSummary["electricity"][number], "minor"> & { minor: number; room_id: string };
  const perEquipment = new Map<string, Row>();
  for (const e of mine) {
    const row = perEquipment.get(e.equipment_id) ?? {
      equipment_id: e.equipment_id,
      name: e.name,
      room_id: e.room_id,
      room: roomName.get(e.room_id) ?? null,
      watts: e.watts,
      hours_per_day: e.hours_per_day,
      kwh: 0,
      minor: 0,
      metered_days: 0,
      estimated_days: 0,
    };
    // Watts and hours as on the latest day in range (they may change over it).
    row.watts = e.watts;
    row.hours_per_day = e.hours_per_day;
    row.kwh += e.kwh;
    row.minor += e.minor ?? 0;
    if (e.metered || e.estimated) row.metered_days += 1;
    if (e.estimated) row.estimated_days += 1;
    perEquipment.set(e.equipment_id, row);
  }
  const eqRows = [...perEquipment.values()];
  const eqMinors = apportion(
    eqRows.map((r) => r.minor),
    electricityMinor,
  );
  const electricity = eqRows
    .map(({ room_id: _, ...r }, i) => ({ ...r, kwh: tidy(r.kwh), minor: eqMinors[i]! }))
    .sort((a, b) => b.minor - a.minor || b.kwh - a.kwh || a.name.localeCompare(b.name));

  return {
    from: range.from,
    to: range.to,
    currency,
    ...(room === undefined
      ? {}
      : { place: { id: room, name: roomName.get(room)!, all_minor: allSpent, no_room_minor: roomMinor(null) } }),
    spent_minor: spent,
    bought_minor: boughtMinor,
    electricity_minor: electricityMinor,
    kwh: tidy(sumOf(mine.map((e) => e.kwh))),
    // The price in force at the end of the range (today at the latest).
    kwh_price: priceOn(prices, [range.to, today].sort()[0]!)?.per_kwh ?? null,
    grown_minor: grown.minor,
    grown: { grams: grown.grams, pieces: grown.pieces },
    by_kind: rounded([...byKind], spent).map(([kind, minor]) => ({ kind, minor })),
    by_room: (room === undefined ? roomRows : []).map(([room_id, minor]) => ({
      room_id,
      name: (room_id !== null && roomName.get(room_id)) || "No room",
      minor,
    })),
    electricity,
    not_counted: room === undefined ? nc : nc.filter((n) => n.room_id === room),
    purchases:
      room === undefined
        ? purchases
        : purchases.flatMap((p) => {
            const part = partOfPurchase.get(p.id);
            return part === undefined ? [] : [{ ...p, part_minor: part }];
          }),
  };
}
