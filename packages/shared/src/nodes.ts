import {
  isRiskyEntity,
  type KnownClass,
  LIGHT_STATES,
  type LightState,
  LightStateSchema,
  NODE_ID_RE,
  type SafetyPayload,
  type StatusLightColors,
} from "@rhizel/protocol";
import { z } from "zod";
import { aliasesField } from "./aliases.js";
import { HHMM } from "./notify.js";
import {
  PASSIVE_POT_TYPES,
  POT_BUTTONS,
  PortsSchema,
  type PotType,
  TemplateRefSchema,
  TriggerSchema,
} from "./potBasics.js";
import type { PotNodeView } from "./potNode.js";

export { isRiskyEntity, LIGHT_STATES, type LightState, LightStateSchema, type StatusLightColors };

/** Battery nodes' wake interval (FW-PWR-01): 1 minute – 24 hours, 3 hours by default. */
export const WAKE_MIN_S = 60;
export const WAKE_MAX_S = 86_400;
export const WAKE_DEFAULT_S = 10_800;
export const WAKE_PRESETS_S = [900, 3600, 10_800, 21_600, 86_400] as const;

/** Chemistry cycle interval (02 §4): 30 s – 1 h, 60 s by default. */
export const CHEM_MIN_S = 30;
export const CHEM_MAX_S = 3_600;
export const CHEM_DEFAULT_S = 60;
export const CHEM_PRESETS_S = [30, 60, 120, 300] as const;

/** TDS conversion factor (EC mS/cm -> ppm): 0.4 – 1.0, 0.5 by default. */
export const TDS_FACTOR_MIN = 0.4;
export const TDS_FACTOR_MAX = 1.0;
export const TDS_FACTOR_DEFAULT = 0.5;
export const TDS_FACTOR_PRESETS = [0.5, 0.7] as const;

export const BINDING_TARGET_TYPES = ["reservoir", "system", "rack"] as const;
export type BindingTargetType = (typeof BINDING_TARGET_TYPES)[number];

export const QUIET_MODES = ["inherit", "off", "custom"] as const;
export type QuietMode = (typeof QUIET_MODES)[number];

export const NodeLightConfigSchema = z.object({
  enabled: z.boolean().optional(),
  quiet_mode: z.enum(QUIET_MODES).optional(),
  quiet_from: HHMM.optional(),
  quiet_to: HHMM.optional(),
});
export type NodeLightConfig = z.infer<typeof NodeLightConfigSchema>;

/** The settings a pot node carries: what a template holds apart from its name, icon and pot type. */
export const PotSettingsSchema = z.object({
  ports: PortsSchema,
  trigger: TriggerSchema,
  button: z.enum(POT_BUTTONS),
  report_s: z.number().int().min(WAKE_MIN_S).max(WAKE_MAX_S),
  /** null = follow the global status-light settings. */
  light: NodeLightConfigSchema.nullable(),
});
export type PotSettings = z.infer<typeof PotSettingsSchema>;

/** A pot node's own settings, changed one at a time (the wake interval and light go through `NodeUpdate`). */
export const NodePotPatchSchema = z.object({
  trigger: TriggerSchema.optional(),
  button: z.enum(POT_BUTTONS).optional(),
  ports: PortsSchema.optional(),
});
export type NodePotPatch = z.infer<typeof NodePotPatchSchema>;

export const NODE_STATUSES = ["waiting", "attached", "removed"] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];
/** What the node last said about itself. */
export const NODE_CONN = ["online", "offline", "asleep", "unknown"] as const;
/** What the app shows: battery nodes are judged by their wake schedule (design §4). */
export type Liveness = "online" | "asleep" | "late" | "offline" | "unknown";
export const SIM_KINDS = ["unit", "pot", "rack", "bus_member"] as const;
export type SimKind = (typeof SIM_KINDS)[number];

export const NodeIdSchema = z.string().regex(NODE_ID_RE, { message: "Looks like rz-unit-a1b2c3" });
export const NodeCreateSchema = z.object({ id: NodeIdSchema });

/** Apply a template (built-in or the grower's own) to nodes. */
export const ApplyTemplateSchema = z.object({
  template: TemplateRefSchema,
  node_ids: z.array(NodeIdSchema).min(1).max(50),
});
export type ApplyTemplate = z.infer<typeof ApplyTemplateSchema>;

export const NodeUpdateSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  report_s: z.number().int().min(WAKE_MIN_S).max(WAKE_MAX_S).optional(),
  rack_id: z.uuid().nullable().optional(),
  chem_s: z.number().int().min(CHEM_MIN_S).max(CHEM_MAX_S).nullable().optional(),
  tds_factor: z.number().min(TDS_FACTOR_MIN).max(TDS_FACTOR_MAX).nullable().optional(),
  light_config: NodeLightConfigSchema.nullable().optional(),
  pot_trigger: TriggerSchema.optional(),
  pot_button: z.enum(POT_BUTTONS).optional(),
  pot_ports: PortsSchema.optional(),
  ...aliasesField,
});
export type NodeUpdate = z.infer<typeof NodeUpdateSchema>;
export const NodeAttachSchema = z.object({ system_id: z.uuid(), name: z.string().trim().min(1).max(60).optional() });
export type NodeAttach = z.infer<typeof NodeAttachSchema>;

export const BindingInputSchema = z.object({
  entity_id: z.string().min(1).max(32),
  target_type: z.enum(BINDING_TARGET_TYPES),
  target_id: z.uuid(),
  role: z.string().min(1).max(32),
});
export type BindingInput = z.infer<typeof BindingInputSchema>;

export const NodeAdoptSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  rack_id: z.uuid().nullable().optional(),
  bindings: z.array(BindingInputSchema),
  /** A pot node's template: its settings are copied to the node, which keeps the reference. */
  template: TemplateRefSchema.nullable().optional(),
  /** This node's own settings ("Custom"), instead of the template's. */
  pot: PotSettingsSchema.optional(),
});
export type NodeAdopt = z.infer<typeof NodeAdoptSchema>;

export const NodeBindingsSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  rack_id: z.uuid().nullable().optional(),
  bindings: z.array(BindingInputSchema),
});
export type NodeBindings = z.infer<typeof NodeBindingsSchema>;

export const VerifyBindingsSchema = z.object({
  entities: z.array(z.string().min(1).max(32)).min(1),
});
export type VerifyBindings = z.infer<typeof VerifyBindingsSchema>;

export const IdentifyNodeSchema = z.object({
  seconds: z.number().int().min(1).max(60).optional(),
});
export const TestLightNodeSchema = z.object({
  state: LightStateSchema,
  seconds: z.number().int().min(1).max(30).optional(),
});

export const CalibrateRequestSchema = z.discriminatedUnion("step", [
  z.object({ entity_id: z.string().min(1).max(32), step: z.literal("start") }),
  z.object({
    entity_id: z.string().min(1).max(32),
    step: z.literal("capture"),
    buffer: z.number().min(1).max(14).optional(),
    standard_ms: z.number().min(0.05).max(50).optional(),
    point: z.enum(["dry", "wet"]).optional(),
  }),
  z.object({ entity_id: z.string().min(1).max(32), step: z.literal("commit") }),
  z.object({ entity_id: z.string().min(1).max(32), step: z.literal("cancel") }),
]);
export type CalibrateRequest = z.infer<typeof CalibrateRequestSchema>;

export type CalibrationPointView = {
  ref: number | "dry" | "wet";
  raw: number;
  temp_c?: number;
};

export type CalibrationView = {
  id: string;
  node_id: string;
  entity_id: string;
  time: string;
  points: CalibrationPointView[];
  slope_pct: number | null;
  offset_mv: number | null;
  k_factor: number | null;
};

export type EntityBindingView = {
  target_type: BindingTargetType;
  target_id: string;
  target_name: string | null;
  role: string;
  verified_at: string | null;
};

export type EntityCalibrationSummary = {
  time: string;
  slope_pct: number | null;
  offset_mv: number | null;
  k_factor: number | null;
};

export type PenMismatchHint = {
  node_id: string;
  node_name: string | null;
  entity_id: string;
  metric: "ph" | "ec";
  hand_value: number;
  node_value: number;
};

/** Minimum healthy pH probe slope % (FW-CHEM-03 / M5b §3.5). */
export const PROBE_SLOPE_MIN = 85;

const WATER_CLASSES: ReadonlySet<string> = new Set<KnownClass>(["ph", "ec", "tds", "water_level"]);

/** Whether a sensor entity measures reservoir water (belongs to a reservoir when the system has one). */
export function isWaterEntity(e: { id: string; class: string | null }): boolean {
  return (
    (e.class !== null && WATER_CLASSES.has(e.class)) ||
    (e.class === "temperature" && (e.id === "water_temp" || e.id.startsWith("water")))
  );
}

export type CalibrationKind = "ph" | "ec" | "moisture";

/** Returns the calibration kind for a calibratable sensor entity, or null otherwise. */
export function calibrationKind(e: { id: string; kind?: string; class?: string | null }): CalibrationKind | null {
  if (e.kind === "binary_sensor") return null;
  if (e.id === "ph" || e.class === "ph") return "ph";
  if (e.id === "ec" || e.class === "ec") return "ec";
  if (e.id === "soil_moisture" || e.id === "moisture" || e.class === "moisture") return "moisture";
  return null;
}

/** Classes the node needs a reservoir for: a unit node on a soil pot measures nothing. */
const CHEMISTRY_CLASSES: ReadonlySet<string> = new Set<KnownClass>(["ph", "ec", "tds"]);
export type AttachRefusal = "test_only" | "no_water";
/**
 * Why a system can't take a node, or null; the app and the server use the same rules (design §6). `classes` are the
 * node's live entities' classes (gone ones left out). `simOnAnySystem`: the server's development-only
 * RHIZEL_DEV_SIM_NODES flag, which lets a simulated node onto a normal system too.
 */
export function attachRefusal(
  node: { simulated: boolean; classes: readonly (string | null)[] },
  system: { isTest: boolean; hasReservoir: boolean },
  opts: { simOnAnySystem?: boolean } = {},
): AttachRefusal | null {
  if (node.simulated && !system.isTest && !opts.simOnAnySystem) return "test_only";
  if (!system.hasReservoir && node.classes.some((c) => c !== null && CHEMISTRY_CLASSES.has(c))) return "no_water";
  return null;
}
export const SimCreateSchema = z.object({
  kind: z.enum(SIM_KINDS),
  /** Pot nodes only; soil when left out. */
  pot_type: z.enum(PASSIVE_POT_TYPES).optional(),
});

export type NodeListItem = {
  id: string;
  name: string | null;
  aliases: string[];
  role: string;
  simulated: boolean;
  status: NodeStatus;
  liveness: Liveness;
  last_seen_at: string | null;
  next_wake_at: string | null;
  battery_pct: number | null;
  system: { id: string; name: string } | null;
  /** The broker has no login for it (a restore onto a new broker): it needs a new password. */
  login_missing: boolean;
  rack_id?: string | null;
  has_unbound?: boolean;
  light_state?: LightState;
  /** A pot node: the kind of pot it sits on (while it is attached to one). */
  pot_type?: PotType;
};

export type EntityView = {
  id: string;
  kind: string;
  class: string | null;
  unit: string | null;
  bound: boolean;
  binding?: EntityBindingView | null;
  calibration?: EntityCalibrationSummary | null;
  value: number | boolean | null;
  quality: string | null;
  time: string | null;
  /** Last 24 h; null for on/off sensors or without samples. */
  day: { min: number; avg: number; max: number } | null;
  gone: boolean;
};

export type NodeView = NodeListItem & {
  power: "usb" | "battery";
  report_s: number | null;
  chem_s?: number | null;
  tds_factor?: number | null;
  rack_name?: string | null;
  light_config?: NodeLightConfig | null;
  effective_quiet_hours?: { from: string; to: string } | null;
  fw: string | null;
  hw: string | null;
  battery_volts: number | null;
  entities: EntityView[];
  calibrations?: CalibrationView[];
  config: { rev: number; reported_rev: number | null; pending: boolean; rejected: string[] | null } | null;
  events: { time: string; type: string; entity_id?: string | null; data: Record<string, unknown> }[];
  bad: { count: number; last: { at: string; topic: string; error: string } | null };
  /** Has a leak sensor or a water mover: needs the full setup (M5). */
  risky: boolean;
  /** Latest validated safety state payload from `rhizel/<id>/safety` (M5c). */
  safety?: SafetyPayload | null;
  safety_at?: string | null;
  /** Pot-node settings and watch state; null on a node that is not a pot node. */
  pot: PotNodeView | null;
};

/** POST /api/nodes, POST /api/nodes/:id/password: the only time the password is ever sent. */
export type NodeCreatedView = { node: NodeListItem; password: string; setup_code: string | null };
/** Where nodes reach the broker; `configured` false = no MQTT_URL. `tz`: the Settings timezone as POSIX (sent in pairing). */
export type BrokerInfo = { configured: boolean; host: string | null; port: number; tz: string };

/** One code for the node's setup page (contract change 7): the user is the node's own id. */
export function makeSetupCode(host: string, port: number, password: string): string {
  return `rz1:${host}:${port}:${password}`;
}

export function parseSetupCode(code: string): { host: string; port: number; password: string } | null {
  const m = /^rz1:([^:\s]+):(\d{1,5}):([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(code.trim());
  if (!m) return null;
  const port = Number(m[2]);
  return port >= 1 && port <= 65_535 ? { host: m[1]!, port, password: m[3]! } : null;
}

/** GET /api/systems/:id/nodes: a node attached to the system, for its node card. */
export type SystemNodeCard = {
  id: string;
  name: string | null;
  role: string;
  simulated: boolean;
  power: "usb" | "battery";
  liveness: Liveness;
  last_seen_at: string | null;
  next_wake_at: string | null;
  battery_pct: number | null;
  /** What the readings card doesn't show: water levels, climate, light, soil, unknown sensors. */
  values: {
    entity_id: string;
    class: string | null;
    unit: string | null;
    value: number | boolean | null;
    quality: string;
    time: string;
    stale: boolean;
  }[];
};
