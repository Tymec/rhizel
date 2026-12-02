import {
  type LatestReading,
  type LatestReadings,
  type Liveness,
  type ReadingMetric,
  ROLE_METRIC,
  type SystemNodeCard,
} from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { liveness } from "./liveness.js";
import { nodeIntervalMs } from "./offline.js";

/** Bound entities the readings card shows, by binding role (= the entity id, 03 contract change 3). */
const READING_ROLES: Record<string, ReadingMetric> = Object.fromEntries(
  (["ph", "ec", "water_temp"] as const).map((r) => [r, ROLE_METRIC[r] as ReadingMetric]),
);

type Row = {
  node_id: string;
  entity_id: string;
  role: string;
  kind: string | null;
  class: string | null;
  unit: string | null;
  value: number | null;
  quality: string;
  time: string;
  power: "usb" | "battery";
  report_s: number | null;
  chem_s: number | null;
};

/**
 * The newest value of every entity bound to the system (or its reservoir) now, counting values from since the node
 * left any earlier system. One indexed lookup per binding.
 */
async function boundLatest(db: Executor, systemId: string): Promise<Row[]> {
  return (await db.execute(sql`
    SELECT b.node_id, b.entity_id, b.role, e.kind, e.class, e.unit, s.value, s.quality, s.time, n.power, n.report_s, n.chem_s
    FROM binding b
    JOIN node n ON n.id = b.node_id
    LEFT JOIN entity e ON e.node_id = b.node_id AND e.entity_id = b.entity_id
    CROSS JOIN LATERAL (
      SELECT value, quality, time FROM sample
      WHERE node_id = b.node_id AND entity_id = b.entity_id
        -- Since the node left any earlier system: what it measured while waiting counts on its first system
        -- (a battery node may not report again for hours), what it measured on another system never does.
        AND time >= coalesce((SELECT max(p.valid_to) FROM binding p
                              WHERE p.node_id = b.node_id AND p.entity_id = b.entity_id AND p.valid_to <= b.valid_from),
                             '-infinity')
      ORDER BY time DESC LIMIT 1
    ) s
    WHERE b.valid_to IS NULL AND (
      (b.target_type = 'system' AND b.target_id = ${systemId})
      OR (b.target_type = 'reservoir' AND b.target_id IN (SELECT id FROM reservoir WHERE system_id = ${systemId}))
    )`)) as unknown as Row[];
}

const CHEM_ENTITIES = new Set(["ph", "ec", "tds"]);
const staleAt = (r: Pick<Row, "power" | "report_s" | "chem_s" | "entity_id">, time: Date, now: Date) => {
  const limitMs =
    r.power === "usb" && CHEM_ENTITIES.has(r.entity_id)
      ? Math.max(180_000, 3 * (r.chem_s ?? 60) * 1000)
      : 3 * nodeIntervalMs({ power: r.power, reportS: r.report_s });
  return now.getTime() - time.getTime() > limitMs;
};

/**
 * The readings card of a system (display only, M2): per metric the newer of the hand-logged and the node value,
 * with where it came from. Task checks keep using the hand-logged readings alone.
 */
export async function systemReadings(db: Executor, systemId: string, manual: LatestReadings, now: Date) {
  const out: LatestReadings = Object.fromEntries(
    Object.entries(manual).map(([m, r]) => [m, { ...r, source: "manual" as const }]),
  );
  for (const r of await boundLatest(db, systemId)) {
    const metric = READING_ROLES[r.role];
    if (!metric || r.value === null) continue;
    const time = new Date(r.time);
    const have = out[metric];
    if (have && new Date(have.time) >= time) continue;
    const reading: LatestReading = {
      value: r.value,
      time: time.toISOString(),
      source: "node",
      node_id: r.node_id,
      stale: staleAt(r, time, now),
    };
    out[metric] = reading;
  }
  return out;
}

type NodeRow = {
  id: string;
  name: string | null;
  role: string;
  simulated: boolean;
  power: "usb" | "battery";
  conn: string;
  conn_at: string | null;
  next_wake_at: string | null;
  report_s: number | null;
  last_seen_at: string | null;
};

/** The nodes attached to a system, each with its status, battery and the values the readings card leaves out. */
export async function systemNodeCards(db: Executor, systemId: string, now: Date): Promise<SystemNodeCard[]> {
  const nodes = (await db.execute(sql`
    SELECT DISTINCT n.id, n.name, n.role, n.simulated, n.power, n.conn, n.conn_at, n.next_wake_at, n.report_s,
      n.last_seen_at, n.created_at
    FROM node n JOIN binding b ON b.node_id = n.id AND b.valid_to IS NULL
    WHERE (b.target_type = 'system' AND b.target_id = ${systemId})
       OR (b.target_type = 'reservoir' AND b.target_id IN (SELECT id FROM reservoir WHERE system_id = ${systemId}))
    ORDER BY n.created_at`)) as unknown as NodeRow[];
  if (!nodes.length) return [];
  const values = await boundLatest(db, systemId);
  const date = (s: string | null) => (s ? new Date(s) : null);
  return nodes.map((n) => {
    const mine = values.filter((v) => v.node_id === n.id);
    const battery = mine.find((v) => v.class === "battery");
    const live: Liveness = liveness(
      {
        power: n.power,
        conn: n.conn as "online",
        connAt: date(n.conn_at),
        nextWakeAt: date(n.next_wake_at),
        lastSeenAt: date(n.last_seen_at),
        reportS: n.report_s,
      },
      now,
    );
    return {
      id: n.id,
      name: n.name,
      role: n.role,
      simulated: n.simulated,
      power: n.power,
      liveness: live,
      last_seen_at: date(n.last_seen_at)?.toISOString() ?? null,
      next_wake_at: date(n.next_wake_at)?.toISOString() ?? null,
      battery_pct: battery?.value ?? null,
      values: mine
        .filter((v) => !READING_ROLES[v.role] && v.class !== "battery")
        .map((v) => ({
          entity_id: v.entity_id,
          class: v.class,
          unit: v.unit,
          value: v.value === null ? null : v.kind === "binary_sensor" ? v.value === 1 : v.value,
          quality: v.quality,
          time: new Date(v.time).toISOString(),
          stale: staleAt(v, new Date(v.time), now),
        })),
    };
  });
}
