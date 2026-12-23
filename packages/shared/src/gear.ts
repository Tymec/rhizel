import { z } from "zod";
import { aliasesField } from "./aliases.js";
import type { CareKind, CareScope, MaintenanceEntry, RuleView } from "./care.js";
import type { Photo } from "./photos.js";
import { SPECIES_STAGES, type SpeciesStage } from "./species.js";

export const EQUIPMENT_KINDS = ["light", "pump", "air_pump", "fan", "heater", "camera", "tool", "other"] as const;
export type EquipmentKind = (typeof EQUIPMENT_KINDS)[number];
/** The app offers `fixed` and `none`; `metered` is reserved for smart plugs. */
export const EQUIPMENT_POWER = ["fixed", "none", "metered"] as const;
export type EquipmentPower = (typeof EQUIPMENT_POWER)[number];
export const EQUIPMENT_STATUSES = ["active", "retired"] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];
export const SERVE_TARGETS = ["system", "vessel", "plant"] as const;
export type ServeTarget = (typeof SERVE_TARGETS)[number];
/**
 * What a device's stored scope may name: the serve targets plus an area (it reaches what stands there now). Only
 * stored scopes take an area; periods, costs and filters stay on SERVE_TARGETS.
 */
export const SCOPE_TARGETS = [...SERVE_TARGETS, "area"] as const;
export type ScopeTarget = (typeof SCOPE_TARGETS)[number];

export const PRODUCT_ROLES = [
  "nutrient",
  "supplement",
  "ph_down",
  "ph_up",
  "sanitiser",
  "pest",
  "medium",
  "other",
] as const;
export type ProductRole = (typeof PRODUCT_ROLES)[number];
export const PRODUCT_UNITS = ["ml", "l", "g", "kg", "pcs"] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];
export const USE_TARGETS = ["system", "vessel", "plant", "batch", "equipment"] as const;
export type UseTarget = (typeof USE_TARGETS)[number];
export const USE_CONTEXTS = ["care", "treatment", "setup", "sowing", "other"] as const;
export type UseContext = (typeof USE_CONTEXTS)[number];

/** Roles offered first per log, in the owner's table order. */
export const ROLES_FOR: Record<"nutrient_care" | "ph" | "clean" | "treat" | "medium", readonly ProductRole[]> = {
  nutrient_care: ["nutrient", "supplement"],
  ph: ["ph_down", "ph_up"],
  clean: ["sanitiser"],
  treat: ["pest"],
  medium: ["medium"],
};
const DOSE_KINDS = ["reservoir_change", "top_up", "fertilize", "change_water"] as const satisfies readonly CareKind[];
export const NUTRIENT_CARE_KINDS: readonly CareKind[] = DOSE_KINDS;

/** Amounts are kept in the small unit: ml for ml|l, g for g|kg, pcs for pcs. */
export const smallUnit = (u: ProductUnit): "ml" | "g" | "pcs" =>
  u === "ml" || u === "l" ? "ml" : u === "pcs" ? "pcs" : "g";
export const toSmall = (size: number, u: ProductUnit): number => (u === "l" || u === "kg" ? size * 1000 : size);
/** 0..100, clamped, unrounded. `size` is in the product's unit, `usedSmall` in the small unit. */
export const percentLeft = (size: number, u: ProductUnit, usedSmall: number): number => {
  const total = toSmall(size, u);
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, ((total - usedSmall) / total) * 100));
};
/** To the nearest 10, halves up. */
export const roundLeft = (pct: number): number => Math.round(pct / 10) * 10;

export function doseFor(
  p: { dose_per_l: number | null; dose_by_stage: Partial<Record<SpeciesStage, number>> },
  stage: SpeciesStage | null,
): { per_l: number; from: "stage" | "per_l" } | null {
  const byStage = stage ? p.dose_by_stage[stage] : undefined;
  if (byStage !== undefined) return { per_l: byStage, from: "stage" };
  if (p.dose_per_l !== null) return { per_l: p.dose_per_l, from: "per_l" };
  return null;
}

/** A dose item's amount for `litres`, to one decimal: a per-litre dose scales, else last time's amount stays. */
export const doseAmount = (perL: number | null, litres: number, lastAmount: number): number =>
  Math.round((perL !== null ? perL * litres : lastAmount) * 10) / 10;

/** A dose suggestion at other litres, worked out here (so it needs no refetch, and works offline). */
export function doseAtLitres(d: DoseSuggestion, litres: number): DoseSuggestion {
  return {
    ...d,
    litres,
    items: d.items
      .map((i) => (i.from === "last" ? i : { ...i, amount: doseAmount(i.per_l, litres, i.amount) }))
      .filter((i) => i.amount > 0),
  };
}

// notify.ts's HHMM, spelled out: notify imports care, which imports this file.
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Use HH:MM" });
const name = z.string().trim().min(1).max(80);
const notes = z.string().max(2000);
const date = z.iso.date({ message: "Use YYYY-MM-DD" });

export const UseLineSchema = z.object({ product_id: z.uuid(), amount: z.number().positive().max(100000) });
export const UsesSchema = z.array(UseLineSchema).max(20);
export type UseLine = z.infer<typeof UseLineSchema>;

const doseByStage = z.partialRecord(z.enum(SPECIES_STAGES), z.number().min(0).max(1000));

const ProductBase = z.object({
  name,
  product_role: z.enum(PRODUCT_ROLES),
  unit: z.enum(PRODUCT_UNITS),
  size: z.number().positive().max(100000),
  dose_per_l: z.number().min(0).max(1000).nullable().optional(),
  dose_by_stage: doseByStage.optional(),
  notes: notes.optional(),
  ...aliasesField,
});
const priceMinor = z.number().int().min(0).max(100_000_000);
/**
 * The first container's price, optional: `purchase_line_id` (a general line, not linked or split yet: it becomes
 * this product's) or `price_minor` (adds a one-line purchase for it), not both.
 */
export const ProductInputSchema = ProductBase.extend({
  purchase_line_id: z.uuid().optional(),
  price_minor: priceMinor.optional(),
}).refine((p) => p.purchase_line_id === undefined || p.price_minor === undefined, {
  message: "Give a purchase line or a price, not both",
  path: ["price_minor"],
});
export type ProductInput = z.infer<typeof ProductInputSchema>;
/** `size` edits the open container. `dose_by_stage` replaces the whole map. */
export const ProductPatchSchema = ProductBase.partial();
export type ProductPatch = z.infer<typeof ProductPatchSchema>;

export const ProductQuerySchema = z.object({ include_archived: z.enum(["true", "false"]).optional() });

export const PRODUCT_MESSAGES = {
  unitLocked: "This product has been used; its unit can't change between ml, g and pcs",
  hasUses: "This product has been used; archive it instead",
  hasPurchases: "This product is on a purchase; archive it instead",
  noProduct: "No such product",
  noUsesOnReading: "A reading doesn't use products; log them on a care entry instead",
  sizeNeeded: "Give the new one's size",
  finished: (name: string) => `${name} is marked finished; put it back on the shelf to use it`,
} as const;

/** Opening a new container: size defaults to the last one, the day to today. */
export const ContainerInputSchema = z.object({
  size: z.number().positive().max(100000).optional(),
  opened_on: date.optional(),
  purchase_line_id: z.uuid().nullable().optional(),
  price_minor: priceMinor.optional(),
});
export type ProductContainerInput = z.infer<typeof ContainerInputSchema>;

/** A container's price: a line for this product with one still to open, a typed price (a new purchase), or null (none). */
export const ContainerPriceSchema = z
  .object({ purchase_line_id: z.uuid().nullable().optional(), price_minor: priceMinor.optional() })
  .refine((p) => (p.purchase_line_id === undefined) !== (p.price_minor === undefined), {
    message: "Give a purchase line or a price",
    path: ["price_minor"],
  });
export type ContainerPriceInput = z.infer<typeof ContainerPriceSchema>;

const BOTTLE_ROLES: readonly ProductRole[] = ["nutrient", "supplement", "ph_down", "ph_up", "sanitiser", "pest"];
/** What one container of a product is called: by its role first (medium comes in bags), else by its unit. */
export function containerWord(role: ProductRole, unit: ProductUnit): "bottle" | "bag" | "pack" {
  if (role === "medium") return "bag";
  if (BOTTLE_ROLES.includes(role)) return "bottle";
  return unit === "pcs" ? "pack" : unit === "g" || unit === "kg" ? "bag" : "bottle";
}

export const EquipmentBase = z.object({
  location_id: z.uuid(),
  rack_id: z.uuid().nullable().optional(),
  kind: z.enum(EQUIPMENT_KINDS),
  name,
  power: z.enum(EQUIPMENT_POWER),
  watts: z.number().positive().max(100000).nullable().optional(),
  hours_per_day: z.number().positive().max(24).nullable().optional(),
  /** Lights: dim %; fans: speed step. Needs `level_max`; the server sets `level_max` 100 for lights. */
  level: z.number().int().min(1).max(100).nullable().optional(),
  level_max: z.number().int().min(2).max(100).nullable().optional(),
  /** Lights only: on and off times (HH:MM, app time zone), both or neither, not equal. */
  on_at: HHMM.nullable().optional(),
  off_at: HHMM.nullable().optional(),
  /** Heaters only: thermostat set point. */
  setpoint_c: z.number().min(5).max(45).nullable().optional(),
  /** Watts read from a plug meter at the current level; beats the estimate. */
  measured_watts: z.number().positive().max(100000).nullable().optional(),
  in_use_since: date.optional(),
  notes: notes.optional(),
  /** Reaches everything in its room (a room cost). Not together with picks. */
  whole_room: z.boolean().optional(),
  /** Picked areas (they follow moves), systems, vessels and plants. */
  serves: z
    .array(z.object({ type: z.enum(SCOPE_TARGETS), id: z.uuid() }))
    .max(50)
    .optional(),
  /** Lights only: what it reaches that sits beside it rather than under it. Replaces the whole set. */
  beside: z
    .array(z.object({ type: z.enum(SERVE_TARGETS), id: z.uuid() }))
    .max(100)
    .optional(),
  ...aliasesField,
});
/** `power` is chosen on create by the server (none for a tool, else fixed); a patch that leaves it out keeps it. */
export const EquipmentInputSchema = EquipmentBase.extend({ power: z.enum(EQUIPMENT_POWER).optional() });
export type EquipmentInput = z.input<typeof EquipmentInputSchema>;
/** A new `location_id` moves it: the rack clears unless one in the new room is given, serves outside it drop. */
export const EquipmentPatchSchema = EquipmentBase.partial();
export type EquipmentPatch = z.input<typeof EquipmentPatchSchema>;

export const EquipmentQuerySchema = z
  .object({
    location_id: z.uuid().optional(),
    target_type: z.enum(SERVE_TARGETS).optional(),
    target_id: z.uuid().optional(),
    include_retired: z.enum(["true", "false"]).optional(),
  })
  .refine((q) => (q.target_type === undefined) === (q.target_id === undefined), {
    message: "Give target_type and target_id together",
  });
export type EquipmentQuery = z.infer<typeof EquipmentQuerySchema>;

export const EQUIPMENT_MESSAGES = {
  noEquipment: "No such equipment",
  unknownRoom: "Unknown room",
  rackElsewhere: "That rack is in another room",
  noRack: "No such rack",
  serveElsewhere: "Equipment can only serve things in its own room",
  serveGone: "That system, vessel or plant doesn't exist",
  serveRetired: "A retired system can't be served",
  serveArchived: "An archived vessel can't be served",
  serveDead: "Only a living plant can be served",
  servePlantUnplaced: "That plant isn't placed anywhere, so it has no room",
  levelNeedsWatts: (watts: number, level: number) =>
    `Is ${watts} W what it uses now, at ${level} %? Send watts as its full power too.`,
  toolPower: "A tool draws no power: leave watts and hours out",
  meteredNeedsPlug: "Counting by its plug needs a watts reading from a device on this equipment first",
  toolReach: "A tool doesn't reach plants, systems or rooms",
  levelWrongKind: "Only lights and fans have a level",
  scheduleWrongKind: "Only lights have on and off times",
  scheduleHalf: "Give both on and off times, or neither",
  scheduleEqual: "On and off times can't be the same",
  setpointWrongKind: "Only heaters have a set point",
  levelOutOfRange: "The level can't be above its maximum",
  levelMaxNeeded: "Give the level's maximum too",
  levelNeeded: "Give the level too",
  fanMax: "A fan has 2 to 10 speeds, or a percentage (maximum 100)",
  lightMax: "A light's level is a percentage; its maximum is 100",
} as const;

/** Replace the products used on one log. `litres` goes on a care log's data (one-tap kinds have no sheet for it). */
export const UseSetSchema = z
  .object({
    maintenance_id: z.uuid().optional(),
    treatment_id: z.uuid().optional(),
    uses: UsesSchema,
    litres: z.number().positive().max(10000).optional(),
  })
  .refine((v) => (v.maintenance_id === undefined) !== (v.treatment_id === undefined), {
    message: "Give exactly one of maintenance_id or treatment_id",
  });
export type UseSetInput = z.infer<typeof UseSetSchema>;

/** A standalone use (not tied to a care or treatment log). */
export const UseLogSchema = z.object({
  product_id: z.uuid(),
  amount: z.number().positive().max(100000),
  target_type: z.enum(USE_TARGETS),
  target_id: z.uuid(),
  at: z.iso.datetime({ offset: true }).optional(),
  note: z.string().trim().max(500).optional(),
});
export type UseLogInput = z.infer<typeof UseLogSchema>;

export const UseQuerySchema = z.object({
  target_type: z.enum(USE_TARGETS),
  target_id: z.uuid(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type UseQuery = z.infer<typeof UseQuerySchema>;

/**
 * The dose prefill for a care scope; `litres` overrides the scope's own. `kind` (default reservoir_change) picks the
 * scope like the log would: fertilize or change water on a plant stays on the plant.
 */
export const DoseQuerySchema = z.object({
  // CARE_SCOPES, spelled out: care.ts imports this file, so a value import back would be circular.
  scope_type: z.enum(["system", "vessel", "plant"] as const satisfies readonly CareScope[]),
  scope_id: z.uuid(),
  litres: z.coerce.number().positive().max(10000).optional(),
  kind: z.enum(DOSE_KINDS).optional(),
});

/** Where a container's price came from: its purchase line (one container's share of it). */
export type ContainerPrice = {
  line_id: string;
  purchase_id: string;
  bought_on: string;
  shop: string | null;
  unit_minor: number;
};
export type ContainerView = { id: string; size: number; opened_on: string; price: ContainerPrice | null };
export type ProductView = {
  id: string;
  name: string;
  product_role: ProductRole;
  unit: ProductUnit;
  dose_per_l: number | null;
  dose_by_stage: Partial<Record<SpeciesStage, number>>;
  notes: string | null;
  aliases: string[];
  archived_at: string | null;
  created_at: string;
  /** null only for damaged data (a product with no container): no amount left is shown. */
  container: ContainerView | null;
  /** In the small unit, since the open container was opened. */
  used_small: number;
  /** Rounded to the nearest 10; null with no container. */
  left_pct: number | null;
  /** Pieces left, for `pcs` products only. */
  left_pcs: number | null;
};
export type UseView = {
  id: string;
  product_id: string;
  product_name: string;
  amount: number;
  /** The small unit. */
  unit: "ml" | "g" | "pcs";
  time: string;
  target: { type: UseTarget; id: string; name: string };
  context: UseContext;
  log: { type: "maintenance" | "treatment"; id: string; kind?: CareKind } | null;
};
/** A use as a line on a timeline's maintenance or treatment item. */
export type TimelineUse = { product_id: string; product_name: string; amount: number; unit: "ml" | "g" | "pcs" };
export type ProductDetail = ProductView & { containers: ContainerView[]; recent_uses: UseView[] };
export type EquipmentView = {
  id: string;
  location_id: string;
  rack_id: string | null;
  rack_name: string | null;
  kind: EquipmentKind;
  name: string;
  power: EquipmentPower;
  watts: number | null;
  hours_per_day: number | null;
  in_use_since: string | null;
  notes: string | null;
  status: EquipmentStatus;
  retired_at: string | null;
  whole_room: boolean;
  /** The stored scope: picked areas, systems, vessels and plants. */
  serves: { type: ScopeTarget; id: string; name: string }[];
  /** Lights: what it reaches that sits beside it (tags for things it no longer reaches are left out). */
  beside: { type: ServeTarget; id: string }[];
  reaches: EquipmentReach;
  level: number | null;
  level_max: number | null;
  on_at: string | null;
  off_at: string | null;
  setpoint_c: number | null;
  measured_watts: number | null;
  /** The level when measured watts were typed (null if none then). */
  measured_level: number | null;
  /** The watts the estimate uses now: measured (scaled by level) or watts (times level), null without either. */
  used_watts: number | null;
  /** Readings kept on it (a heater's probe checks); they go with it when it is deleted. */
  reading_count: number;
  /** Heaters: the newest probe value, a hand reading or a device's (MQ; `stale`: its device has gone quiet). */
  latest_probe: { value: number; time: string; source: import("./external.js").EnvSource; stale?: boolean } | null;
  /** Its plug (MQ): watts and on/off from device readings placed on it; null without one. */
  plug: import("./external.js").PlugView | null;
  aliases: string[];
  /** Its upkeep: rules, the next due day and the last log; null when it has no rules and no log. */
  upkeep: EquipmentUpkeep | null;
  /** The newest photo's thumbnail. */
  photo_thumb: string | null;
  /** Cameras with a picture address: how it is doing. Null for other kinds and for a camera without one yet. */
  camera: import("./cameras.js").CameraInfo | null;
};
/** The kinds shown as gear icons, in the order they are drawn. Cameras, tools and "other" show none. */
export const BADGE_KINDS = ["light", "heater", "air_pump", "pump", "fan"] as const;
export type BadgeKind = (typeof BADGE_KINDS)[number];
/**
 * One active device that reaches something now, for its gear icons. `whole_room`: it is set for the whole room
 * (shown on the thing's own page, not on cards and rows). `off`: its plug says it is off. `setpoint_c`: heaters.
 * A list is in drawing order by kind; within a kind the nearest pick comes first (plant, pot or system, area, room).
 */
export type GearBadge = {
  equipment_id: string;
  kind: BadgeKind;
  name: string;
  whole_room: boolean;
  off: boolean;
  setpoint_c: number | null;
};
/** The heater that warms something now (never a whole-room one): set point and newest probe (hand or device). */
export type HeatedBy = {
  equipment_id: string;
  name: string;
  setpoint_c: number | null;
  probe_c: number | null;
  probe_time: string | null;
};
export type EquipmentUpkeep = {
  rules: RuleView[];
  /** The earliest open task's due day; null when retired or nothing is scheduled. */
  next_due: string | null;
  last: { kind: CareKind; at: string } | null;
};
/** What deleting a piece of equipment takes with it. */
export type EquipmentDeleteCounts = {
  rules: number;
  open_tasks: number;
  logs: number;
  readings: number;
  photos: number;
  /** A camera's timelapse pictures. */
  stills: number;
};
/** The equipment page: the view, this month's electricity and its readings. */
export type EquipmentDetail = EquipmentView & {
  /** This month's electricity, in minor units of the app's currency; null when it has no cost. */
  month_cost_minor: number | null;
  month_kwh: number | null;
  /** This month's days counted by its plug (MQ) and how many of them fell back to the estimate; null with none. */
  month_metered: { days: number; estimated_days: number } | null;
  readings: import("./env.js").EnvReadingView[];
  recent_log: (MaintenanceEntry & { photos: Photo[] })[];
  photos: Photo[];
  delete_counts?: EquipmentDeleteCounts;
};
/** A thing a device reaches now. */
export type ReachItem = { type: ServeTarget; id: string; name: string; beside: boolean };
/**
 * What a device reaches now: picked things at the top level, each picked area with what stands there. A whole-room
 * device has empty lists and its room's counts.
 */
export type EquipmentReach = {
  whole_room: boolean;
  counts: { systems: number; vessels: number; plants: number };
  areas: { id: string; name: string; items: ReachItem[] }[];
  items: ReachItem[];
};
/** What reaches a plant, system, vessel or batch (a batch answers for its vessel). */
export const AFFECTS_TYPES = ["plant", "system", "vessel", "batch"] as const;
export const AffectsQuerySchema = z.object({ type: z.enum(AFFECTS_TYPES), id: z.uuid() });
export type AffectsQuery = z.infer<typeof AffectsQuerySchema>;
export type AffectsEntry = {
  equipment: { id: string; name: string; kind: EquipmentKind; watts: number | null; hours_per_day: number | null };
  /** The most specific way it reaches: a pick on the plant, its system or vessel, its area, or the whole room. */
  via: "plant" | "system" | "vessel" | "area" | "room";
  via_name: string;
  /** Lights only. */
  position?: "under" | "beside";
};
export type DoseSuggestion = {
  litres: number;
  stage: SpeciesStage | null;
  items: { product_id: string; name: string; amount: number; per_l: number | null; from: "stage" | "per_l" | "last" }[];
};
