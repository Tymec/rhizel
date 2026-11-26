import {
  badgeLine,
  badgeTier,
  COST_PARTS,
  type CostPart,
  rangeFor,
  type ScopeMoney,
  type ScopeQuery,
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

const listed = (names: string[]) => {
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? `${shown} +${names.length - 3} more` : shown;
};

/** Keys by the money they carry, biggest first. */
function byAmount(atoms: Atom[], key: (a: Atom) => string | undefined): string[] {
  const m = new Map<string, number>();
  for (const a of atoms) {
    const k = key(a);
    if (k !== undefined) m.set(k, (m.get(k) ?? 0) + a.minor);
  }
  return [...m].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/** A part's detail line: equipment names, product names, the batch, the purchase lines. */
async function details(db: Executor, occ: Occupancy, atoms: Atom[], forPlant: boolean) {
  const useIds = [...new Set(atoms.flatMap((a) => (a.source === "use" && a.ref.use_id ? [a.ref.use_id] : [])))];
  const eqIds = [
    ...new Set(atoms.flatMap((a) => (a.source === "energy" && a.ref.equipment_id ? [a.ref.equipment_id] : []))),
  ];
  const batchIds = [...new Set(atoms.flatMap((a) => (a.source === "seeds" && a.ref.batch_id ? [a.ref.batch_id] : [])))];
  const lineIds = [...new Set(atoms.flatMap((a) => (a.ref.line_id ? [a.ref.line_id] : [])))];
  const [uses, eqs, batches, lines] = await Promise.all([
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
  ]);
  const useName = new Map(uses.map((u) => [u.id, u.name]));
  const eqName = new Map(eqs.map((e) => [e.id, e.name]));
  const sown = new Map(batches.map((b) => [b.id, b.sownAt]));
  const what = new Map(lines.map((l) => [l.id, l.what]));
  const batchLabel = (id: string) => {
    const on = sown.get(id) ?? "";
    const n = occ.plantsOf(id, on).length;
    return forPlant && n > 1 ? `batch ${on}, 1 of ${n} plants` : `batch ${on}`;
  };
  return (part: CostPart, of: Atom[]): string => {
    switch (part) {
      case "electricity":
        return listed(byAmount(of, (a) => eqName.get(a.ref.equipment_id ?? "")));
      case "shelf":
        return listed(byAmount(of, (a) => useName.get(a.ref.use_id ?? "")));
      case "seeds":
        return listed(byAmount(of, (a) => a.ref.batch_id).map(batchLabel));
      case "bought":
        return listed(byAmount(of, (a) => what.get(a.ref.line_id ?? "")));
    }
  };
}

const partOf = (a: Atom): CostPart => a.part ?? "bought";

async function plantSide(db: Executor, tz: string, id: string) {
  const [p] = await db
    .select({ name: plant.name, speciesId: plant.speciesId, acquiredAt: plant.acquiredAt, tracking: plant.tracking })
    .from(plant)
    .where(eq(plant.id, id));
  const [harvests, prices] = await Promise.all([
    db.select().from(harvest).where(eq(harvest.plantId, id)),
    db
      .select({ from_on: marketPrice.fromOn, per_kg: marketPrice.perKg, per_piece: marketPrice.perPiece })
      .from(marketPrice)
      .where(eq(marketPrice.speciesId, p!.speciesId)),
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
  const canHarvest = (prices.length > 0 || harvests.length > 0) && p!.tracking !== "display";
  return { plant: p!, gaveBack, canHarvest };
}

/**
 * A money card. Plant: what reached it (month and lifetime), its parts, what it gave back and the badge. System,
 * vessel and batch: everything that landed on it first, and how much of that passed on to plants. Room: everything
 * attributed inside it. `today` is the grower's today; `locale` formats the badge line's amounts.
 */
export async function scopeMoney(
  db: Executor,
  config: Config,
  scope: ScopeQuery,
  today: string,
  opts: { locale?: string } = {},
): Promise<ScopeMoney> {
  await assertExists(db, scope);
  const { tz, currency } = await moneyContext(db, config, opts.locale);
  const monthFrom = rangeFor("this_month", today).from!;
  const { occ, atoms } = await lifetimeAtoms(db, tz, today);
  const same = (l: { type: string; id: string | null }) => l.type === scope.type && l.id === scope.id;
  const mine = atoms.filter((a) =>
    scope.type === "plant" ? same(a.final) : scope.type === "room" ? a.room_id === scope.id : same(a.first),
  );
  const inMonth = (a: Atom) => a.day >= monthFrom;
  const lifetime = roundMinor(sumOf(mine.map((a) => a.minor)));
  const month = roundMinor(sumOf(mine.filter(inMonth).map((a) => a.minor)));

  const groups = COST_PARTS.map((part) => ({ part, of: mine.filter((a) => partOf(a) === part) })).filter(
    (g) => g.of.length > 0,
  );
  const minors = apportion(
    groups.map((g) => sumOf(g.of.map((a) => a.minor))),
    lifetime,
  );
  const detail = await details(db, occ, mine, scope.type === "plant");
  const parts = groups
    .map((g, i) => ({ part: g.part, minor: minors[i]!, detail: detail(g.part, g.of) }))
    .filter((p) => p.minor !== 0)
    .sort((a, b) => b.minor - a.minor || COST_PARTS.indexOf(a.part) - COST_PARTS.indexOf(b.part));

  let passedOn: ScopeMoney["passed_on"] = null;
  if (scope.type === "system" || scope.type === "vessel") {
    const passed = mine.filter(
      (a) => a.final.type === "plant" || (scope.type === "vessel" && a.final.type === "batch"),
    );
    passedOn = {
      month_minor: roundMinor(sumOf(passed.filter(inMonth).map((a) => a.minor))),
      lifetime_minor: roundMinor(sumOf(passed.map((a) => a.minor))),
      plants: new Set(passed.filter((a) => inMonth(a) && a.final.type === "plant").map((a) => a.final.id)).size,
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
      since: earliest,
      badge: null,
    };

  const { plant: p, gaveBack, canHarvest } = await plantSide(db, tz, scope.id);
  const tier = badgeTier(lifetime, gaveBack, canHarvest);
  const locale = opts.locale ?? "en";
  const fmt = (minor: number) => formatMoney(minor, currency, locale);
  const ratio = lifetime > 0 ? gaveBack / lifetime : 0;
  const vars = {
    name: p.name,
    owed: fmt(Math.max(0, lifetime - gaveBack)),
    times: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ratio),
    cost: fmt(lifetime),
  };
  return {
    month_minor: month,
    lifetime_minor: lifetime,
    gave_back_minor: gaveBack,
    passed_on: null,
    parts,
    since: p.acquiredAt,
    badge: tier ? { tier, pct: Math.round(ratio * 100), line: badgeLine(tier, scope.id, vars) } : null,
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
  at: { type: "plant" | "system" | "vessel"; id: string },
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
