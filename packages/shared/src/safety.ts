import { SAFETY_STATES, type SafetyPayload, type SafetyState } from "@rhizel/protocol";
import { z } from "zod";
import { type BindingTargetType, type Liveness, NodeIdSchema } from "./nodes.js";

export { SAFETY_STATES, type SafetyPayload, type SafetyState };

/** Monthly probe verification threshold (WS-VER-02). */
export const SAFETY_TEST_MAX_AGE_DAYS = 35;
/** Timed maintenance cap (WS-MNT-03). */
export const MAINTENANCE_MAX_MINUTES = 240;
export const MAINTENANCE_PRESETS_MIN = [15, 30, 60, 120, 240] as const;
/** Buzzer silence window (WS-ALR-02). */
export const SILENCE_DEFAULT_MINUTES = 15;
export const SILENCE_MAX_MINUTES = 15;
/** Per-sensor test mode auto-expiry (FW-SAFE-05). */
export const TEST_MODE_DEFAULT_SECONDS = 600;
export const TEST_MODE_MIN_SECONDS = 30;
export const TEST_MODE_MAX_SECONDS = 600;

export const SAFETY_TEST_RESULTS = ["passed", "failed"] as const;
export type SafetyTestResult = (typeof SAFETY_TEST_RESULTS)[number];

/** Whether an entity/binding represents a floor sentinel (WS-MNT-01: never muted). */
export function isFloorSentinel(e: {
  id?: string | null;
  entity_id?: string | null;
  binding_role?: string | null;
  role?: string | null;
  meta?: Record<string, unknown> | null;
}): boolean {
  const id = e.id ?? e.entity_id ?? "";
  return (
    id === "leak_floor" ||
    e.binding_role === "floor_sentinel" ||
    e.role === "floor_sentinel" ||
    e.meta?.binding_role === "floor_sentinel"
  );
}

/** Whether a leak probe represents a T2 containment sensor (never included in `all_t1`). */
export function isT2Probe(e: {
  id?: string | null;
  entity_id?: string | null;
  binding_role?: string | null;
  role?: string | null;
  meta?: Record<string, unknown> | null;
}): boolean {
  const id = e.id ?? e.entity_id ?? "";
  return (
    id.startsWith("leak_t2") ||
    e.binding_role === "t2_containment" ||
    e.role === "t2_containment" ||
    e.meta?.binding_role === "t2_containment"
  );
}

export const SafetyAckRequestSchema = z.object({
  scope: z.enum(["latch", "cap"]).default("latch"),
  entity: z.string().min(1).max(32).optional(),
});
export type SafetyAckRequest = z.infer<typeof SafetyAckRequestSchema>;

export const SafetySilenceRequestSchema = z.object({
  minutes: z.number().int().min(1).max(SILENCE_MAX_MINUTES).default(SILENCE_DEFAULT_MINUTES),
});
export type SafetySilenceRequest = z.infer<typeof SafetySilenceRequestSchema>;

export const SafetyMaintenanceRequestSchema = z.object({
  scope: z.string().min(1).max(32),
  minutes: z.number().int().min(0).max(MAINTENANCE_MAX_MINUTES),
});
export type SafetyMaintenanceRequest = z.infer<typeof SafetyMaintenanceRequestSchema>;

export const SafetyTestModeRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    entity: z.string().min(1).max(32),
    timeout_s: z.number().int().min(TEST_MODE_MIN_SECONDS).max(TEST_MODE_MAX_SECONDS).optional(),
  }),
  z.object({
    action: z.literal("stop"),
  }),
]);
export type SafetyTestModeRequest = z.infer<typeof SafetyTestModeRequestSchema>;

export const RecordSafetyTestSchema = z.object({
  node_id: NodeIdSchema,
  entity_id: z.string().min(1).max(32),
  result: z.enum(SAFETY_TEST_RESULTS),
  note: z.string().trim().max(500).optional(),
});
export type RecordSafetyTest = z.infer<typeof RecordSafetyTestSchema>;

export const SafetyTestListQuerySchema = z.object({
  node_id: NodeIdSchema.optional(),
  entity_id: z.string().min(1).max(32).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type SafetyTestListQuery = z.infer<typeof SafetyTestListQuerySchema>;

export type SafetyMaintenanceWindow = {
  scope: string;
  until: string;
  by: string | null;
};

export type SafetyNodeView = {
  id: string;
  name: string | null;
  role: string;
  simulated: boolean;
  liveness: Liveness;
  rack_id: string | null;
  rack_name: string | null;
  state: SafetyState | null;
  since: string | null;
  sources: string[];
  bus: string | null;
  bus_role: string | null;
  silenced_until: string | null;
  test_entity: string | null;
  test_until: string | null;
  maintenance: SafetyMaintenanceWindow[];
  capabilities: string[];
  safety_at: string | null;
  last_seen_at: string | null;
};

export type SafetyProbeStatus = "ok" | "wet" | "fault" | "maint" | "test" | "unknown";

export type SafetyProbeView = {
  node_id: string;
  node_name: string | null;
  node_liveness: Liveness;
  simulated: boolean;
  rack_id: string | null;
  rack_name: string | null;
  entity_id: string;
  label: string;
  kind: "tray" | "t2" | "floor" | "base";
  floor_sentinel: boolean;
  target: { type: BindingTargetType; id: string; name: string | null } | null;
  verified_at: string | null;
  wet: boolean | null;
  quality: string | null;
  status: SafetyProbeStatus;
  maintenance_until: string | null;
  testing_until: string | null;
  last_tested_at: string | null;
  last_test_result: SafetyTestResult | null;
  test_due: boolean;
  days_since_test: number | null;
  can_mute: boolean;
};

export type SafetyRackView = {
  id: string;
  name: string;
  location_name: string;
  state: SafetyState | "OFFLINE" | "UNMONITORED";
  bus: "ok" | "tripped" | "disagreement" | "unknown";
  bus_disagreement: boolean;
  has_buzzer: boolean;
  master_node_id: string | null;
  nodes: SafetyNodeView[];
  probes: SafetyProbeView[];
  floor_sentinels: SafetyProbeView[];
  active_maintenance: (SafetyMaintenanceWindow & { node_id: string; label: string })[];
};

export type SafetyCommissioningGap = {
  kind: "leak_test" | "t2_worksheet" | "unverified_binding";
  target_type: "system" | "node";
  target_id: string;
  target_name: string;
  detail: string;
  node_id?: string;
  entity_id?: string;
};

export type SafetyTestView = {
  id: string;
  node_id: string;
  node_name: string | null;
  entity_id: string;
  time: string;
  result: SafetyTestResult;
  note: string | null;
};

export type SafetyEventView = {
  id: string;
  time: string;
  node_id: string;
  node_name: string | null;
  type: string;
  entity_id: string | null;
  data: Record<string, unknown>;
};

export type SafetyBadgeLevel = "ok" | "warn" | "danger";

export type SafetyEmergencyNode = {
  id: string;
  name: string | null;
  rack_name: string | null;
  state: SafetyState;
  sources: string[];
  has_buzzer: boolean;
  silenced_until: string | null;
};

export type SafetyOverview = {
  push_ready: boolean;
  summary: {
    /** Any sensor node, or a system that holds water. Only decides where the Safety link sits in the app. */
    in_use: boolean;
    /** A node with a pump, water mover or leak sensor. Safety stays in the header while this is true. */
    water_nodes: boolean;
    badge: SafetyBadgeLevel;
    worst_state: SafetyState | "OFFLINE" | "UNMONITORED";
    emergency: boolean;
    emergency_nodes: SafetyEmergencyNode[];
    bus_disagreements: number;
    active_maintenance: number;
    active_tests: number;
    tests_due: number;
    commissioning_gaps: number;
    total_probes: number;
  };
  racks: SafetyRackView[];
  unassigned_nodes: SafetyNodeView[];
  probes: SafetyProbeView[];
  commissioning: SafetyCommissioningGap[];
  recent_events: SafetyEventView[];
};
