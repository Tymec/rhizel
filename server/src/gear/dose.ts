import {
  type CareKind,
  type CareScope,
  type Container,
  type DoseSuggestion,
  doseAmount,
  doseFor,
  NUTRIENT_CARE_KINDS,
  SPECIES_STAGES,
  type SpeciesStage,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { resolveScope, type ScopeRef } from "../care/logs.js";
import type { Executor } from "../db/client.js";
import {
  maintenance,
  placement,
  plant,
  plantStage,
  product,
  productUse,
  reservoir,
  site,
  system,
} from "../db/schema.js";
import { shelfOrder } from "./uses.js";

const FEEDS = ["nutrient", "supplement"];
const ofScope = (s: ScopeRef) => and(eq(maintenance.scopeType, s.type), eq(maintenance.scopeId, s.id));
const nutrientKinds = inArray(maintenance.kind, [...NUTRIENT_CARE_KINDS]);

async function reservoirLitres(tx: Executor, id: string): Promise<number | null> {
  const [res] = await tx
    .select({ v: reservoir.volumeL })
    .from(reservoir)
    .where(and(eq(reservoir.systemId, id), isNotNull(reservoir.volumeL)))
    .limit(1);
  return res?.v || null;
}

/** A system's reservoir volume, else its container's. */
export async function systemLitres(tx: Executor, id: string): Promise<number | null> {
  const res = await reservoirLitres(tx, id);
  if (res) return res;
  const [row] = await tx.select({ container: system.container }).from(system).where(eq(system.id, id));
  return (row?.container as Container | null)?.volume_l ?? null;
}

/** The litres on the newest nutrient-kind log of the scope that has any. */
async function lastLitres(tx: Executor, s: ScopeRef): Promise<number | null> {
  const [row] = await tx
    .select({ litres: sql<number>`(${maintenance.data}->>'litres')::float8` })
    .from(maintenance)
    .where(
      and(
        ofScope(s),
        nutrientKinds,
        sql`case when jsonb_typeof(${maintenance.data}->'litres') = 'number' then (${maintenance.data}->>'litres')::float8 end > 0`,
      ),
    )
    .orderBy(desc(maintenance.time))
    .limit(1);
  return row?.litres ?? null;
}

/** The latest stage most of the scope's living plants are in; ties go to the later stage. */
async function scopeStage(tx: Executor, s: ScopeRef): Promise<SpeciesStage | null> {
  const alive = eq(plant.status, "alive");
  const open = isNull(placement.validTo);
  const ids =
    s.type === "plant"
      ? (
          await tx
            .select({ id: plant.id })
            .from(plant)
            .where(and(eq(plant.id, s.id), alive))
        ).map((r) => r.id)
      : (
          await tx
            .select({ id: placement.plantId })
            .from(placement)
            .innerJoin(plant, eq(plant.id, placement.plantId))
            .leftJoin(site, eq(site.id, placement.siteId))
            .where(and(open, alive, s.type === "system" ? eq(site.systemId, s.id) : eq(placement.vesselId, s.id)))
        ).map((r) => r.id);
  if (ids.length === 0) return null;
  const latest = await tx
    .selectDistinctOn([plantStage.plantId], { stage: plantStage.stage })
    .from(plantStage)
    .where(inArray(plantStage.plantId, ids))
    .orderBy(plantStage.plantId, desc(plantStage.time));
  const counts = new Map<SpeciesStage, number>();
  for (const r of latest) counts.set(r.stage as SpeciesStage, (counts.get(r.stage as SpeciesStage) ?? 0) + 1);
  let best: SpeciesStage | null = null;
  for (const [stage, n] of counts) {
    const top = best === null ? -1 : counts.get(best)!;
    if (n > top || (n === top && SPECIES_STAGES.indexOf(stage) > SPECIES_STAGES.indexOf(best!))) best = stage;
  }
  return best;
}

/** The litres a log of `kind` on `s` is for, when none are given. */
async function scopeLitres(tx: Executor, s: ScopeRef, kind: CareKind): Promise<number> {
  // Feeding a pot or watering a jar doesn't fill the container: only a reservoir's volume, else last time's litres.
  const own =
    s.type !== "system"
      ? null
      : kind === "fertilize"
        ? null
        : kind === "change_water"
          ? await reservoirLitres(tx, s.id)
          : await systemLitres(tx, s.id);
  return own ?? (await lastLitres(tx, s)) ?? 1;
}

/**
 * The amounts to prefill on a nutrient log: the nutrients and supplements of the scope's last nutrient-kind log
 * that had any (finished products left out), each at its dose for the stage × litres, else last time's amount.
 * The scope resolves like a log of `kind` would (default a reservoir change): a plant in a system gets its
 * system's prefill for a reservoir kind, its own for fertilize or change water.
 */
export async function suggestDose(
  tx: Executor,
  scope: { type: CareScope; id: string },
  litres?: number,
  kind: CareKind = "reservoir_change",
): Promise<DoseSuggestion> {
  const s = await resolveScope(tx, scope.type, scope.id, kind);
  const L = litres ?? (await scopeLitres(tx, s, kind));
  const stage = await scopeStage(tx, s);

  const fed = and(ofScope(s), nutrientKinds, inArray(product.productRole, FEEDS));
  const [last] = await tx
    .select({ id: maintenance.id })
    .from(productUse)
    .innerJoin(maintenance, eq(maintenance.id, productUse.maintenanceId))
    .innerJoin(product, eq(product.id, productUse.productId))
    .where(fed)
    .orderBy(desc(maintenance.time))
    .limit(1);
  if (!last) return { litres: L, stage, items: [] };

  const rows = await tx
    .select({ use: productUse, p: product })
    .from(productUse)
    .innerJoin(product, eq(product.id, productUse.productId))
    .where(and(eq(productUse.maintenanceId, last.id), inArray(product.productRole, FEEDS), isNull(product.archivedAt)));
  const byProduct = new Map<string, { p: typeof product.$inferSelect; amount: number }>();
  for (const r of rows) {
    const had = byProduct.get(r.p.id);
    byProduct.set(r.p.id, { p: r.p, amount: (had?.amount ?? 0) + r.use.amount });
  }
  const items: DoseSuggestion["items"] = [];
  const sorted = [...byProduct.values()].sort((a, b) =>
    shelfOrder({ role: a.p.productRole, name: a.p.name }, { role: b.p.productRole, name: b.p.name }),
  );
  for (const { p, amount: lastAmount } of sorted) {
    const dose = doseFor(
      { dose_per_l: p.dosePerL, dose_by_stage: p.doseByStage as Partial<Record<SpeciesStage, number>> },
      stage,
    );
    const amount = doseAmount(dose?.per_l ?? null, L, lastAmount);
    if (amount <= 0) continue;
    items.push({
      product_id: p.id,
      name: p.name,
      amount,
      per_l: dose?.per_l ?? null,
      from: dose?.from ?? "last",
    });
  }
  return { litres: L, stage, items };
}
