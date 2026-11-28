import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { SENSOR_CHECK, withActor } from "../activity/context.js";
import type { Executor } from "../db/client.js";
import { alert } from "../db/schema.js";
import { type AlertChange, type AlertKey, type AlertRow, type AlertWant, syncAlert } from "./alerts.js";

/** What the health check knows about the server's own connection (M5a design §2). */
export type HealthState = {
  startedAt: Date;
  /** Since when the broker has been reachable; null while it's down or before it ever was. */
  brokerUpSince: Date | null;
  /** Since when it hasn't been; null while it's up. */
  brokerDownSince: Date | null;
};

const MIN = 60_000;
/** After a server start or a broker reconnect, nodes get this long to report before anything opens. */
const GRACE_MS = 5 * MIN;
const BROKER_DOWN_MS = 5 * MIN;
const MAINS_OFFLINE_MS = 5 * MIN;
const MAINS_INTERVAL_S = 60;
const BATTERY_REPORT_S = 10_800;
const BATTERY_LOW = 20;
const BATTERY_OK = 25;

type Change = { alert: AlertRow; change: AlertChange };

type NodeRow = {
  id: string;
  power: "usb" | "battery";
  conn: string;
  conn_at: string | null;
  last_seen_at: string | null;
  report_s: number | null;
  simulated: boolean;
  battery: number | null;
};
type EntityRow = { node_id: string; entity_id: string; last: string | null; valid_from: string };

const ms = (s: string | null) => (s ? new Date(s).getTime() : null);
const intervalMs = (n: Pick<NodeRow, "power" | "report_s">) =>
  1000 * (n.power === "battery" ? (n.report_s ?? BATTERY_REPORT_S) : MAINS_INTERVAL_S);

function offline(n: NodeRow, now: number): boolean {
  if (n.power === "battery") {
    const seen = ms(n.last_seen_at);
    return seen === null || now - seen > 2 * intervalMs(n) + 5 * MIN;
  }
  if (n.conn === "online" || n.conn === "asleep") return false;
  const since = ms(n.conn_at) ?? ms(n.last_seen_at);
  return since === null || now - since > MAINS_OFFLINE_MS;
}

/**
 * Node health, swept every minute: the broker, nodes offline, batteries low, bound sensors gone quiet. While the
 * broker is down only `broker_down` stands (one alert, not one per node); per-node checks wait 5 minutes after a
 * server start and after the broker comes back, so a restart doesn't flood.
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
    SELECT n.id, n.power, n.conn, n.conn_at, n.last_seen_at, n.report_s, n.simulated,
      (SELECT s.value FROM entity e JOIN sample s ON s.node_id = e.node_id AND s.entity_id = e.entity_id
       WHERE e.node_id = n.id AND e.class = 'battery' AND s.value IS NOT NULL ORDER BY s.time DESC LIMIT 1) AS battery
    FROM node n WHERE n.status = 'attached' AND n.removed_at IS NULL`)) as unknown as NodeRow[];
  const ids = nodes.map((n) => n.id);

  // Broker down (or never up yet): per-node connection checks can't know anything. Close what's open, open nothing.
  const since = state.brokerUpSince ? Math.max(state.startedAt.getTime(), state.brokerUpSince.getTime()) : null;
  const ready = !state.brokerDownSince && since !== null && t - since >= GRACE_MS;
  if (!ready) {
    if (state.brokerDownSince || since === null) {
      const open = await db
        .select()
        .from(alert)
        .where(and(isNull(alert.closedAt), inArray(alert.kind, ["node_offline", "stale_entity"])));
      for (const a of open)
        await sync({ scopeType: "node", scopeId: a.scopeId, kind: a.kind as "node_offline", metric: a.metric }, null, {
          broker_down: true,
        });
    }
  }

  const entities = ids.length
    ? ((await db.execute(sql`
        SELECT b.node_id, b.entity_id, b.valid_from,
          (SELECT max(s.time) FROM sample s WHERE s.node_id = b.node_id AND s.entity_id = b.entity_id) AS last
        FROM binding b JOIN entity e ON e.node_id = b.node_id AND e.entity_id = b.entity_id
        WHERE b.valid_to IS NULL AND e.kind = 'sensor' AND e.gone_at IS NULL
          AND b.node_id IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`)) as unknown as EntityRow[])
    : [];

  for (const n of nodes) {
    const test = n.simulated;
    const node = (kind: "node_offline" | "battery_low" | "stale_entity", metric: string | null = null) => ({
      scopeType: "node" as const,
      scopeId: n.id,
      kind,
      metric,
    });
    // Battery: from its own values, whatever the broker is doing.
    if (n.battery !== null) {
      if (n.battery <= BATTERY_LOW)
        await sync(node("battery_low"), { severity: "warning", value: n.battery, limit: BATTERY_LOW, test });
      else if (n.battery >= BATTERY_OK) await sync(node("battery_low"), null, { value: n.battery });
      else {
        // Between the two: an open alert updates its value; nothing new opens.
        const [o] = await db
          .select({ id: alert.id })
          .from(alert)
          .where(and(eq(alert.scopeId, n.id), eq(alert.kind, "battery_low"), isNull(alert.closedAt)));
        if (o) await db.update(alert).set({ value: n.battery }).where(eq(alert.id, o.id));
      }
    }
    if (!ready) continue;
    const isOff = offline(n, t);
    const heard = ms(n.last_seen_at);
    await sync(
      node("node_offline"),
      isOff ? { severity: "warning", value: null, limit: null, test } : null,
      isOff ? { last_heard: n.last_seen_at } : {},
    );
    for (const e of entities.filter((x) => x.node_id === n.id)) {
      const last = Math.max(ms(e.last) ?? 0, ms(e.valid_from) ?? 0, since ?? 0);
      // Only while the node itself is there: an offline node has its own alert.
      const there = !isOff && (n.conn === "online" || n.conn === "asleep");
      const stale = there && heard !== null && t - last > 3 * intervalMs(n);
      await sync(
        node("stale_entity", e.entity_id),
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
      (a.kind === "stale_entity" && !entities.some((e) => e.node_id === a.scopeId && e.entity_id === a.metric));
    if (gone)
      await sync({ scopeType: "node", scopeId: a.scopeId, kind: a.kind as "node_offline", metric: a.metric }, null, {
        gone: true,
      });
  }
  return out;
}

const NODE_KINDS = ["node_offline", "battery_low", "stale_entity"];
