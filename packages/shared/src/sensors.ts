import type { SafetyState } from "@rhizel/protocol";
import { z } from "zod";
import type { CareKind } from "./care.js";
import type { Message } from "./notify.js";
import type { Range } from "./species.js";

/** What a system has targets for (M5a design §1). Water metrics belong to the reservoir, air ones to the system. */
export const TARGET_METRICS = ["ph", "ec", "water_c", "air_c", "humidity_pct"] as const;
export type TargetMetric = (typeof TARGET_METRICS)[number];
export const WATER_METRICS: readonly TargetMetric[] = ["ph", "ec", "water_c"];

/** A bound entity's role (= its entity id) → the metric it measures. */
export const ROLE_METRIC: Record<string, TargetMetric> = {
  ph: "ph",
  ec: "ec",
  water_temp: "water_c",
  air_temp: "air_c",
  air_rh: "humidity_pct",
};

const MIN = 60_000;
/** How long a value has to stay out before anything opens. */
export const OUT_FOR_MS: Record<TargetMetric, number> = {
  ph: 10 * MIN,
  ec: 10 * MIN,
  water_c: 10 * MIN,
  air_c: 10 * MIN,
  humidity_pct: 30 * MIN,
};

export type Limits = { min?: number; max?: number; crit_min?: number; crit_max?: number };

/** Water temperature without the grower's own values: warn below 15 or above 24, urgent above 26 (04 §4). */
export const WATER_DEFAULT: Limits = { min: 15, max: 24, crit_max: 26 };

/** How far back inside a limit a value has to come before it counts as back (5 % of the range's width). */
const HYSTERESIS = 0.05;

const num = z.number().finite().min(-1000).max(100_000);
export const TargetInputSchema = z
  .object({
    min: num.nullable().optional(),
    max: num.nullable().optional(),
    crit_min: num.nullable().optional(),
    crit_max: num.nullable().optional(),
  })
  .refine((t) => t.min == null || t.max == null || t.min < t.max, {
    message: "The lowest value has to be below the highest",
  })
  .refine((t) => t.crit_min == null || t.min == null || t.crit_min < t.min, {
    message: "The urgent low limit has to be below the range",
  })
  .refine((t) => t.crit_max == null || t.max == null || t.crit_max > t.max, {
    message: "The urgent high limit has to be above the range",
  });
export type TargetInput = z.infer<typeof TargetInputSchema>;
/** Per metric: the grower's values, or null to go back to the plants' range (or the built-in one). */
export const TargetsPutSchema = z.partialRecord(z.enum(TARGET_METRICS), TargetInputSchema.nullable());
export type TargetsPut = z.infer<typeof TargetsPutSchema>;

export type SystemTargetView = {
  metric: TargetMetric;
  limits: Limits;
  /**
   * plants: the overlap of the plants' ranges (not for air °C and humidity, whose alerts come only from the grower's
   * own limits); yours: the grower's; built_in: water °C defaults; none: nothing.
   */
  from: "plants" | "yours" | "built_in" | "none";
  /** The plants' range for this metric (the chart band), whatever the limits are. */
  plants: Range | null;
  /** Water targets of a shared reservoir are set on the reservoir's own system. */
  set_on: { system_id: string; name: string } | null;
};

export type Level = "ok" | "warn" | "crit";

function margin(l: Limits, limit: number): number {
  return l.min !== undefined && l.max !== undefined ? HYSTERESIS * (l.max - l.min) : HYSTERESIS * Math.abs(limit);
}

/** Is the value outside [lo, hi]? With `inside`, it has to come back `inside` past each limit to count as in. */
function outside(v: number, lo: number | undefined, hi: number | undefined, l: Limits, sticky: boolean): boolean {
  const lowBy = sticky && lo !== undefined ? margin(l, lo) : 0;
  const highBy = sticky && hi !== undefined ? margin(l, hi) : 0;
  return (lo !== undefined && v < lo + lowBy) || (hi !== undefined && v > hi - highBy);
}

/**
 * Where a value sits against the limits, given where it sat before: going out is immediate, coming back needs the
 * value 5 % of the range's width inside the limit (design §1), so a value hovering at a limit doesn't flap.
 */
export function classify(value: number, l: Limits, current: Level): Level {
  if (outside(value, l.crit_min, l.crit_max, l, current === "crit")) return "crit";
  if (outside(value, l.min, l.max, l, current !== "ok")) return "warn";
  return "ok";
}

export const ALERT_KINDS = [
  "out_of_range",
  "level_critical",
  "level_low",
  "node_offline",
  "battery_low",
  "stale_entity",
  "level_fault",
  "broker_down",
  "uncalibrated",
  "calibration_due",
  "probe_slope_low",
  "pen_mismatch",
  "config_out_of_sync",
  "leak",
  "floor_leak",
  "bus_tripped",
  "bus_disagreement",
  "safe_hold",
  "probe_fault",
  "maintenance_expiring",
  "sensor_test_due",
  "rack_node_silent",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_SCOPES = ["system", "reservoir", "node", "rack", "external"] as const;
export type AlertScope = (typeof ALERT_SCOPES)[number];
export type AlertSeverity = "warning" | "critical";

/** Safety alerts that open immediately, ignore quiet hours, and repeat Urgent notifications every 5 min (WS-ALR-01). */
export const LEAK_CLASS_ALERT_KINDS: readonly AlertKind[] = [
  "leak",
  "floor_leak",
  "bus_tripped",
  "bus_disagreement",
  "safe_hold",
  "probe_fault",
  "rack_node_silent",
];

/** Whether an alert uses the 5-minute leak-class repeat interval (WS-ALR-01 / WS-ALR-03). */
export function isLeakClassAlert(a: Pick<AlertView, "kind" | "severity">): boolean {
  if (a.severity !== "critical") return false;
  return LEAK_CLASS_ALERT_KINDS.includes(a.kind) || a.kind === "node_offline";
}

export type AlertView = {
  id: string;
  /** system_ids: the systems it shows on (a reservoir's systems, a node's system). */
  scope: { type: AlertScope; id: string; name: string; system_ids: string[] };
  kind: AlertKind;
  metric: string | null;
  severity: AlertSeverity;
  opened_at: string;
  closed_at: string | null;
  acked_at: string | null;
  value: number | null;
  limit: number | null;
  test: boolean;
};

const NODE_HEALTH: readonly AlertKind[] = [
  "node_offline",
  "battery_low",
  "stale_entity",
  "level_fault",
  "broker_down",
  "uncalibrated",
  "calibration_due",
  "probe_slope_low",
  "config_out_of_sync",
];

/** The notification category an alert goes to (design §3). */
export function alertTopic(a: Pick<AlertView, "kind" | "severity">): "urgent" | "warnings" | "node_health" {
  if (a.severity === "critical") return "urgent";
  return NODE_HEALTH.includes(a.kind) ? "node_health" : "warnings";
}

/** Whether a warning of this kind is sent while the grower is away; a critical one always is. */
const WARNING_STAYS_WHILE_AWAY: Record<AlertKind, boolean> = {
  // Water low.
  level_critical: true,
  level_low: true,
  // A node or sensor that stopped reporting can't raise an alert either.
  node_offline: true,
  stale_entity: true,
  // Low water could be missed.
  level_fault: true,
  broker_down: true,
  // Leaks, the safety bus, and anything that weakens their guard.
  leak: true,
  floor_leak: true,
  bus_tripped: true,
  bus_disagreement: true,
  safe_hold: true,
  probe_fault: true,
  maintenance_expiring: true,
  rack_node_silent: true,
  // Can wait until the grower is back.
  out_of_range: false,
  battery_low: false,
  uncalibrated: false,
  calibration_due: false,
  probe_slope_low: false,
  pen_mismatch: false,
  config_out_of_sync: false,
  sensor_test_due: false,
};
/**
 * The alerts away mode still sends (`staysWhileAway` is the same rule for tasks). The rest open and show in the app
 * as always; only their notification waits until the grower is back.
 */
export function alertStaysWhileAway(a: Pick<AlertView, "kind" | "severity">): boolean {
  return a.severity === "critical" || WARNING_STAYS_WHILE_AWAY[a.kind];
}

const METRIC_WORDS: Record<string, { word: string; unit: string }> = {
  ph: { word: "pH", unit: "" },
  ec: { word: "EC", unit: " mS/cm" },
  water_c: { word: "water", unit: " °C" },
  air_c: { word: "air", unit: " °C" },
  humidity_pct: { word: "humidity", unit: " %" },
  // External device readings (MQ) with limits.
  rh: { word: "humidity", unit: " %" },
  probe_c: { word: "probe", unit: " °C" },
  watts: { word: "power", unit: " W" },
};

const fmt = (v: number) => String(Math.round(v * 100) / 100);

const roundTo = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * A measured value as people read it: water temperature to 1 decimal, everything else to at most 2. `metric` is a
 * target metric or a node entity id. Display only: stored values and API numbers keep every decimal. Never rounded
 * onto a limit it isn't on (`limits`, shown next to it): pH 6.3004 against a target up to 6.3 reads "6.3004", not
 * "6.3 is above 6.3".
 */
export function measuredText(
  metric: string | null | undefined,
  v: number,
  limits: readonly (number | null | undefined)[] = [],
): string {
  for (let d = metric === "water_c" || metric === "water_temp" ? 1 : 2; d <= 10; d++) {
    const r = roundTo(v, d);
    if (!limits.some((l) => l !== null && l !== undefined && l !== v && r === l)) return String(r);
  }
  return String(v);
}

/** Node sensors in words, for alerts about them (03 §2 entity ids). */
const ENTITY_WORDS: Record<string, string> = {
  ph: "pH",
  ec: "EC",
  tds: "TDS",
  water_temp: "water temperature",
  air_temp: "air temperature",
  air_rh: "humidity",
  light: "light",
  soil_moisture: "soil moisture",
  soil_temp: "soil temperature",
  battery: "battery",
  leaf_wetness: "leaf wetness",
  leak_floor: "floor sentinel",
  leak_base: "base leak probe",
  level_high: "high water level",
};
/** A numbered T2 containment probe: "leak_t2_1" reads as "Containment tray 1", not the node's shorthand. */
const T2_LEAK = /^leak_t2_(\d+)$/;
export const entityWords = (id: string) =>
  ENTITY_WORDS[id] ?? (T2_LEAK.test(id) ? id.replace(T2_LEAK, "Containment tray $1") : id.replace(/[_-]/g, " "));

/** What an alert says, in a few words: "water is 26.4 °C (limit 26)", "node offline". */
export function alertWords(a: Pick<AlertView, "kind" | "metric" | "value" | "limit">): string {
  switch (a.kind) {
    case "out_of_range": {
      const m = METRIC_WORDS[a.metric ?? ""] ?? { word: a.metric ?? "value", unit: "" };
      const v = a.value === null ? "" : ` is ${measuredText(a.metric, a.value, [a.limit])}${m.unit}`;
      return `${m.word}${v}${a.limit === null ? "" : ` (limit ${fmt(a.limit)})`}`;
    }
    case "level_critical":
      return "water level is critical";
    case "level_low":
      return "water level is low";
    case "node_offline":
      return "node offline";
    case "battery_low":
      return `battery low${a.value === null ? "" : ` (${fmt(a.value)} %)`}`;
    case "stale_entity":
      return `${a.metric ? entityWords(a.metric) : "a sensor"} has gone quiet`;
    case "level_fault":
      return `${a.metric === "level_critical" ? "critical water level" : "water level"} sensor has a fault, so low water can be missed`;
    case "broker_down":
      return "can't reach the node broker";
    case "uncalibrated":
      return `${a.metric ? entityWords(a.metric) : "probe"} is uncalibrated`;
    case "calibration_due":
      return `${a.metric ? entityWords(a.metric) : "pH"} calibration is due`;
    case "probe_slope_low":
      return `${a.metric ? entityWords(a.metric) : "pH"} probe slope is low${a.value === null ? "" : ` (${fmt(a.value)}%)`}`;
    case "pen_mismatch":
      return `pen and node disagree on ${a.metric ? entityWords(a.metric) : "reading"}${a.value !== null && a.limit !== null ? ` (${fmt(a.limit)} vs ${fmt(a.value)})` : ""}`;
    case "config_out_of_sync":
      return "settings not applied on node";
    case "leak":
      return `${a.metric ? entityWords(a.metric) : "tray probe"} is wet`;
    case "floor_leak":
      return "floor sentinel detected water";
    case "bus_tripped":
      return "safety bus tripped";
    case "bus_disagreement":
      return "safety bus disagreement between nodes";
    case "safe_hold":
      return "node in safe hold";
    case "probe_fault":
      return `${a.metric ? entityWords(a.metric) : "leak probe"} fault`;
    case "maintenance_expiring":
      return `${a.metric ? entityWords(a.metric) : "tray"} maintenance ends in under 5 min`;
    case "sensor_test_due":
      return `${a.metric ? entityWords(a.metric) : "leak probe"} monthly test overdue`;
    case "rack_node_silent":
      return "rack safety node stopped reporting";
  }
}

const SAFETY_ALERT_KINDS: ReadonlySet<AlertKind> = new Set([
  "leak",
  "floor_leak",
  "bus_tripped",
  "bus_disagreement",
  "safe_hold",
  "probe_fault",
  "maintenance_expiring",
  "sensor_test_due",
  "rack_node_silent",
]);

/** One alert as a notification; `closed` is the "back to normal" message an Urgent alert gets when it clears. */
export function alertMessage(a: AlertView, o: { baseUrl: string; closed?: boolean }): Message {
  const base = o.baseUrl.replace(/\/+$/, "");
  const url =
    a.kind === "maintenance_expiring" && a.scope.type === "node" && a.metric
      ? `${base}/safety?extend=${encodeURIComponent(`${a.scope.id}:${a.metric}`)}`
      : a.scope.type === "rack" || SAFETY_ALERT_KINDS.has(a.kind)
        ? `${base}/safety`
        : a.scope.type === "node" && a.scope.id !== "broker"
          ? `${base}/nodes/${encodeURIComponent(a.scope.id)}`
          : a.scope.system_ids[0]
            ? `${base}/systems/${a.scope.system_ids[0]}`
            : `${base}/alerts`;
  let line: string;
  if (o.closed) {
    const m = METRIC_WORDS[a.metric ?? ""];
    line =
      a.kind === "out_of_range" && m && a.value !== null
        ? `${a.scope.name}: ${m.word} back to ${measuredText(a.metric, a.value)}${m.unit}`
        : `${a.scope.name}: ${alertWords(a).replace(/ is (critical|low)$/, "")} back to normal`;
  } else line = `${a.scope.name}: ${alertWords(a)}`;
  const urgent = a.severity === "critical";
  return {
    title: o.closed ? "Back to normal" : urgent ? "Urgent" : "Needs a look",
    body: line,
    url,
    level: urgent && !o.closed ? "warning" : "normal",
    tag: `alert-${a.id}`,
    // "Back to normal" ends an Urgent: it goes where the Urgent went.
    topic: o.closed ? "urgent" : alertTopic(a),
  };
}

export const SERIES_RANGES = ["24h", "7d", "30d", "1y"] as const;
export type SeriesRange = (typeof SERIES_RANGES)[number];
/** [time in ms, value]; null = no usable value (a gap in the line). */
export type SeriesPoint = [t: number, v: number | null];
export type SeriesView = {
  points: SeriesPoint[];
  /** A water level: drawn as an on/off band. */
  binary: boolean;
  unit: string | null;
  stats: { min: number; avg: number; max: number } | null;
  /** Hand-logged readings of the metric (system series only). */
  manual: SeriesPoint[];
  care: { t: number; kind: CareKind }[];
  /** [from, to] in ms while the node was offline. */
  gaps: [number, number][];
  limits: Limits;
  band: Range | null;
};

/** What GET /api/events sends (design §5): ids plus the value, never whole objects. */
export type LiveEvent =
  | {
      type: "sample";
      node_id: string;
      entity_id: string;
      system_ids: string[];
      value: number | null;
      quality: string;
      t: number;
    }
  /** A care guide was made, changed or deleted. */
  | { type: "guide"; id: string }
  | {
      type: "alert";
      id: string;
      change: "opened" | "raised" | "lowered" | "closed" | "acked";
      system_ids: string[];
    }
  | { type: "task"; id: string; change: "opened" | "closed"; system_id: string }
  | { type: "node"; node_id: string; conn: string }
  | {
      type: "calibration_sample";
      node_id: string;
      entity_id: string;
      raw: number;
      val: number | null;
      sigma: number;
      stable: boolean;
      stable_s: number | null;
      temp_c: number | null;
      t: number;
    }
  | {
      type: "safety";
      node_id: string;
      rack_id: string | null;
      state: SafetyState;
    }
  | {
      type: "sensor_test_trigger";
      node_id: string;
      entity_id: string;
      result: "ok" | "fault";
      t: number;
    };
