import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { effectiveProfile, LIGHT_FALLBACK, SpeciesSchema } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const DIR = fileURLToPath(new URL("../../data/species", import.meta.url));
const docs = readdirSync(DIR)
  .filter((f) => f.endsWith(".yaml"))
  .map((f) => ({ f, doc: parse(readFileSync(`${DIR}/${f}`, "utf8")) }));
// A terrarium mix has no single plant to give a light range to.
const EXEMPT = new Set(["mixed-planting.yaml"]);

describe("built-in light ranges", () => {
  it("every stage of every built-in has a lux range (own or from its light level)", () => {
    for (const { f, doc } of docs) {
      if (EXEMPT.has(f)) continue;
      for (const stage of doc.stages) {
        const p = effectiveProfile(doc, stage);
        const range = p.lux ?? (p.light ? LIGHT_FALLBACK[p.light as keyof typeof LIGHT_FALLBACK] : undefined);
        expect(range, `${f} ${stage}`).toBeDefined();
      }
    }
  });

  it("lux is 0 to 200000 and dli 1 to 80, min before max", () => {
    for (const { f, doc } of docs) {
      for (const [stage, p] of Object.entries(doc.profiles as Record<string, { lux?: number[]; dli?: number[] }>)) {
        if (p.lux) {
          expect(p.lux[0], `${f} ${stage}`).toBeGreaterThanOrEqual(0);
          expect(p.lux[1], `${f} ${stage}`).toBeLessThanOrEqual(200000);
          expect(p.lux[0]).toBeLessThanOrEqual(p.lux[1]!);
        }
        if (p.dli) {
          expect(p.dli[0], `${f} ${stage}`).toBeGreaterThanOrEqual(1);
          expect(p.dli[1], `${f} ${stage}`).toBeLessThanOrEqual(80);
          expect(p.dli[0]).toBeLessThanOrEqual(p.dli[1]!);
        }
      }
    }
  });

  it("keeps the design's anchors", () => {
    const get = (id: string) => docs.find((d) => d.f === `${id}.yaml`)!.doc;
    expect(effectiveProfile(get("capsicum-annuum"), "seedling").lux).toEqual([15000, 25000]);
    expect(effectiveProfile(get("capsicum-annuum"), "vegetative").lux).toEqual([20000, 35000]);
    expect(effectiveProfile(get("solanum-lycopersicum"), "fruiting").lux).toEqual([20000, 35000]);
    expect(effectiveProfile(get("capsicum-annuum"), "rooting").lux).toEqual([2000, 10000]);
    expect(effectiveProfile(get("monstera-deliciosa"), "growing").lux).toEqual([5000, 15000]);
  });

  it("every file is a valid species", () => {
    for (const { f, doc } of docs) expect(SpeciesSchema.safeParse(doc).success, f).toBe(true);
  });
});
