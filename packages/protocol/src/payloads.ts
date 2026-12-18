import { z } from "zod";
import { ENTITY_ID_RE, MAX_ENTITIES, MAX_PAYLOAD_BYTES, NODE_ID_RE, QUALITIES } from "./limits.js";
import type { TopicKind } from "./topics.js";

/** Browsers and Node both have it; declared here so the package needs neither DOM nor Node types. */
declare const TextDecoder: new () => { decode(input: Uint8Array): string };

// Every object is loose: unknown fields pass and are kept (03 §1), so new firmware never breaks an older server.
const num = z.number().refine(Number.isFinite, { message: "must be a finite number" });
const ts = z.number().int().nonnegative();
const entityId = z.string().regex(ENTITY_ID_RE, { message: "must be lowercase letters, digits or _ (1–32)" });
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const LIGHT_STATES = ["ok", "attention", "warn", "critical"] as const;
export type LightState = (typeof LIGHT_STATES)[number];
export const LightStateSchema = z.enum(LIGHT_STATES);
export const HexColorSchema = z.string().regex(HEX_COLOR_RE, { message: "must be #rrggbb" });
export const QuietHoursWindowSchema = z.looseObject({
  from: z.string().regex(HHMM_RE, { message: "must be HH:MM" }),
  to: z.string().regex(HHMM_RE, { message: "must be HH:MM" }),
});
export type QuietHoursWindow = z.infer<typeof QuietHoursWindowSchema>;
export const StatusLightColorsSchema = z.looseObject({
  ok: HexColorSchema,
  attention: HexColorSchema,
  warn: HexColorSchema,
  critical: HexColorSchema,
});
export type StatusLightColors = z.infer<typeof StatusLightColorsSchema>;
export const StatusLightConfigSchema = z.looseObject({
  enabled: z.boolean().optional(),
  colors: StatusLightColorsSchema.optional(),
});
export type StatusLightConfig = z.infer<typeof StatusLightConfigSchema>;

export const EntitySchema = z.looseObject({
  id: entityId,
  kind: z.string().min(1).max(32),
  class: z.string().min(1).max(32).optional(),
  unit: z.string().max(16).optional(),
  binding_role: z.string().max(32).optional(),
});
export type Entity = z.infer<typeof EntitySchema>;

export const MetaSchema = z.looseObject({
  v: z.literal(1),
  id: z.string().regex(NODE_ID_RE),
  role: z.string().min(1).max(32),
  profile: z.string().max(64).optional(),
  fw: z.string().max(64).optional(),
  hw: z.string().max(64).optional(),
  power: z.enum(["usb", "battery"]).optional(),
  report_s: z.number().int().positive().optional(),
  entities: z.array(EntitySchema).max(MAX_ENTITIES),
  jobs: z.array(z.string().max(32)).max(32).optional(),
  capabilities: z.array(z.string().max(32)).max(32).optional(),
  hint: z.looseObject({}).optional(),
});
export type Meta = z.infer<typeof MetaSchema>;

export const StatusObjectSchema = z.looseObject({
  state: z.enum(["online", "offline", "asleep"]),
  ts: ts.optional(),
  next_wake: ts.optional(),
});
export type Status = { state: "online" | "offline" | "asleep"; ts?: number; next_wake?: number };

export const EntityStateSchema = z.looseObject({
  val: z.union([num, z.boolean(), z.null()]),
  q: z.enum(QUALITIES).optional(),
  ts: ts.optional(),
  /** Battery entity: the cell voltage next to the % (contract change 2). */
  volts: num.optional(),
  mode: z.string().max(32).optional(),
  until: ts.nullable().optional(),
});
export type EntityState = z.infer<typeof EntityStateSchema>;

export const EntitySetSchema = z.looseObject({
  mode: z.string().max(32),
  val: z.union([num, z.boolean()]).optional(),
  minutes: z.number().int().positive().optional(),
});

export const SAFETY_STATES = ["ARMED", "TRIPPED", "SAFE_HOLD", "TEST", "MAINT", "BUS_LOST"] as const;
export type SafetyState = (typeof SAFETY_STATES)[number];

export const SafetySchema = z.looseObject({
  state: z.enum(SAFETY_STATES),
  since: ts.nullable().optional(),
  sources: z.array(z.string().max(32)).max(MAX_ENTITIES).optional(),
  bus: z.string().max(32).optional(),
  bus_role: z.string().max(32).optional(),
  silenced_until: ts.nullable().optional(),
  test_entity: entityId.nullable().optional(),
  test_until: ts.nullable().optional(),
  maintenance: z
    .array(z.looseObject({ scope: z.string().max(32), until: ts, by: z.string().max(32).optional() }))
    .max(MAX_ENTITIES)
    .optional(),
});
export type SafetyPayload = z.infer<typeof SafetySchema>;

export const EventSchema = z.looseObject({
  type: z.string().min(1).max(32),
  entity: entityId.optional(),
  ts: ts.optional(),
  data: z.looseObject({}).optional(),
});

export const JobSchema = z.looseObject({
  job: z.string().min(1).max(32),
  type: z.string().min(1).max(32),
  state: z.string().min(1).max(32),
  run_level: z.string().max(32).optional(),
  args: z.looseObject({}).optional(),
  progress: z
    .looseObject({ done: num, total: num, unit: z.string().max(16) })
    .nullable()
    .optional(),
  reason: z.string().max(200).nullable().optional(),
  ts: ts.optional(),
});

const configBody = {
  /** Unix seconds of the change (contract change 5): only ever goes up. */
  rev: z.number().int().nonnegative(),
  name: z.string().max(60).optional(),
  tz: z.string().max(64).optional(),
  intervals: z
    .looseObject({
      report_s: z.number().int().positive().optional(),
      chem_s: z.number().int().min(30).max(3600).optional(),
    })
    .optional(),
  tds_factor: num.min(0.4).max(1.0).optional(),
  quiet_hours: QuietHoursWindowSchema.nullable().optional(),
  status_light: StatusLightConfigSchema.optional(),
  attention_ack: ts.optional(),
  rack_peers: z.array(z.string().regex(NODE_ID_RE)).max(64).optional(),
};
export const ConfigDesiredSchema = z.looseObject(configBody);
export type ConfigDesired = z.infer<typeof ConfigDesiredSchema>;
export const ConfigReportedSchema = z.looseObject(configBody);

export const CmdSchema = z.looseObject({
  req: z.string().min(1).max(32),
  cmd: z.string().min(1).max(32),
  args: z.looseObject({}).optional(),
});
export type Cmd = z.infer<typeof CmdSchema>;
export const CmdResultSchema = z.looseObject({
  req: z.string().min(1).max(32),
  ok: z.boolean(),
  data: z.looseObject({}).optional(),
  error: z.string().max(200).optional(),
});
export type CmdResult = z.infer<typeof CmdResultSchema>;

// Protocol v0.5 typed command args & event data schemas (envelope remains looseObject for unknown commands/events)
export const IdentifyArgsSchema = z.looseObject({
  seconds: z.number().int().min(1).max(60).optional(),
});
export type IdentifyArgs = z.infer<typeof IdentifyArgsSchema>;

export const TestLightArgsSchema = z.looseObject({
  state: LightStateSchema.optional(),
  color: HexColorSchema,
  seconds: z.number().int().min(1).max(30).optional(),
});
export type TestLightArgs = z.infer<typeof TestLightArgsSchema>;

export const SetAttentionArgsSchema = z.looseObject({
  state: LightStateSchema,
  color: HexColorSchema,
  since: ts.optional(),
});
export type SetAttentionArgs = z.infer<typeof SetAttentionArgsSchema>;

export const CalibratePhArgsSchema = z.discriminatedUnion("step", [
  z.looseObject({ step: z.literal("start") }),
  z.looseObject({ step: z.literal("capture"), buffer: num.min(1).max(14) }),
  z.looseObject({ step: z.literal("commit") }),
  z.looseObject({ step: z.literal("cancel") }),
]);
export type CalibratePhArgs = z.infer<typeof CalibratePhArgsSchema>;

export const CalibrateEcArgsSchema = z.discriminatedUnion("step", [
  z.looseObject({ step: z.literal("start") }),
  z.looseObject({ step: z.literal("capture"), standard_ms: num.min(0.05).max(50) }),
  z.looseObject({ step: z.literal("commit") }),
  z.looseObject({ step: z.literal("cancel") }),
]);
export type CalibrateEcArgs = z.infer<typeof CalibrateEcArgsSchema>;

export const CalibrateMoistureArgsSchema = z.discriminatedUnion("step", [
  z.looseObject({ step: z.literal("start") }),
  z.looseObject({ step: z.literal("capture"), point: z.enum(["dry", "wet"]) }),
  z.looseObject({ step: z.literal("commit") }),
  z.looseObject({ step: z.literal("cancel") }),
]);
export type CalibrateMoistureArgs = z.infer<typeof CalibrateMoistureArgsSchema>;

export const CalibrationSampleDataSchema = z.looseObject({
  raw: num,
  val: num.optional(),
  sigma: num.nonnegative(),
  stable: z.boolean(),
  stable_s: z.number().int().nonnegative().optional(),
  temp_c: num.optional(),
});
export type CalibrationSampleData = z.infer<typeof CalibrationSampleDataSchema>;

export const CalibrationPointSchema = z.looseObject({
  ref: z.union([num, z.enum(["dry", "wet"])]),
  raw: num,
  temp_c: num.optional(),
});
export type CalibrationPoint = z.infer<typeof CalibrationPointSchema>;

export const CalibrationDoneDataSchema = z.looseObject({
  slope_pct: num.optional(),
  offset_mv: num.optional(),
  k_factor: num.optional(),
  dry_raw: num.optional(),
  wet_raw: num.optional(),
  points: z.array(CalibrationPointSchema).optional(),
  ts: ts.optional(),
});
export type CalibrationDoneData = z.infer<typeof CalibrationDoneDataSchema>;

export const ConfigRejectedDataSchema = z.looseObject({
  rev: z.number().int().nonnegative().optional(),
  reasons: z.array(z.string()).optional(),
});
export type ConfigRejectedData = z.infer<typeof ConfigRejectedDataSchema>;

// A short press of a battery node's button: no payload, the action is the server's choice.
export const ButtonPressDataSchema = z.object({}).strict();
export type ButtonPressData = z.infer<typeof ButtonPressDataSchema>;

// Protocol v0.6 safety command args & event data schemas (M5c)
export const SafetyAckArgsSchema = z.looseObject({
  scope: z.enum(["latch", "cap"]).optional(),
  entity: entityId.optional(),
});
export type SafetyAckArgs = z.infer<typeof SafetyAckArgsSchema>;

export const SafetySilenceArgsSchema = z.looseObject({
  minutes: z.number().int().min(1).max(15).optional(),
});
export type SafetySilenceArgs = z.infer<typeof SafetySilenceArgsSchema>;

export const MaintenanceArgsSchema = z.looseObject({
  scope: z.string().min(1).max(32),
  minutes: z.number().int().min(0).max(240),
});
export type MaintenanceArgs = z.infer<typeof MaintenanceArgsSchema>;

export const TestModeArgsSchema = z.discriminatedUnion("action", [
  z.looseObject({
    action: z.literal("start"),
    entity: entityId,
    timeout_s: z.number().int().min(30).max(600).optional(),
  }),
  z.looseObject({
    action: z.literal("stop"),
  }),
]);
export type TestModeArgs = z.infer<typeof TestModeArgsSchema>;

export const SensorTestedDataSchema = z.looseObject({
  result: z.enum(["ok", "fault"]),
});
export type SensorTestedData = z.infer<typeof SensorTestedDataSchema>;

export const MaintenanceOnDataSchema = z.looseObject({
  scope: z.string().min(1).max(32),
  until: ts,
  by: z.enum(["ui", "button"]).optional(),
});
export type MaintenanceOnData = z.infer<typeof MaintenanceOnDataSchema>;

export const MaintenanceOffDataSchema = z.looseObject({
  scope: z.string().min(1).max(32),
  by: z.enum(["ui", "timer"]).optional(),
  reason: z.enum(["ended", "expired", "wet_on_exit"]).optional(),
});
export type MaintenanceOffData = z.infer<typeof MaintenanceOffDataSchema>;

/** One schema per topic kind (status is handled by parseStatus: it may be plain text). */
export const PAYLOAD_SCHEMAS = {
  meta: MetaSchema,
  state: EntityStateSchema,
  set: EntitySetSchema,
  safety: SafetySchema,
  event: EventSchema,
  job: JobSchema,
  config_desired: ConfigDesiredSchema,
  config_reported: ConfigReportedSchema,
  cmd: CmdSchema,
  cmd_result: CmdResultSchema,
} satisfies Record<Exclude<TopicKind, "status">, z.ZodType>;

export type PayloadOf<K extends TopicKind> = K extends "status"
  ? Status
  : z.infer<(typeof PAYLOAD_SCHEMAS)[Exclude<K, "status">]>;
export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** The first problem, on one line: `val: expected number, received string`. */
function firstIssue(e: z.ZodError): string {
  const i = e.issues[0];
  if (!i) return "invalid";
  const path = i.path.length ? `${i.path.join(".")}: ` : "";
  let message = i.message;
  if (i.code === "invalid_union") {
    // "expected number, received string" + "expected boolean, …" → "expected number or boolean or null, received string"
    const branches = i.errors.map((b) => /expected ([^,]+), received (.+)$/.exec(b[0]?.message ?? "")).filter(Boolean);
    if (branches.length === i.errors.length && branches.length)
      message = `expected ${branches.map((m) => m![1]).join(" or ")}, received ${branches[0]![2]}`;
  }
  return `${path}${message.replace(/^Invalid input: /, "")}`.replace(/\s+/g, " ");
}

/** Plain `online` / `offline`, or the object form with `ts` and `next_wake` (contract change 1). */
export function parseStatus(text: string): Status | null {
  const t = text.trim();
  if (t === "online" || t === "offline") return { state: t };
  let json: unknown;
  try {
    json = JSON.parse(t);
  } catch {
    return null;
  }
  const r = StatusObjectSchema.safeParse(json);
  if (!r.success) return null;
  const { state, ts: at, next_wake } = r.data;
  return { state, ...(at !== undefined && { ts: at }), ...(next_wake !== undefined && { next_wake }) };
}

/** Size check, JSON, schema. Never throws. */
export function parsePayload<K extends TopicKind>(kind: K, raw: Uint8Array): ParseResult<PayloadOf<K>> {
  if (raw.byteLength > MAX_PAYLOAD_BYTES)
    return { ok: false, error: `payload too large (${raw.byteLength} bytes, max ${MAX_PAYLOAD_BYTES})` };
  const text = new TextDecoder().decode(raw);
  if (kind === "status") {
    const s = parseStatus(text);
    return s
      ? { ok: true, value: s as PayloadOf<K> }
      : { ok: false, error: 'status: expected "online", "offline" or { state, ts?, next_wake? }' };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "payload is not JSON" };
  }
  const r = PAYLOAD_SCHEMAS[kind as Exclude<TopicKind, "status">].safeParse(json);
  return r.success ? { ok: true, value: r.data as PayloadOf<K> } : { ok: false, error: firstIssue(r.error) };
}

/** A leak sensor or anything that moves water: such a node needs the full M5 setup before it's attached. */
export function isRiskyEntity(e: { kind: string; class?: string }): boolean {
  return e.kind === "pump" || e.class === "leak" || e.class === "water_mover";
}
