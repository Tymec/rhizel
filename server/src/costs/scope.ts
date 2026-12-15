import {
  badgeLine,
  badgePct,
  badgeTier,
  badgeTimes,
  COST_PARTS,
  type CostPart,
  type PartDetail,
  rangeFor,
  type ScopeMoney,
  type ScopePart,
  type ScopeQuery,
  type Species,
  speciesHarvestable,
  todayIn,
} from "@rhizel/shared";
import { eq, inArray } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import {
  equipment,
  harvest,
  location,
  marketPrice,
  plant,
  product,
  productUse,
  purchaseLine,
  seedBatch,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { type Atom, costsIn, spread } from "./engine.js";
import { apportion, formatMoney, moneyContext, roundMinor, sumOf } from "./money.js";
import { dayIn, noonIn, type Occupancy } from "./occupancy.js";
import { harvestValueMinor, priceOn } from "./prices.js";

/** Every atom up to `today`, with the occupancy they were spread with (one engine call). */
async function lifetimeAtoms(db: Executor, tz: string, today: string): Promise<{ occ: Occupancy; atoms: Atom[] }> {
  const { occ, costs } = await costsIn(db, tz, { from: null, to: today }, noonIn(tz, today));
  return { occ, atoms: costs.flatMap((c) => spread(occ, c)) };
}

const TABLES = { plant, system, vessel, room: location, batch: seedBatch } as const;

async function assertExists(db: Executor, scope: ScopeQuery) {
  const table = TABLES[scope.type];
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.id, scope.id));
  if (!row) throw new NotFoundError(`No such ${scope.type === "room" ? "room" : scope.type}`);
}

const TOP = 3;
const top = (names: string[]) => ({ names: names.slice(0, TOP), more: Math.max(0, names.length - TOP) });

/** Keys by the money they carry, biggest first. */
function byAmount(atoms: Atom[], key: (a: Atom) => string | undefined): string[] {
  const m = new Map<string, number>();
  for (const a of atoms) {
    const k = key(a);
    if (k !== undefined) m.set(k, (m.get(k) ?? 0) + a.minor);
  }
  return [...m].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/** A part's detail: equipment names, product names, the batch, the purchase lines, and what it came through. */
async function details(db: Executor, occ: Occupancy, atoms: Atom[], forPlant: boolean) {
  const useIds = [...new Set(atoms.flatMap((a) => (a.source === "use" && a.ref.use_id ? [a.ref.use_id] : [])))];
  const eqIds = [
    ...new Set(atoms.flatMap((a) => (a.source === "energy" && a.ref.equipment_id ? [a.ref.equipment_id] : []))),
  ];
  const batchIds = [...new Set(atoms.flatMap((a) => (a.source === "seeds" && a.ref.batch_id ? [a.ref.batch_id] : [])))];
  const lineIds = [...new Set(atoms.flatMap((a) => (a.ref.line_id ? [a.ref.line_id] : [])))];
  const firstIds = (type: "system" | "vessel") => [
    ...new Set(atoms.flatMap((a) => (forPlant && a.first.type === type && a.first.id ? [a.first.id] : []))),
  ];
  const [sysIds, vesIds] = [firstIds("system"), firstIds("vessel")];
  const [uses, eqs, batches, lines, systems, vessels] = await Promise.all([
    useIds.length
      ? db
          .select({ id: productUse.id, name: product.name })
          .from(productUse)
          .innerJoin(product, eq(product.id, productUse.productId))
          .where(inArray(productUse.id, useIds))
      : [],
    eqIds.length
      ? db.select({ id: equipment.id, name: equipment.name }).from(equipment).where(inArray(equipment.id, eqIds))
      : [],
    batchIds.length
      ? db.select({ id: seedBatch.id, sownAt: seedBatch.sownAt }).from(seedBatch).where(inArray(seedBatch.id, batchIds))
      : [],
    lineIds.length
      ? db
          .select({ id: purchaseLine.id, what: purchaseLine.what })
          .from(purchaseLine)
          .where(inArray(purchaseLine.id, lineIds))
      : [],
    sysIds.length ? db.select({ id: system.id, name: system.name }).from(system).where(inArray(system.id, sysIds)) : [],
    vesIds.length ? db.select({ id: vessel.id, name: vessel.name }).from(vessel).where(inArray(vessel.id, vesIds)) : [],
  ]);
  const useName = new Map(uses.map((u) => [u.id, u.name]));
  const eqName = new Map(eqs.map((e) => [e.id, e.name]));
  const sown = new Map(batches.map((b) => [b.id, b.sownAt]));
  const what = new Map(lines.map((l) => [l.id, l.what]));
  const placeName = new Map([...systems, ...vessels].map((x) => [x.id, x.name]));
  /** The system or vessel all of it came through, when there is exactly one (plant cards only). */
  const viaOf = (of: Atom[]): PartDetail["via"] => {
    const firsts = new Set(of.map((a) => `${a.first.type}:${a.first.id}`));
    if (firsts.size !== 1) return null;
    const f = of[0]!.first;
    if ((f.type !== "system" && f.type !== "vessel") || !f.id) return null;
    const name = placeName.get(f.id);
    return name ? { type: f.type, name } : null;
  };
  return (part: CostPart, of: Atom[]): PartDetail => {
    const empty = { names: [], more: 0, via: viaOf(of), batches: [] };
    switch (part) {
      case "electricity":
        return { ...empty, ...top(byAmount(of, (a) => eqName.get(a.ref.equipment_id ?? ""))) };
      case "shelf":
        return { ...empty, ...top(byAmount(of, (a) => useName.get(a.ref.use_id ?? ""))) };
      case "seeds":
        return {
          ...empty,
          via: null,
          batches: byAmount(of, (a) => a.ref.batch_id).map((id) => {
            const on = sown.get(id) ?? "";
            return { sown_on: on, plants: occ.plantsOf(id, on).length };
          }),
        };
      case "bought":
        return { ...empty, ...top(byAmount(of, (a) => what.get(a.ref.line_id ?? ""))) };
    }
  };
}

const partOf = (a: Atom): CostPart => a.part ?? "bought";

async function plantSide(db: Executor, tz: string, id: string) {
  const [p] = await db
    .select({ name: plant.name, speciesId: plant.speciesId, acquiredAt: plant.acquiredAt, tracking: plant.tracking })
    .from(plant)
    .where(eq(plant.id, id));
  const [harvests, prices, [sp]] = await Promise.all([
    db.select().from(harvest).where(eq(harvest.plantId, id)),
    db
      .select({ from_on: marketPrice.fromOn, per_kg: marketPrice.perKg, per_piece: marketPrice.perPiece })
      .from(marketPrice)
      .where(eq(marketPrice.speciesId, p!.speciesId)),
    db.select({ data: species.data }).from(species).where(eq(species.id, p!.speciesId)),
  ]);
  const gaveBack = sumOf(
    harvests.map(
      (h) =>
        harvestValueMinor(
          { weight_g: h.weightG, count: h.count, value_minor: h.valueMinor },
          priceOn(prices, dayIn(tz, h.time)),
        ).minor ?? 0,
    ),
  );
  // Can it be harvested? Not a display plant, and its species gives a crop (a fruiting stage or a crop icon), has a
  // market price, or the plant has harvests. Paid in good looks only when it can't (and gave nothing back).
  const crop = sp ? speciesHarvestable(sp.data as Species) : false;
  const canHarvest = p!.tracking !== "display" && (crop || prices.length > 0 || harvests.length > 0);
  return { plant: p!, gaveBack, canHarvest };
}

/**
 * A money card. Plant: what reached it (month and lifetime), its parts, what it gave back and the badge. System and
 * vessel: everything that landed on it first, and how much of that passed on to plants (and growing batches). Batch:
 * what landed on it (its seeds, its shares) and what a vessel passed to it, and how much went on to its plants.
 * Room: everything attributed inside it. `equipment` is this month's electricity per equipment in the card.
 * `today` is the grower's today; `locale` formats the badge line's amounts (default: the server's).
 */
export async function scopeMoney(
  db: Executor,
  config: Config,
  scope: ScopeQuery,
  today: string,
  opts: { locale?: string } = {},
): Promise<ScopeMoney> {
  await assertExists(db, scope);
  const { tz, currency, locale } = await moneyContext(db, config, opts.locale);
  const monthFrom = rangeFor("this_month", today).from!;
  const { occ, atoms } = await lifetimeAtoms(db, tz, today);
  const same = (l: { type: string; id: string | null }) => l.type === scope.type && l.id === scope.id;
  const mine = atoms.filter((a) =>
    scope.type === "plant"
      ? same(a.final)
      : scope.type === "room"
        ? a.room_id === scope.id
        : scope.type === "batch"
          ? same(a.first) || same(a.final) || a.via_batch === scope.id
          : same(a.first),
  );
  const inMonth = (a: Atom) => a.day >= monthFrom;
  const lifetime = roundMinor(sumOf(mine.map((a) => a.minor)));
  const month = roundMinor(sumOf(mine.filter(inMonth).map((a) => a.minor)));

  const detail = await details(db, occ, mine, scope.type === "plant");
  /** The parts of `of`, apportioned so they sum to `total`, biggest first. */
  const partsOf = (of: Atom[], total: number): ScopePart[] => {
    const groups = COST_PARTS.map((part) => ({ part, of: of.filter((a) => partOf(a) === part) })).filter(
      (g) => g.of.length > 0,
    );
    const minors = apportion(
      groups.map((g) => sumOf(g.of.map((a) => a.minor))),
      total,
    );
    return groups
      .map((g, i) => ({ part: g.part, minor: minors[i]!, detail: detail(g.part, g.of) }))
      .filter((p) => p.minor !== 0)
      .sort((a, b) => b.minor - a.minor || COST_PARTS.indexOf(a.part) - COST_PARTS.indexOf(b.part));
  };
  const parts = partsOf(mine, lifetime);
  const monthParts = partsOf(mine.filter(inMonth), month);

  // This month's electricity per equipment, biggest first.
  const energy = new Map<string, number>();
  for (const a of mine)
    if (a.source === "energy" && inMonth(a) && a.ref.equipment_id)
      energy.set(a.ref.equipment_id, (energy.get(a.ref.equipment_id) ?? 0) + a.minor);
  const equipmentMonth = [...energy]
    .map(([equipment_id, minor]) => ({ equipment_id, minor: roundMinor(minor) }))
    .filter((e) => e.minor > 0)
    .sort((a, b) => b.minor - a.minor || a.equipment_id.localeCompare(b.equipment_id));

  let passedOn: ScopeMoney["passed_on"] = null;
  if (scope.type === "batch") {
    const passed = mine.filter((a) => a.final.type === "plant");
    passedOn = {
      month_minor: roundMinor(sumOf(passed.filter(inMonth).map((a) => a.minor))),
      lifetime_minor: roundMinor(sumOf(passed.map((a) => a.minor))),
      plants: new Set(passed.filter(inMonth).map((a) => a.final.id)).size,
      batches: 0,
    };
  }
  if (scope.type === "system" || scope.type === "vessel") {
    const passed = mine.filter(
      (a) => a.final.type === "plant" || (scope.type === "vessel" && a.final.type === "batch"),
    );
    passedOn = {
      month_minor: roundMinor(sumOf(passed.filter(inMonth).map((a) => a.minor))),
      lifetime_minor: roundMinor(sumOf(passed.map((a) => a.minor))),
      plants: new Set(passed.filter((a) => inMonth(a) && a.final.type === "plant").map((a) => a.final.id)).size,
      batches: new Set(passed.filter((a) => inMonth(a) && a.final.type === "batch").map((a) => a.final.id)).size,
    };
  }

  const earliest = mine.reduce<string | null>((m, a) => (m === null || a.day < m ? a.day : m), null);
  if (scope.type !== "plant")
    return {
      month_minor: month,
      lifetime_minor: lifetime,
      gave_back_minor: 0,
      passed_on: passedOn,
      parts,
      month_parts: monthParts,
      since: earliest,
      badge: null,
      equipment: equipmentMonth,
    };

  const { plant: p, gaveBack, canHarvest } = await plantSide(db, tz, scope.id);
  const tier = badgeTier(lifetime, gaveBack, canHarvest);
  const fmt = (minor: number) => formatMoney(minor, currency, locale);
  const ratio = lifetime > 0 ? gaveBack / lifetime : 0;
  const vars = {
    name: p.name,
    owed: fmt(Math.max(0, lifetime - gaveBack)),
    times: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(badgeTimes(ratio)),
    cost: fmt(lifetime),
  };
  return {
    month_minor: month,
    lifetime_minor: lifetime,
    gave_back_minor: gaveBack,
    passed_on: null,
    parts,
    month_parts: monthParts,
    since: p.acquiredAt,
    badge: tier ? { tier, pct: badgePct(tier, ratio), line: badgeLine(tier, scope.id, vars) } : null,
    equipment: equipmentMonth,
  };
}

/**
 * What each care log's and treatment's priced uses cost at one scope: on a plant's timeline, what reached the
 * plant; on a system's or vessel's, what landed on it. A log with no priced uses has no entry.
 *
 * Caching point: every timeline load runs this full lifetime pass; cache `lifetimeAtoms` here if it gets slow.
 */
export async function logCosts(
  db: Executor,
  tz: string,
  at: { type: "plant" | "system" | "vessel" | "equipment"; id: string },
): Promise<{ maintenance: Map<string, number>; treatment: Map<string, number> }> {
  const { atoms } = await lifetimeAtoms(db, tz, todayIn(tz));
  const sums = { maintenance: new Map<string, number>(), treatment: new Map<string, number>() };
  for (const a of atoms) {
    if (a.source !== "use") continue;
    const l = at.type === "plant" ? a.final : a.first;
    if (l.type !== at.type || l.id !== at.id) continue;
    const add = (m: Map<string, number>, k: string | undefined) => k && m.set(k, (m.get(k) ?? 0) + a.minor);
    add(sums.maintenance, a.ref.maintenance_id);
    add(sums.treatment, a.ref.treatment_id);
  }
  for (const m of [sums.maintenance, sums.treatment]) for (const [k, v] of m) m.set(k, roundMinor(v));
  return sums;
}
