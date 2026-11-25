import { z } from "zod";
import { DateSchema, PlacementTargetSchema, TimeSchema } from "./plants.js";

export const VESSEL_KINDS = ["cube_tray", "jar", "glass", "vase", "pot", "other"] as const;
export type VesselKind = (typeof VESSEL_KINDS)[number];
export const VESSEL_MEDIA = ["rockwool", "leca", "perlite", "water", "soil", "other"] as const;
export type VesselMedium = (typeof VESSEL_MEDIA)[number];
export const VESSEL_STATUSES = ["active", "archived"] as const;
export type VesselStatus = (typeof VESSEL_STATUSES)[number];
export const BATCH_STATUSES = ["active", "done"] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

const name = z.string().trim().min(1).max(80);

export const VesselInputSchema = z.object({
  location_id: z.uuid(),
  name,
  kind: z.enum(VESSEL_KINDS),
  medium: z.enum(VESSEL_MEDIA),
});
export type VesselInput = z.infer<typeof VesselInputSchema>;
export const VesselPatchSchema = VesselInputSchema.partial().extend({ status: z.enum(VESSEL_STATUSES).optional() });
export type VesselPatch = z.infer<typeof VesselPatchSchema>;
export const VesselQuerySchema = z.object({
  location_id: z.uuid().optional(),
  include_archived: z.enum(["true", "false"]).optional(),
});

export const PretreatmentSchema = z.object({
  stratified_days: z.number().int().min(0).optional(),
  soaked_h: z.number().min(0).optional(),
  notes: z.string().max(2000).optional(),
});
export type Pretreatment = z.infer<typeof PretreatmentSchema>;

/**
 * A batch sown from a packet (species and cultivar come from it, design: seed stash). Until every caller sows from
 * a packet, species_id (+ cultivar, seed_source) is still accepted instead.
 */
export const SeedBatchInputSchema = z
  .object({
    vessel_id: z.uuid(),
    packet_id: z.uuid().optional(),
    species_id: z.string().min(1).optional(),
    cultivar: z.string().trim().max(80).optional(),
    seed_source: z.string().trim().max(200).optional(),
    sown_at: DateSchema.optional(),
    sown_count: z.number().int().min(1).max(1000),
    pretreatment: PretreatmentSchema.optional(),
  })
  .refine((b) => (b.packet_id === undefined) !== (b.species_id === undefined), {
    message: "Choose the seed packet",
    path: ["packet_id"],
  });
export type SeedBatchInput = z.infer<typeof SeedBatchInputSchema>;
/** Status, or corrections to what was entered at sowing. */
export const SeedBatchPatchSchema = z.object({
  status: z.enum(BATCH_STATUSES).optional(),
  sown_at: DateSchema.optional(),
  sown_count: z.number().int().min(1).max(1000).optional(),
  seed_source: z.string().trim().max(200).nullable().optional(),
  cultivar: z.string().trim().max(80).nullable().optional(),
  /** The day the first seed came up, when known (else days to first sprout comes from the counts). */
  first_sprout_on: DateSchema.nullable().optional(),
  /** Link a batch sown before packets (takes no seeds), or null to unlink it. */
  packet_id: z.uuid().nullable().optional(),
});
export type SeedBatchPatch = z.infer<typeof SeedBatchPatchSchema>;
export const SeedBatchQuerySchema = z.object({
  vessel_id: z.uuid().optional(),
  status: z.enum(BATCH_STATUSES).optional(),
});

export const BatchCountSchema = z
  .object({ at: TimeSchema.optional(), sprouted: z.number().int().min(0), alive: z.number().int().min(0) })
  .refine((c) => c.alive <= c.sprouted, { message: "Alive can't be more than sprouted", path: ["alive"] });
export type BatchCount = z.infer<typeof BatchCountSchema>;

export const GraduateSchema = z.object({
  plants: z.array(z.object({ name, target: PlacementTargetSchema.nullable().optional() })).max(200),
  given_away: z.number().int().min(0).optional(),
  composted: z.number().int().min(0).optional(),
  done: z.boolean().optional(),
});
export type GraduateInput = z.infer<typeof GraduateSchema>;

export type VesselView = {
  id: string;
  location_id: string;
  name: string;
  kind: VesselKind;
  medium: VesselMedium;
  status: VesselStatus;
  plant_count: number;
  /** Of plant_count, the display-only ones (left out of "N plants" counts). */
  display_count: number;
  active_batches: number;
};

export type BatchView = {
  id: string;
  vessel_id: string;
  species_id: string;
  cultivar: string | null;
  seed_source: string | null;
  sown_at: string;
  sown_count: number;
  pretreatment: Pretreatment;
  status: BatchStatus;
  given_away: number;
  composted: number;
  counts: { time: string; sprouted: number; alive: number }[];
  graduated: number;
  remaining: number;
  germination_rate: number | null;
  first_sprout_on: string | null;
  /** From first_sprout_on, else the first count with sprouts; null when unknown (counted only when entered late). */
  days_to_first_sprout: number | null;
  packet_id: string | null;
  /** Seeds this batch took from its packet's exact count (0 when linked later or from a non-exact packet). */
  packet_taken: number;
  packet: { id: string; name: string } | null;
};
