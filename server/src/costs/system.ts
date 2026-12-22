import { COST_PARTS, type SystemCosts, todayIn } from "@rhizel/shared";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import {
  energyPrice,
  equipment,
  location,
  plant,
  product,
  productUse,
  purchaseLine,
  system,
  vessel,
} from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { type Atom, costsIn, loadServes, notCounted, nowOn, type Range, spread } from "./engine.js";
import { apportion, moneyContext, roundMinor, sumOf } from "./money.js";
import { priceOn } from "./prices.js";
import { grownIn } from "./summary.js";

/** Groups atoms by a key, keeping their order; atoms without one are left out. */
function groupBy(atoms: Atom[], key: (a: Atom) => string | undefined): [string, Atom[]][] {
  const m = new Map<string, Atom[]>();
  for (const a of atoms) {
    const k = key(a);
    if (k === undefined) continue;
    const list = m.get(k);
    if (list) list.push(a);
    else m.set(k, [a]);
  }
  return [...m];
}

/** Each group's money, rounded so that together they make `total`. */
function sharesOf(groups: [string, Atom[]][], total: number): [string, Atom[], number][] {
  const minors = apportion(
    groups.map(([, of]) => sumOf(of.map((a) => a.minor))),
    total,
  );
  return groups.map(([k, of], i) => [k, of, minors[i]!]);
}

/**
 * One system's cost to run in a range, counted as it is used: what landed on the system first, as on its Money
 * card. A purchase counts when its share or its contents are used on the system, so none of this splits "spent".
 * `today` is the grower's today.
 */
export async function systemCosts(
  db: Executor,
  config: Config,
  systemId: string,
  range: Range,
  today: string,
  opts: { locale?: string } = {},
): Promise<SystemCosts> {
  const [place] = z.uuid().safeParse(systemId).success
    ? await db
        .select({ id: system.id, name: system.name, room_id: location.id, room: location.name })
        .from(system)
        .innerJoin(location, eq(location.id, system.locationId))
        .where(eq(system.id, systemId))
    : [];
  if (!place) throw new NotFoundError("No such system");
  // As stored: the asked one may be written in capitals.
  const { id } = place;
  const { tz, currency } = await moneyContext(db, config, opts.locale);
  const now = nowOn(tz, today);
  const { occ, costs, energy: days } = await costsIn(db, tz, range, now);
  const mine = costs.flatMap((c) => spread(occ, c)).filter((a) => a.first.type === "system" && a.first.id === id);
  const total = roundMinor(sumOf(mine.map((a) => a.minor)));

  const parts = sharesOf(
    groupBy(mine, (a) => a.part ?? "bought"),
    total,
  )
    .map(([part, , minor]) => ({ part: part as SystemCosts["parts"][number]["part"], minor }))
    .sort((a, b) => b.minor - a.minor || COST_PARTS.indexOf(a.part) - COST_PARTS.indexOf(b.part));
  const partMinor = (part: string) => parts.find((p) => p.part === part)?.minor ?? 0;

  const useIds = [...new Set(mine.flatMap((a) => (a.source === "use" && a.ref.use_id ? [a.ref.use_id] : [])))];
  const lineIds = [...new Set(mine.flatMap((a) => (a.source === "share" && a.ref.line_id ? [a.ref.line_id] : [])))];
  const [uses, lines, equipments, serves, prices, nc, grown] = await Promise.all([
    useIds.length
      ? db
          .select({ id: productUse.id, productId: product.id, name: product.name })
          .from(productUse)
          .innerJoin(product, eq(product.id, productUse.productId))
          .where(inArray(productUse.id, useIds))
      : [],
    lineIds.length
      ? db
          .select({ id: purchaseLine.id, what: purchaseLine.what })
          .from(purchaseLine)
          .where(inArray(purchaseLine.id, lineIds))
      : [],
    db.select({ id: equipment.id, kind: equipment.kind }).from(equipment),
    loadServes(db),
    db.select({ from_on: energyPrice.fromOn, per_kwh: energyPrice.perKwh }).from(energyPrice),
    notCounted(db),
    grownIn(db, tz, range, (plantId, at, day) => occ.placeOfHarvest(plantId, at, day).system === id),
  ]);

  const useProduct = new Map(uses.map((u) => [u.id, u]));
  const what = new Map(lines.map((l) => [l.id, l.what]));
  const usedRows: SystemCosts["used"] = [
    ...sharesOf(
      groupBy(mine, (a) => (a.source === "use" ? useProduct.get(a.ref.use_id ?? "")?.productId : undefined)),
      partMinor("shelf"),
    ).map(([key, of, minor]) => ({
      key,
      name: useProduct.get(of[0]!.ref.use_id!)!.name,
      uses: new Set(of.map((a) => a.ref.use_id)).size,
      bought_on: null,
      minor,
    })),
    ...sharesOf(
      groupBy(mine, (a) => (a.source === "share" ? a.ref.line_id : undefined)),
      partMinor("bought"),
    ).map(([key, of, minor]) => ({
      key,
      name: what.get(key) ?? "",
      uses: null,
      bought_on: of[0]!.day,
      minor,
    })),
  ].sort((a, b) => b.minor - a.minor || a.name.localeCompare(b.name));

  // What else each equipment serves, on the latest day in range that it served this system.
  const others = new Map<string, string[]>();
  const servesThis = (l: { type: string; id: string | null }) => l.type === "system" && l.id === id;
  for (const d of days)
    if (d.serves.some(servesThis))
      others.set(
        d.equipment_id,
        d.serves.flatMap((l) => (!servesThis(l) && l.id ? [`${l.type}:${l.id}`] : [])),
      );
  const ids = (type: string) =>
    [...others.values()].flat().flatMap((k) => (k.startsWith(`${type}:`) ? [k.slice(type.length + 1)] : []));
  const [systemIds, vesselIds, plantIds] = [ids("system"), ids("vessel"), ids("plant")];
  const named = await Promise.all([
    systemIds.length
      ? db.select({ id: system.id, name: system.name }).from(system).where(inArray(system.id, systemIds))
      : [],
    vesselIds.length
      ? db.select({ id: vessel.id, name: vessel.name }).from(vessel).where(inArray(vessel.id, vesselIds))
      : [],
    plantIds.length ? db.select({ id: plant.id, name: plant.name }).from(plant).where(inArray(plant.id, plantIds)) : [],
  ]);
  const names = new Map(named.flat().map((x) => [x.id, x.name]));
  const eqName = new Map(days.map((d) => [d.equipment_id, d.name]));
  const eqKind = new Map(equipments.map((e) => [e.id, e.kind]));
  const electricity = sharesOf(
    groupBy(mine, (a) => (a.source === "energy" ? a.ref.equipment_id : undefined)),
    partMinor("electricity"),
  )
    .map(([equipment_id, of, minor]) => ({
      equipment_id,
      name: eqName.get(equipment_id) ?? "",
      kind: eqKind.get(equipment_id) ?? "",
      minor,
      kwh: Number(sumOf(of.map((a) => a.kwh ?? 0)).toFixed(6)),
      also: (others.get(equipment_id) ?? []).flatMap((k) => names.get(k.slice(k.indexOf(":") + 1)) ?? []),
    }))
    .sort((a, b) => b.minor - a.minor || b.kwh - a.kwh || a.name.localeCompare(b.name));

  const passed = mine.filter((a) => a.final.type === "plant");
  return {
    from: range.from,
    to: range.to,
    currency,
    place,
    total_minor: total,
    passed_on: {
      minor: roundMinor(sumOf(passed.map((a) => a.minor))),
      plants: new Set(passed.map((a) => a.final.id)).size,
    },
    kwh: Number(sumOf(electricity.map((e) => e.kwh)).toFixed(6)),
    kwh_price: priceOn(prices, [range.to, todayIn(tz, now)].sort()[0]!)?.per_kwh ?? null,
    grown_minor: grown.minor,
    grown: { grams: grown.grams, pieces: grown.pieces },
    parts: parts.filter((p) => p.minor !== 0),
    electricity,
    used: usedRows,
    not_counted: nc.filter((n) => serves.get(n.equipment_id)?.some(servesThis)),
  };
}
