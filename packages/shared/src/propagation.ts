import { z } from "zod";
import { aliasesField } from "./aliases.js";
import { type GearBadge, type HeatedBy, UsesSchema } from "./gear.js";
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
  /** An area of the same room, or none. On a patch, a new room without one clears it. */
  area_id: z.uuid().nullable().optional(),
  ...aliasesField,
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

/** Every new batch is sown from a packet; species and cultivar come from it (design: seed stash). */
export const SeedBatchInputSchema = z.object({
  vessel_id: z.uuid(),
  packet_id: z.uuid(),
  sown_at: DateSchema.optional(),
  sown_count: z.number().int().min(1).max(1000),
  pretreatment: PretreatmentSchema.optional(),
  uses: UsesSchema.optional(),
  ...aliasesField,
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
  ...aliasesField,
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

/** What graduating and putting a plant back say when they refuse (shared so the app shows the same words). */
export const BATCH_MESSAGES = {
  /** A sprout is a plant only once it moves to its own pot or system. */
  stillInBatch: (plant: string, vessel: string) =>
    `${plant} would stay in ${vessel}, the batch's own vessel. A sprout stays part of its batch (record it in the counts) until it moves to its own pot or system.`,
  notFromBatch: (plant: string) => `${plant} didn't come from a seed batch`,
  ended: (plant: string) => `${plant} has ended; only a living plant can go back to its batch`,
  hasHistory: (plant: string, what: string[]) =>
    `${plant} has ${what.join(", ")}. Only a plant with nothing but photos and notes can go back to its batch.`,
} as const;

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
  area_id: string | null;
  area_name: string | null;
  name: string;
  kind: VesselKind;
  medium: VesselMedium;
  status: VesselStatus;
  aliases: string[];
  /** The heater that warms it, when one does. */
  heated: HeatedBy | null;
  /** The equipment reaching it now, for the gear icons (absent in data cached from an older server). */
  gear?: GearBadge[];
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
  /** Linked to its packet after sowing (a batch from before packets); only such a link can be undone. */
  packet_linked_later: boolean;
  packet: { id: string; name: string } | null;
  aliases: string[];
  /** The heater that warms its vessel, when one does. */
  heated: HeatedBy | null;
  /** The equipment reaching it now, for the gear icons (absent in data cached from an older server). */
  gear?: GearBadge[];
};
