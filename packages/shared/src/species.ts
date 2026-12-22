import { z } from "zod";
import { aliasesField } from "./aliases.js";

/** Shared stage vocabulary (design §5.5, 07 §1b). Each species declares an ordered subset. */
export const SPECIES_STAGES = [
  "germinating",
  "rooting",
  "seedling",
  "vegetative",
  "flowering",
  "fruiting",
  "growing",
  "dormant",
] as const;
export type SpeciesStage = (typeof SPECIES_STAGES)[number];

export const SPECIES_KINDS = ["hydro", "soil", "both"] as const;
export const LIGHT_LEVELS = ["low", "medium", "bright_indirect", "direct"] as const;

/** [min, max] with min ≤ max. */
export const RangeSchema = z
  .tuple([z.number(), z.number()])
  .refine(([min, max]) => min <= max, { message: "min must be less than or equal to max" });
export type Range = z.infer<typeof RangeSchema>;

export const ProfileSchema = z.object({
  ph: RangeSchema.optional(),
  ec: RangeSchema.optional(),
  water_c: RangeSchema.optional(),
  water_every_days: RangeSchema.optional(),
  fertilize_every_days: z.number().int().positive().optional(),
  light: z.enum(LIGHT_LEVELS).optional(),
  humidity_pct: RangeSchema.optional(),
  /** Light at the plant in lux, and daily light integral in mol/m2/day. Both optional; `light` is the fallback. */
  lux: RangeSchema.optional(),
  dli: RangeSchema.optional(),
  /** Days a plant takes to settle in after a repot, division or a new medium (no feeding meanwhile). */
  recovery_days: z.number().int().min(1).max(180).optional(),
  /** Soil moisture, percent, at or below which a soil pot counts as dry (a pot node's Water task). */
  dry_pct: z.number().int().min(0).max(100).optional(),
  notes: z.string().optional(),
});
export type Profile = z.infer<typeof ProfileSchema>;

/** Plant type icons; each species names one. */
export const PLANT_ICONS = [
  "pepper",
  "tomato",
  "berry",
  "herb",
  "leafy",
  "cactus",
  "foliage",
  "flower",
  "seedling",
] as const;
export type PlantIconName = (typeof PLANT_ICONS)[number];

/** Ids that are routes in the UI ("new" is the Add species page). */
export const RESERVED_SPECIES_IDS = ["new"] as const;

export const AFTER_SPROUTING = ["off_heat", "keep_warm"] as const;
export type AfterSprouting = (typeof AFTER_SPROUTING)[number];

export const SpeciesSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9-]+$/, "Use lowercase letters, digits and dashes")
      .refine((id) => !(RESERVED_SPECIES_IDS as readonly string[]).includes(id), { message: "This id is reserved" }),
    names: z.object({ common: z.string().trim().min(1), latin: z.string().trim().min(1).optional() }),
    kind: z.enum(SPECIES_KINDS),
    stages: z
      .array(z.enum(SPECIES_STAGES))
      .min(1)
      .refine((s) => new Set(s).size === s.length, { message: "Stages must be unique" }),
    profiles: z.record(z.string(), ProfileSchema),
    icon: z.enum(PLANT_ICONS).default("seedling"),
    /** Typical years seeds keep; null = cleared by the grower, absent = never set (design: seed stash). */
    seed_life_years: z.number().int().min(1).max(20).nullable().optional(),
    /** Grown for food: absent means yes. False hides the plant page's Harvest tile (a ficus, a monstera). */
    harvest: z.boolean().optional(),
    /** Once its seeds are up: off the heat mat or kept warm. Null or absent = no answer, which gets the reminder. */
    after_sprouting: z.enum(AFTER_SPROUTING).nullable().optional(),
  })
  .superRefine((species, ctx) => {
    const allowed = new Set<string>([...species.stages, "default"]);
    for (const key of Object.keys(species.profiles)) {
      if (!allowed.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["profiles", key],
          message: `"${key}" is not one of this species' stages`,
        });
      }
    }
  });
export type Species = z.infer<typeof SpeciesSchema>;
/** GET /api/species: a species with where it came from and whether the user edited it. */
export type SpeciesView = Species & { source: "builtin" | "user"; edited: boolean; aliases: string[] };

/** User species use a slug the UI derives from the common name. */
/** `aliases` sit beside the species data, never inside it (a sync rewrites the data). */
export const SpeciesInputSchema = SpeciesSchema.and(z.object(aliasesField));
export type SpeciesInput = z.infer<typeof SpeciesInputSchema>;
