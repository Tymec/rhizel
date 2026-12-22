import { PROBE_SLOPE_MIN, type SafetyPayload } from "@rhizel/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { SENSOR_CHECK, withActor } from "../activity/context.js";
import type { Executor } from "../db/client.js";
import { alert } from "../db/schema.js";
import { CHEM_ENTITIES, chemFreshWindowMs, isOffline, nodeIntervalMs } from "../nodes/offline.js";
import { testNodeSql } from "../sim/testData.js";
import { type AlertChange, type AlertKey, type AlertRow, type AlertWant, syncAlert } from "./alerts.js";
import { boundLevels, levelSignal } from "./levelFault.js";

/** What the health check knows about the server's own connection (M5a design §2). */
export type HealthState = {
  startedAt: Date;
  /** Since when the broker has been reachable; null while it's down or before it ever was. */
  brokerUpSince: Date | null;
  /** Since when it hasn't been; null while it's up. */
  brokerDownSince: Date | null;
};

const MIN = 60_000;
const DAY = 86_400_000;
/** After a server start or a broker reconnect, nodes get this long to report before anything opens. */
const GRACE_MS = 5 * MIN;
const BROKER_DOWN_MS = 5 * MIN;
/** A level sensor in fault this long opens its alert: the wait a mains node that goes offline gets. */
const LEVEL_FAULT_MS = 5 * MIN;
const RACK_SILENT_MS = 10 * MIN;
const CONFIG_SYNC_GRACE_MS = 2 * MIN;
const CALIBRATION_DUE_MS = 21 * DAY;
const BATTERY_LOW = 20;
const BATTERY_OK = 25;

type Change = { alert: AlertRow; change: AlertChange };

type NodeRow = {
  id: string;
  role: string;
  safety: SafetyPayload | null;
  power: "usb" | "battery";
  conn: string;
  conn_at: string | null;
  last_seen_at: string | null;
  report_s: number | null;
  chem_s: number | null;
  /** Its data is test data (sim/testData.ts). */
  test: boolean;
  battery: number | null;
  cfg_rev: number | null;
  cfg_desired_at: string | null;
  cfg_reported_rev: number | null;
  cfg_rejected: string[] | null;
};
type EntityRow = { node_id: string; entity_id: string; last: string | null; valid_from: string };
type CalRow = { node_id: string; entity_id: string; time: string; slope_pct: number | null };

const ms = (s: string | null) => (s ? new Date(s).getTime() : null);
const intervalMs = (n: NodeRow) => nodeIntervalMs({ power: n.power, reportS: n.report_s });
const date = (s: string | null) => (s ? new Date(s) : null);
const offline = (n: NodeRow, now: Date) =>
  isOffline(
    { power: n.power, conn: n.conn, connAt: date(n.conn_at), lastSeenAt: date(n.last_seen_at), reportS: n.report_s },
    now,
  );

/**
 * Node health, swept every minute: the broker, nodes offline, batteries low, bound sensors gone quiet, level sensors in fault,
 * config sync, and probe calibration / slope health (M5a + M5b).
 */
export function checkHealth(db: Executor, state: HealthState, now: Date): Promise<Change[]> {
  return withActor(SENSOR_CHECK, () => check(db, state, now));
}

async function check(db: Executor, state: HealthState, now: Date): Promise<Change[]> {
  const out: Change[] = [];
  const t = now.getTime();
  const sync = async (key: AlertKey, want: AlertWant, reason: Record<string, unknown> = {}) => {
    const r = await syncAlert(db, key, want, now, reason);
    if (r) out.push(r);
  };
  const brokerDown = !!state.brokerDownSince && t - state.brokerDownSince.getTime() >= BROKER_DOWN_MS;
  await sync(
    { scopeType: "node", scopeId: "broker", kind: "broker_down", metric: null },
    brokerDown ? { severity: "warning", value: null, limit: null, test: false } : null,
    brokerDown ? { down_min: Math.round((t - state.brokerDownSince!.getTime()) / MIN) } : {},
  );

  const nodes = (await db.execute(sql`
    SELECT n.id, n.role, n.safety, n.power, n.conn, n.conn_at, n.last_seen_at, n.report_s, n.chem_s, ${testNodeSql("n")} AS test,
      (SELECT s.value FROM entity e JOIN sample s ON s.node_id = e.node_id AND s.entity_id = e.entity_id
       WHERE e.node_id = n.id AND e.class = 'battery' AND s.value IS NOT NULL ORDER BY s.time DESC LIMIT 1) AS battery,
      c.rev AS cfg_rev, c.desired_at AS cfg_desired_at, c.reported_rev AS cfg_reported_rev, c.rejected AS cfg_rejected
    FROM node n
    LEFT JOIN node_config c ON c.node_id = n.id
    WHERE n.status = 'attached' AND n.removed_at IS NULL`)) as unknown as NodeRow[];
  const ids = nodes.map((n) => n.id);

  // Broker down, never up yet, or in the grace after it came back: per-node connection checks can't know anything.
  const since = state.brokerUpSince ? Math.max(state.startedAt.getTime(), state.brokerUpSince.getTime()) : null;
  const ready = !state.brokerDownSince && since !== null && t - since >= GRACE_MS;

  const entities = ids.length
    ? ((await db.execute(sql`
        SELECT b.node_id, b.entity_id, b.valid_from,
          (SELECT max(s.time) FROM sample s WHERE s.node_id = b.node_id AND s.entity_id = b.entity_id
             AND s.time > ${new Date(t - 4 * DAY).toISOString()}::timestamptz) AS last
        FROM binding b JOIN entity e ON e.node_id = b.node_id AND e.entity_id = b.entity_id
        WHERE b.valid_to IS NULL AND e.kind = 'sensor' AND e.gone_at IS NULL
          AND b.node_id IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`)) as unknown as EntityRow[])
    : [];

  const levels = await boundLevels(db, ids);

  const latestCals = ids.length
    ? ((await db.execute(sql`
        SELECT DISTINCT ON (node_id, entity_id) node_id, entity_id, time, slope_pct
        FROM calibration
        WHERE node_id IN (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})
        ORDER BY node_id, entity_id, time DESC`)) as unknown as CalRow[])
    : [];

  const phOkNodes = ids.length
    ? new Set(
        (
          (await db.execute(sql`
            SELECT n.id AS node_id FROM node n
            WHERE n.id IN (${sql.join(
              ids.map((i) => sql`${i}`),
              sql`, `,
            )})
              AND EXISTS (
                SELECT 1 FROM sample s
                WHERE s.node_id = n.id AND s.entity_id = 'ph' AND s.quality = 'ok' AND s.value IS NOT NULL
                  AND s.time > ${new Date(t - 30 * DAY).toISOString()}::timestamptz
                LIMIT 1
              )`)) as unknown as { node_id: string }[]
        ).map((r) => r.node_id),
      )
    : new Set<string>();

  for (const n of nodes) {
    const test = n.test;
    const nodeKey = (
      kind:
        | "node_offline"
        | "rack_node_silent"
        | "battery_low"
        | "stale_entity"
        | "level_fault"
        | "config_out_of_sync"
        | "calibration_due"
        | "probe_slope_low",
      metric: string | null = null,
    ) => ({
      scopeType: "node" as const,
      scopeId: n.id,
      kind,
      metric,
    });

    // Battery: from its own values, whatever the broker is doing.
    if (n.battery !== null) {
      if (n.battery <= BATTERY_LOW)
        await sync(nodeKey("battery_low"), { severity: "warning", value: n.battery, limit: BATTERY_LOW, test });
      else if (n.battery >= BATTERY_OK) await sync(nodeKey("battery_low"), null, { value: n.battery });
      else {
        const [o] = await db
          .select({ id: alert.id })
          .from(alert)
          .where(and(eq(alert.scopeId, n.id), eq(alert.kind, "battery_low"), isNull(alert.closedAt)));
        if (o) await db.update(alert).set({ value: n.battery }).where(eq(alert.id, o.id));
      }
    }

    // Calibration due (> 21 d) and probe_slope_low (< 85%) for bound pH probes.
    const nodeEntities = entities.filter((x) => x.node_id === n.id);
    const hasBoundPh = nodeEntities.some((x) => x.entity_id === "ph");
    if (hasBoundPh) {
      const phCal = latestCals.find((c) => c.node_id === n.id && c.entity_id === "ph");
      const calTimeMs = phCal ? ms(phCal.time) : null;
      // Only open calibration_due if the probe has a prior calibration OR at least one ok sample
      // (so fresh uncalibrated probes don't double-alert with `uncalibrated`).
      if (phCal || phOkNodes.has(n.id)) {
        const due = calTimeMs === null || t - calTimeMs > CALIBRATION_DUE_MS;
        await sync(
          nodeKey("calibration_due", "ph"),
          due ? { severity: "warning", value: null, limit: 21, test } : null,
          due ? { last_calibrated_at: phCal?.time ?? null } : {},
        );
      }
      if (phCal && phCal.slope_pct !== null) {
        const lowSlope = phCal.slope_pct < PROBE_SLOPE_MIN;
        await sync(
          nodeKey("probe_slope_low", "ph"),
          lowSlope ? { severity: "warning", value: phCal.slope_pct, limit: PROBE_SLOPE_MIN, test } : null,
          { slope_pct: phCal.slope_pct },
        );
      }
    }

    // Config sync check (rejected immediately; pending past grace on online mains or battery post-wake).
    const rejected = Array.isArray(n.cfg_rejected) && n.cfg_rejected.length > 0;
    const synced = n.cfg_rev !== null && n.cfg_reported_rev === n.cfg_rev && !rejected;
    const desiredMs = ms(n.cfg_desired_at);
    const heard = ms(n.last_seen_at);
    const pendingStuck =
      n.cfg_rev !== null &&
      n.cfg_reported_rev !== n.cfg_rev &&
      desiredMs !== null &&
      ((n.power === "usb" && n.conn === "online" && t - desiredMs > CONFIG_SYNC_GRACE_MS) ||
        (n.power === "battery" && n.conn === "asleep" && heard !== null && heard > desiredMs + 10_000));
    if (rejected || pendingStuck) {
      await sync(
        nodeKey("config_out_of_sync"),
        { severity: "warning", value: null, limit: null, test },
        rejected ? { rejected: n.cfg_rejected } : { rev: n.cfg_rev, reported_rev: n.cfg_reported_rev },
      );
    } else if (synced) {
      await sync(nodeKey("config_out_of_sync"), null, { rev: n.cfg_rev });
    }

    // A level sensor in fault: low water could be missed. Closing goes by the stored signals, so it needs no grace.
    const levelFaults: { entityId: string; since: Date }[] = [];
    for (const l of levels.filter((x) => x.nodeId === n.id)) {
      const signal = await levelSignal(db, n.id, l.entityId, now);
      if (signal.state === "ok") await sync(nodeKey("level_fault", l.entityId), null, { quality: "ok" });
      if (signal.state === "fault") levelFaults.push({ entityId: l.entityId, since: signal.since });
    }

    if (!ready) continue;
    const isBusMaster = n.role === "rack" || n.safety?.bus_role === "master";
    const isOff = offline(n, now);
    await sync(
      nodeKey("node_offline"),
      isOff ? { severity: isBusMaster ? "critical" : "warning", value: null, limit: null, test } : null,
      isOff ? { last_heard: n.last_seen_at } : {},
    );
    // WS-ALR-04: dead-man check for a bus master still marked online without an LWT for > 10 min.
    const masterSilent = isBusMaster && !isOff && n.conn === "online" && heard !== null && t - heard > RACK_SILENT_MS;
    await sync(
      nodeKey("rack_node_silent"),
      masterSilent ? { severity: "critical", value: Math.round((t - heard!) / MIN), limit: 10, test } : null,
      masterSilent ? { last_heard: n.last_seen_at } : {},
    );
    // Only while the node itself is there: an offline node has its own alert.
    const there = !isOff && (n.conn === "online" || n.conn === "asleep");
    // A sleeping node says it once per wake: it gets its next report to take a single bad read back.
    const faultHoldMs = LEVEL_FAULT_MS + (n.power === "battery" ? intervalMs(n) : 0);
    for (const f of levelFaults)
      if (there && t - f.since.getTime() >= faultHoldMs)
        await sync(
          nodeKey("level_fault", f.entityId),
          { severity: "warning", value: null, limit: null, test },
          { fault_since: f.since.toISOString() },
        );
    for (const e of nodeEntities) {
      const last = Math.max(ms(e.last) ?? 0, ms(e.valid_from) ?? 0, since ?? 0);
      // M5b §3.5: chemistry entities on mains nodes scale stale timeout with `chem_s`.
      const staleLimitMs =
        n.power === "usb" && CHEM_ENTITIES.has(e.entity_id) ? chemFreshWindowMs(n.chem_s) : 3 * intervalMs(n);
      const stale = there && heard !== null && t - last > staleLimitMs;
      await sync(
        nodeKey("stale_entity", e.entity_id),
        stale ? { severity: "warning", value: null, limit: null, test } : null,
        stale ? { last_value: e.last } : {},
      );
    }
  }
  // A node removed or detached, a sensor no longer bound: its alerts have nothing left to watch.
  const left = await db
    .select()
    .from(alert)
    .where(and(isNull(alert.closedAt), eq(alert.scopeType, "node"), inArray(alert.kind, NODE_KINDS)));
  for (const a of left) {
    const gone =
      !ids.includes(a.scopeId) ||
      (a.kind === "level_fault" && !levels.some((l) => l.nodeId === a.scopeId && l.entityId === a.metric)) ||
      (ENTITY_SCOPED_KINDS.has(a.kind) && !entities.some((e) => e.node_id === a.scopeId && e.entity_id === a.metric));
    if (gone)
      await sync({ scopeType: "node", scopeId: a.scopeId, kind: a.kind as "node_offline", metric: a.metric }, null, {
        gone: true,
      });
  }
  return out;
}

const NODE_KINDS = [
  "node_offline",
  "rack_node_silent",
  "battery_low",
  "stale_entity",
  "level_fault",
  "uncalibrated",
  "calibration_due",
  "probe_slope_low",
  "pen_mismatch",
  "config_out_of_sync",
];
const ENTITY_SCOPED_KINDS = new Set([
  "stale_entity",
  "uncalibrated",
  "calibration_due",
  "probe_slope_low",
  "pen_mismatch",
]);
