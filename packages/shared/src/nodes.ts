import { type KnownClass, NODE_ID_RE } from "@rhizel/protocol";
import { z } from "zod";

/** Battery nodes' wake interval (FW-PWR-01): 1 minute – 24 hours, 3 hours by default. */
export const WAKE_MIN_S = 60;
export const WAKE_MAX_S = 86_400;
export const WAKE_DEFAULT_S = 10_800;
export const WAKE_PRESETS_S = [900, 3600, 10_800, 21_600, 86_400] as const;

export const NODE_STATUSES = ["waiting", "attached", "removed"] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];
/** What the node last said about itself. */
export const NODE_CONN = ["online", "offline", "asleep", "unknown"] as const;
/** What the app shows: battery nodes are judged by their wake schedule (design §4). */
export type Liveness = "online" | "asleep" | "late" | "offline" | "unknown";
export const SIM_KINDS = ["unit", "pot"] as const;
export type SimKind = (typeof SIM_KINDS)[number];

export const NodeIdSchema = z.string().regex(NODE_ID_RE, { message: "Looks like rz-unit-a1b2c3" });
export const NodeCreateSchema = z.object({ id: NodeIdSchema });
export const NodeUpdateSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  report_s: z.number().int().min(WAKE_MIN_S).max(WAKE_MAX_S).optional(),
});
export type NodeUpdate = z.infer<typeof NodeUpdateSchema>;
export const NodeAttachSchema = z.object({ system_id: z.uuid(), name: z.string().trim().min(1).max(60).optional() });
export type NodeAttach = z.infer<typeof NodeAttachSchema>;

/** Classes the node needs a reservoir for: a unit node on a soil pot measures nothing. */
export const CHEMISTRY_CLASSES: ReadonlySet<string> = new Set<KnownClass>(["ph", "ec", "tds"]);
export type AttachRefusal = "test_only" | "no_water";
/**
 * Why a system can't take a node, or null; the app and the server use the same rules (design §6). `classes` are the
 * node's live entities' classes (gone ones left out).
 */
export function attachRefusal(
  node: { simulated: boolean; classes: readonly (string | null)[] },
  system: { isTest: boolean; hasReservoir: boolean },
): AttachRefusal | null {
  if (node.simulated && !system.isTest) return "test_only";
  if (!system.hasReservoir && node.classes.some((c) => c !== null && CHEMISTRY_CLASSES.has(c))) return "no_water";
  return null;
}
export const SimCreateSchema = z.object({ kind: z.enum(SIM_KINDS) });

export type NodeListItem = {
  id: string;
  name: string | null;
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
};

export type EntityView = {
  id: string;
  kind: string;
  class: string | null;
  unit: string | null;
  bound: boolean;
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
  fw: string | null;
  hw: string | null;
  battery_volts: number | null;
  entities: EntityView[];
  config: { rev: number; reported_rev: number | null; pending: boolean; rejected: string[] | null } | null;
  events: { time: string; type: string; data: Record<string, unknown> }[];
  bad: { count: number; last: { at: string; topic: string; error: string } | null };
  /** Has a leak sensor or a water mover: needs the full setup (M5). */
  risky: boolean;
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
