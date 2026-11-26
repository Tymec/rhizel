import type { EnergyPriceInput, MarketPriceInput } from "@rhizel/shared";
import { and, desc, eq } from "drizzle-orm";
import { record } from "../activity/record.js";
import type { Db, Executor } from "../db/client.js";
import { energyPrice, marketPrice, species } from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { loadSpecies } from "../plants/service.js";

export type EnergyPriceView = { id: string; from_on: string; per_kwh: number };
export type MarketPriceView = { id: string; from_on: string; per_kg: number | null; per_piece: number | null };
export type ValueFrom = "override" | "per_kg" | "per_piece";

/** The row in force on `day`: the latest `from_on` on or before it (ISO dates compare as text); null before any. */
export function priceOn<T extends { from_on: string }>(rows: T[], day: string): T | null {
  let best: T | null = null;
  for (const r of rows) if (r.from_on <= day && (!best || r.from_on > best.from_on)) best = r;
  return best;
}

/** Whole minor units, halves away from zero. */
const roundMinor = (n: number) => {
  // Products of decimals miss exact halves by float error (0.49999999...): settle at 6 places before rounding.
  const x = Number(n.toFixed(6));
  return Math.sign(x) * Math.round(Math.abs(x));
};

/** What a harvest is worth: the grower's own figure, else weight x per-kg price, else count x per-piece price. */
export function harvestValueMinor(
  h: { weight_g: number | null; count: number | null; value_minor: number | null },
  price: { per_kg: number | null; per_piece: number | null } | null,
): { minor: number | null; from: ValueFrom | null } {
  if (h.value_minor !== null) return { minor: h.value_minor, from: "override" };
  if (price?.per_kg != null && h.weight_g != null)
    return { minor: roundMinor((h.weight_g / 1000) * price.per_kg * 100), from: "per_kg" };
  if (price?.per_piece != null && h.count != null)
    return { minor: roundMinor(h.count * price.per_piece * 100), from: "per_piece" };
  return { minor: null, from: null };
}

const energyView = (r: typeof energyPrice.$inferSelect): EnergyPriceView => ({
  id: r.id,
  from_on: r.fromOn,
  per_kwh: r.perKwh,
});
const marketView = (r: typeof marketPrice.$inferSelect): MarketPriceView => ({
  id: r.id,
  from_on: r.fromOn,
  per_kg: r.perKg,
  per_piece: r.perPiece,
});

export async function listEnergyPrices(db: Executor): Promise<EnergyPriceView[]> {
  return (await db.select().from(energyPrice).orderBy(desc(energyPrice.fromOn))).map(energyView);
}

export async function setEnergyPrice(db: Db, input: EnergyPriceInput): Promise<EnergyPriceView> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(energyPrice)
      .values({ fromOn: input.from_on, perKwh: input.per_kwh })
      .onConflictDoUpdate({ target: energyPrice.fromOn, set: { perKwh: input.per_kwh } })
      .returning();
    await record(tx, {
      action: "energy_price.set",
      data: { id: row!.id, from_on: input.from_on, per_kwh: input.per_kwh },
    });
    return energyView(row!);
  });
}

export async function deleteEnergyPrice(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(energyPrice).where(eq(energyPrice.id, id)).returning();
    if (!row) throw new NotFoundError("No such price");
    await record(tx, {
      action: "energy_price.delete",
      data: { id: row.id, from_on: row.fromOn, per_kwh: row.perKwh },
    });
  });
}

async function assertSpecies(tx: Executor, id: string) {
  const [row] = await tx.select({ id: species.id }).from(species).where(eq(species.id, id));
  if (!row) throw new NotFoundError(`No species "${id}"`);
}

const speciesTarget = async (tx: Executor, id: string) => ({
  type: "species",
  id,
  label: (await loadSpecies(tx, id)).names.common,
});

export async function listMarketPrices(db: Executor, speciesId: string): Promise<MarketPriceView[]> {
  await assertSpecies(db, speciesId);
  return (
    await db.select().from(marketPrice).where(eq(marketPrice.speciesId, speciesId)).orderBy(desc(marketPrice.fromOn))
  ).map(marketView);
}

export async function setMarketPrice(db: Db, speciesId: string, input: MarketPriceInput): Promise<MarketPriceView> {
  return db.transaction(async (tx) => {
    await assertSpecies(tx, speciesId);
    const set = { perKg: input.per_kg ?? null, perPiece: input.per_piece ?? null };
    const [row] = await tx
      .insert(marketPrice)
      .values({ speciesId, fromOn: input.from_on, ...set })
      .onConflictDoUpdate({ target: [marketPrice.speciesId, marketPrice.fromOn], set })
      .returning();
    await record(tx, {
      action: "market_price.set",
      target: await speciesTarget(tx, speciesId),
      data: { from_on: input.from_on, per_kg: set.perKg, per_piece: set.perPiece },
    });
    return marketView(row!);
  });
}

export async function deleteMarketPrice(db: Db, speciesId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    await assertSpecies(tx, speciesId);
    const [row] = await tx
      .delete(marketPrice)
      .where(and(eq(marketPrice.id, id), eq(marketPrice.speciesId, speciesId)))
      .returning();
    if (!row) throw new NotFoundError("No such price");
    await record(tx, {
      action: "market_price.delete",
      target: await speciesTarget(tx, speciesId),
      data: { from_on: row.fromOn, per_kg: row.perKg, per_piece: row.perPiece },
    });
  });
}

/** A species' market prices (any order), for valuing its harvests. */
export async function marketPricesBySpecies(
  db: Executor,
  speciesId: string,
): Promise<{ from_on: string; per_kg: number | null; per_piece: number | null }[]> {
  const rows = await db
    .select({ from_on: marketPrice.fromOn, per_kg: marketPrice.perKg, per_piece: marketPrice.perPiece })
    .from(marketPrice)
    .where(eq(marketPrice.speciesId, speciesId));
  return rows;
}
