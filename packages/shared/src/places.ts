import { z } from "zod";
import { aliasesField } from "./aliases.js";
import { type GearBadge, type HeatedBy, UsesSchema } from "./gear.js";
import { type Container, ContainerSchema, type Layout, LayoutSchema } from "./layout.js";
import { SYSTEM_TYPES, type SystemStatus, type SystemType, WATER_RISK_LEVELS, type WaterRisk } from "./systems.js";

const name = z.string().trim().min(1).max(80);

export const LocationInputSchema = z.object({
  name,
  sort: z.number().int().optional(),
  notes: z.string().optional(),
  ...aliasesField,
});
export type LocationInput = z.infer<typeof LocationInputSchema>;
export const LocationPatchSchema = LocationInputSchema.partial();

export type Location = {
  id: string;
  name: string;
  sort: number;
  notes: string | null;
  aliases: string[];
  created_at: string;
};

const DimsCmSchema = z.object({ w: z.number().positive(), d: z.number().positive(), h: z.number().positive() });

export const RackInputSchema = z.object({
  location_id: z.uuid(),
  name,
  dims_cm: DimsCmSchema.optional(),
  ...aliasesField,
});
export type RackInput = z.infer<typeof RackInputSchema>;
export const RackPatchSchema = z.object({
  location_id: z.uuid().optional(),
  name: name.optional(),
  dims_cm: DimsCmSchema.nullable().optional(),
  ...aliasesField,
});
export const RackQuerySchema = z.object({ location_id: z.uuid().optional() });

export type Rack = {
  id: string;
  location_id: string;
  name: string;
  dims_cm: z.infer<typeof DimsCmSchema> | null;
  aliases: string[];
  created_at: string;
};

export const SystemInputSchema = z.object({
  location_id: z.uuid(),
  rack_id: z.uuid().nullable().optional(),
  /** An area of the same room, or none. */
  area_id: z.uuid().nullable().optional(),
  /** Any SystemType parses; the server rejects the ones not creatable in v1. */
  type: z.enum(SYSTEM_TYPES),
  name,
  container: ContainerSchema.optional(),
  layout: LayoutSchema,
  notes: z.string().optional(),
  uses: UsesSchema.optional(),
  ...aliasesField,
});
export type SystemInput = z.input<typeof SystemInputSchema>;

export const SystemPatchSchema = z.object({
  name: name.optional(),
  notes: z.string().nullable().optional(),
  rack_id: z.uuid().nullable().optional(),
  location_id: z.uuid().optional(),
  /** An area of the (new) room, or null. A new room without one clears it. */
  area_id: z.uuid().nullable().optional(),
  container: ContainerSchema.optional(),
  /** Any level parses; v1 only accepts `static` or null (enforced by the server). */
  water_risk_override: z.enum(WATER_RISK_LEVELS).nullable().optional(),
  /** A test system takes simulated nodes; only offered in developer mode. */
  is_test: z.boolean().optional(),
  ...aliasesField,
});
export type SystemPatch = z.input<typeof SystemPatchSchema>;

export const LayoutChangeSchema = z.object({ layout: LayoutSchema });

export const LeakTestInputSchema = z.object({
  passed_at: z.iso.datetime({ offset: true }).optional(),
  note: z.string().optional(),
  /** Required (true) for a `static` system that isn't on a rack: its own battery water alarm. */
  own_alarm: z.boolean().optional(),
});
export type LeakTestInput = z.infer<typeof LeakTestInputSchema>;

export const SystemQuerySchema = z.object({
  location_id: z.uuid().optional(),
  rack_id: z.uuid().optional(),
  include_retired: z.enum(["true", "false"]).optional(),
});

export const SITE_STATUSES = ["active", "removed"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];

export type SystemView = {
  id: string;
  location_id: string;
  rack_id: string | null;
  area_id: string | null;
  area_name: string | null;
  type: SystemType;
  name: string;
  status: SystemStatus;
  container: Container | null;
  layout: Layout;
  water_risk_override: WaterRisk | null;
  notes: string | null;
  aliases: string[];
  /** The heater that warms it, when one does. */
  heated: HeatedBy | null;
  /** The equipment reaching it now, for the gear icons. Optional: data cached from an older server lacks it. */
  gear?: GearBadge[];
  retired_at: string | null;
  created_at: string;
  /** Takes simulated nodes (developer mode). */
  is_test: boolean;
  /** Effective level: computed from type + container, raised by the override. */
  water_risk: WaterRisk;
  reservoir: { id: string; volume_l: number | null } | null;
  /** Every site, removed ones included (history). */
  sites: { id: string; site_key: string; status: SiteStatus }[];
  /** The latest leak test; stale when it predates the latest container change or return to commissioning. */
  leak_test: { passed_at: string; note: string | null; stale: boolean } | null;
};

/**
 * What kind of spot an area is. The one list: the app, the assistant tools and the database check all read it (a new
 * kind needs a generated migration for the `area_kind_check`).
 */
export const AREA_KINDS = ["shelf", "table", "windowsill", "floor", "other"] as const;
export type AreaKind = (typeof AREA_KINDS)[number];

const areaName = z.string().trim().min(1).max(60);

/** An optional named spot in a room (a shelf, a windowsill) where systems and vessels stand. */
export const AreaInputSchema = z.object({
  location_id: z.uuid(),
  name: areaName,
  kind: z.enum(AREA_KINDS).default("other"),
  ...aliasesField,
});
export type AreaInput = z.input<typeof AreaInputSchema>;
export const AreaPatchSchema = z
  .object({ name: areaName.optional(), kind: z.enum(AREA_KINDS).optional(), ...aliasesField })
  .refine((p) => p.name !== undefined || p.kind !== undefined || p.aliases !== undefined, {
    message: "Give a name, a kind or other names",
  });
export type AreaPatch = z.infer<typeof AreaPatchSchema>;
export const AreaQuerySchema = z.object({ location_id: z.uuid().optional() });

export const AREA_ITEM_TYPES = ["system", "vessel"] as const;
export type AreaItemType = (typeof AREA_ITEM_TYPES)[number];
/** Several systems and vessels to one area of their room (or to none), all or nothing. */
export const AreaMoveSchema = z.object({
  area_id: z.uuid().nullable(),
  items: z
    .array(z.object({ type: z.enum(AREA_ITEM_TYPES), id: z.uuid() }))
    .min(1)
    .max(100)
    .refine((items) => new Set(items.map((i) => `${i.type}:${i.id}`)).size === items.length, {
      message: "Each item only once",
    }),
});
export type AreaMove = z.infer<typeof AreaMoveSchema>;

export type AreaView = {
  id: string;
  location_id: string;
  name: string;
  kind: AreaKind;
  aliases: string[];
  sort: number;
  /** Systems that aren't retired. */
  systems: number;
  /** Active vessels. */
  vessels: number;
  /** Plants placed in its systems and vessels now. */
  plants: number;
  /** Readings kept on it; they go with it when it is deleted. */
  reading_count: number;
};

export const AREA_MESSAGES = {
  unknownArea: "No such area",
  areaElsewhere: "The area is in another room",
  nameTaken: (name: string) => `There's already an area called “${name}” in this room`,
  moveElsewhere: "Some of these are in another room",
  besideNotLight: "Only a light can mark what sits beside it",
  besideNotReached: "A light can only mark something it reaches as beside it",
  wholeRoomWithPicks: "Pick the whole room or areas and things, not both",
  areaPickElsewhere: "Equipment can only take an area in its own room",
} as const;
