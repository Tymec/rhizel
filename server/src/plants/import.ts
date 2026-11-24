import { randomUUID } from "node:crypto";
import {
  DateSchema,
  type InventoryParse,
  type InventoryRow,
  PLANT_ORIGINS,
  type PlacementTarget,
  type PlantInput,
  PlantInputSchema,
  type PlantOrigin,
  parseInventory,
  type Species,
  type SpeciesStage,
} from "@hydrocore/shared";
import { and, eq, ne } from "drizzle-orm";
import { inGroup } from "../activity/context.js";
import type { Db } from "../db/client.js";
import { plant, site, species, system, vessel } from "../db/schema.js";
import { HttpError } from "../errors.js";
import type { Executor } from "../places/service.js";
import { type CreateCtx, createPlant, PLANT_MESSAGES } from "./service.js";

export type ImportPreviewRow = {
  line: number;
  input: InventoryRow;
  plant: PlantInput | null;
  errors: string[];
  warnings: string[];
};
export type ImportPreview = {
  format: InventoryParse["format"];
  errors: InventoryParse["errors"];
  rows: ImportPreviewRow[];
};

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Every place a row's `where` can name, keyed by its normalised name. */
async function placeIndex(tx: Executor) {
  const places = new Map<string, PlacementTarget[]>();
  const add = (name: string, target: PlacementTarget) => {
    const k = norm(name);
    places.set(k, [...(places.get(k) ?? []), target]);
  };
  const multiSite = new Map<string, { name: string; sites: number; first: string }>();

  for (const v of await tx
    .select({ id: vessel.id, name: vessel.name })
    .from(vessel)
    .where(eq(vessel.status, "active"))) {
    add(v.name, { type: "vessel", id: v.id });
  }
  const sites = await tx
    .select({ id: site.id, key: site.siteKey, systemId: system.id, systemName: system.name })
    .from(site)
    .innerJoin(system, eq(system.id, site.systemId))
    .where(and(eq(site.status, "active"), ne(system.status, "retired")))
    .orderBy(site.siteKey);
  const bySystem = new Map<string, typeof sites>();
  for (const s of sites) bySystem.set(s.systemId, [...(bySystem.get(s.systemId) ?? []), s]);
  for (const list of bySystem.values()) {
    const name = list[0]!.systemName;
    for (const s of list) add(`${name} ${s.key}`, { type: "site", id: s.id });
    if (list.length === 1) add(name, { type: "site", id: list[0]!.id });
    else multiSite.set(norm(name), { name, sites: list.length, first: list[0]!.key });
  }
  return { places, multiSite };
}

/** Resolves every row against the database; nothing is written. */
export async function previewImport(tx: Executor, text: string, ctx: CreateCtx): Promise<ImportPreview> {
  const parsed = parseInventory(text);
  const speciesRows = await tx.select({ id: species.id, data: species.data }).from(species);
  const speciesByKey = new Map<string, Species>();
  for (const s of speciesRows) {
    const sp = s.data as Species;
    for (const k of [s.id, sp.names.common, sp.names.latin]) if (k) speciesByKey.set(norm(k), sp);
  }
  const { places, multiSite } = await placeIndex(tx);
  const alive = new Set(
    (await tx.select({ name: plant.name }).from(plant).where(eq(plant.status, "alive"))).map((p) => norm(p.name)),
  );
  const seen = new Set<string>();

  const rows = parsed.rows.map((input): ImportPreviewRow => {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!input.name) errors.push("Name is missing");
    const sp = input.species ? speciesByKey.get(norm(input.species)) : undefined;
    if (!input.species) errors.push("Species is missing");
    else if (!sp) errors.push(`Unknown species "${input.species}"`);

    const origin = (input.origin ? norm(input.origin) : "bought") as PlantOrigin;
    if (!PLANT_ORIGINS.includes(origin)) errors.push(`Origin must be one of ${PLANT_ORIGINS.join(", ")}`);

    const stage = input.stage ? (norm(input.stage) as SpeciesStage) : undefined;
    if (stage && sp && !sp.stages.includes(stage)) errors.push(PLANT_MESSAGES.notAStage(stage, sp.names.common));

    const since = input.since || ctx.today;
    if (!DateSchema.safeParse(since).success) errors.push("Since must be a date like 2026-05-01");

    let target: PlacementTarget | null = null;
    if (input.where) {
      const found = places.get(norm(input.where)) ?? [];
      const multi = multiSite.get(norm(input.where));
      if (found.length === 1) target = found[0]!;
      else if (found.length > 1) errors.push(`${found.length} places are called ${input.where}`);
      else if (multi)
        errors.push(`"${multi.name}" has ${multi.sites} sites: add one, e.g. "${multi.name} ${multi.first}"`);
      else errors.push(`No place called "${input.where}"`);
    }

    if (input.name) {
      const key = norm(input.name);
      if (alive.has(key)) warnings.push(`A plant called "${input.name}" already exists`);
      else if (seen.has(key)) warnings.push(`"${input.name}" appears more than once in this list`);
      seen.add(key);
    }

    let candidate: PlantInput | null = null;
    if (errors.length === 0) {
      const check = PlantInputSchema.safeParse({
        name: input.name,
        species_id: sp!.id,
        cultivar: input.cultivar || undefined,
        origin,
        acquired_at: since,
        stage,
        target,
        notes: input.notes || undefined,
      });
      if (check.success) candidate = check.data;
      else errors.push(...check.error.issues.map((i) => `${i.path.join(".") || "row"}: ${i.message}`));
    }
    return { line: input.line, input, plant: candidate, errors, warnings };
  });

  return { format: parsed.format, errors: parsed.errors, rows };
}

/** Creates every row in one transaction, or nothing when any row (or the file) has an error. */
/** One plant.create entry per row, all in one activity group ("Imported N plants"). */
export async function commitImport(db: Db, text: string, ctx: CreateCtx): Promise<{ created: number }> {
  return inGroup(randomUUID(), () =>
    db.transaction(async (tx) => {
      const preview = await previewImport(tx, text, ctx);
      const bad = preview.errors.length > 0 || preview.rows.some((r) => r.errors.length > 0);
      if (bad) throw new HttpError(400, "invalid_input", "Fix the rows with errors first", preview);
      if (preview.rows.length === 0) throw new HttpError(400, "invalid_input", "Nothing to import", preview);
      for (const row of preview.rows) await createPlant(tx, row.plant!, ctx);
      return { created: preview.rows.length };
    }),
  );
}
