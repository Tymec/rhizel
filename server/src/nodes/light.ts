import type { LightState, QuietHoursWindow } from "@rhizel/protocol";
import { type NodeLightConfig, SETTINGS_DEFAULTS, type StatusLightQuiet } from "@rhizel/shared";
import { and, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { record } from "../activity/record.js";
import { type CareLogged, careListeners } from "../care/events.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { alert, binding, node, reservoir, site, task } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { getSettings } from "../settings/service.js";
import { publishConfig } from "./config.js";
import { sendCommand } from "./rpc.js";
import type { NodesRuntime } from "./runtime.js";

/** Resolves effective quiet hours for a node from global settings + per-node override. */
export function resolveQuietHours(
  globalQuiet: StatusLightQuiet,
  nodeCfg?: NodeLightConfig | null,
): QuietHoursWindow | null {
  if (nodeCfg?.quiet_mode === "off") return null;
  if (nodeCfg?.quiet_mode === "custom" && nodeCfg.quiet_from && nodeCfg.quiet_to) {
    return { from: nodeCfg.quiet_from, to: nodeCfg.quiet_to };
  }
  return globalQuiet.enabled ? { from: globalQuiet.from, to: globalQuiet.to } : null;
}

/**
 * Computes the current attention state for a node from open alerts on the node or its bound
 * systems/reservoirs, plus open due/overdue tasks on its bound systems (M5b design §3.4).
 * Precedence: critical > warn > attention > ok.
 */
export async function computeNodeAttention(
  db: Executor,
  nodeId: string,
  now = new Date(),
): Promise<{ state: LightState; since: number | null }> {
  const openBindings = await db
    .select({ targetType: binding.targetType, targetId: binding.targetId })
    .from(binding)
    .where(and(eq(binding.nodeId, nodeId), isNull(binding.validTo)));

  const systemIds = new Set<string>();
  const reservoirIds = new Set<string>();
  for (const b of openBindings) {
    if (b.targetType === "system") systemIds.add(b.targetId);
    else if (b.targetType === "reservoir") reservoirIds.add(b.targetId);
  }
  if (reservoirIds.size > 0) {
    const resIds = [...reservoirIds];
    const owned = await db
      .select({ systemId: reservoir.systemId })
      .from(reservoir)
      .where(inArray(reservoir.id, resIds));
    for (const r of owned) if (r.systemId) systemIds.add(r.systemId);
    const shared = await db
      .select({ systemId: site.systemId })
      .from(site)
      .where(and(inArray(site.reservoirId, resIds), eq(site.status, "active")));
    for (const s of shared) systemIds.add(s.systemId);
  }

  const scopeConds = [and(eq(alert.scopeType, "node"), eq(alert.scopeId, nodeId))];
  if (systemIds.size > 0) scopeConds.push(and(eq(alert.scopeType, "system"), inArray(alert.scopeId, [...systemIds])));
  if (reservoirIds.size > 0)
    scopeConds.push(and(eq(alert.scopeType, "reservoir"), inArray(alert.scopeId, [...reservoirIds])));

  const openAlerts = await db
    .select({ severity: alert.severity, openedAt: alert.openedAt })
    .from(alert)
    .where(and(isNull(alert.closedAt), or(...scopeConds)));

  const crits = openAlerts.filter((a) => a.severity === "critical");
  if (crits.length > 0) {
    const minMs = Math.min(...crits.map((a) => a.openedAt.getTime()));
    return { state: "critical", since: Math.floor(minMs / 1000) };
  }
  const warns = openAlerts.filter((a) => a.severity === "warning");
  if (warns.length > 0) {
    const minMs = Math.min(...warns.map((a) => a.openedAt.getTime()));
    return { state: "warn", since: Math.floor(minMs / 1000) };
  }

  if (systemIds.size > 0) {
    const today = now.toISOString().slice(0, 10);
    const dueTasks = await db
      .select({ createdAt: task.createdAt })
      .from(task)
      .where(
        and(
          eq(task.state, "open"),
          eq(task.scopeType, "system"),
          inArray(task.scopeId, [...systemIds]),
          or(eq(task.source, "reading"), lte(task.due, today)),
        ),
      );
    if (dueTasks.length > 0) {
      const minMs = Math.min(...dueTasks.map((t) => t.createdAt.getTime()));
      return { state: "attention", since: Math.floor(minMs / 1000) };
    }
  }

  return { state: "ok", since: null };
}

/** Finds all non-removed node ids currently bound to any of the given systems (directly or via reservoir). */
async function nodesForSystems(db: Executor, systemIds: string[]): Promise<string[]> {
  if (systemIds.length === 0) return [];
  const rows = (await db.execute(sql`
    SELECT DISTINCT b.node_id FROM binding b
    JOIN node n ON n.id = b.node_id AND n.status <> 'removed'
    LEFT JOIN reservoir r ON b.target_type = 'reservoir' AND r.id = b.target_id
    WHERE b.valid_to IS NULL AND (
      (b.target_type = 'system' AND b.target_id IN (${sql.join(
        systemIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}))
      OR (b.target_type = 'reservoir' AND (
        r.system_id IN (${sql.join(
          systemIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
        OR b.target_id IN (SELECT reservoir_id FROM site WHERE system_id IN (${sql.join(
          systemIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}) AND status = 'active' AND reservoir_id IS NOT NULL)
      ))
    )
  `)) as unknown as { node_id: string }[];
  return rows.map((r) => r.node_id);
}

/**
 * Tracks last-sent LED attention state per online mains node and pushes `cmd: "set_attention"`
 * when alerts/tasks change or a node comes online — without bumping `config.rev` (M5b §3.4).
 */
export class LightSync {
  private lastSent = new Map<string, LightState>();

  async syncNode(
    db: Db,
    config: Config,
    rt: NodesRuntime | null,
    nodeId: string,
    opts: { force?: boolean } = {},
  ): Promise<LightState | null> {
    if (!rt?.client.connected) return null;
    const [n] = await db
      .select({ id: node.id, status: node.status, power: node.power, conn: node.conn })
      .from(node)
      .where(eq(node.id, nodeId));
    if (!n || n.status === "removed" || n.power !== "usb" || n.conn !== "online") return null;

    const { state, since } = await computeNodeAttention(db, nodeId);
    if (!opts.force && this.lastSent.get(nodeId) === state) return state;

    const settings = await getSettings(db, config);
    const colors = settings.status_light_colors ?? SETTINGS_DEFAULTS.status_light_colors;
    const color = colors[state];
    await rt.rpc
      .send(
        rt,
        db,
        nodeId,
        "set_attention",
        { state, color, ...(since !== null && { since }) },
        { skipConnCheck: true, timeoutMs: 5_000 },
      )
      .then(() => {
        this.lastSent.set(nodeId, state);
      })
      .catch(() => {});
    return state;
  }

  async syncSystems(db: Db, config: Config, rt: NodesRuntime | null, systemIds: string[]): Promise<void> {
    if (!rt?.client.connected || systemIds.length === 0) return;
    const nodeIds = await nodesForSystems(db, systemIds);
    for (const id of nodeIds) await this.syncNode(db, config, rt, id);
  }

  /** Battery nodes (`FW-PWR-03`): bump `attention_ack` in retained `config/desired` when a care task closes. */
  async ackBatteryForSystem(db: Db, config: Config, rt: NodesRuntime | null, systemId: string): Promise<void> {
    if (!rt?.client.connected) return;
    const nodeIds = await nodesForSystems(db, [systemId]);
    if (nodeIds.length === 0) return;
    const batteryNodes = await db
      .select({ id: node.id })
      .from(node)
      .where(and(inArray(node.id, nodeIds), eq(node.power, "battery"), ne(node.status, "removed")));
    if (batteryNodes.length === 0) return;
    const settings = await getSettings(db, config);
    const ackTs = Math.floor(Date.now() / 1000);
    for (const b of batteryNodes) {
      await publishConfig(db, rt, b.id, settings.timezone, { attentionAck: ackTs }).catch(() => {});
    }
  }

  /** Subscribes to the in-process event bus and care logs so LEDs & battery attention_ack stay in sync. */
  attach(bus: EventBus, deps: { db: Db; config: Config; getRuntime: () => NodesRuntime | null }): () => void {
    const offBus = bus.on((e) => {
      const rt = deps.getRuntime();
      if (!rt) return;
      if (e.type === "node" && e.conn === "online") {
        void this.syncNode(deps.db, deps.config, rt, e.nodeId, { force: true });
      } else if (e.type === "live" && e.event.type === "alert") {
        const { system_ids } = e.event;
        if (system_ids.length > 0) void this.syncSystems(deps.db, deps.config, rt, system_ids);
      } else if (e.type === "live" && e.event.type === "task") {
        void this.syncSystems(deps.db, deps.config, rt, [e.event.system_id]);
        if (e.event.change === "closed") {
          void this.ackBatteryForSystem(deps.db, deps.config, rt, e.event.system_id);
        }
      }
    });
    const onCare = (e: CareLogged) => {
      if (e.scope.type !== "system") return;
      queueMicrotask(() => {
        const rt = deps.getRuntime();
        if (!rt) return;
        void this.syncSystems(deps.db, deps.config, rt, [e.scope.id]);
        void this.ackBatteryForSystem(deps.db, deps.config, rt, e.scope.id);
      });
    };
    careListeners.add(onCare);
    return () => {
      offBus();
      careListeners.delete(onCare);
    };
  }
}

export async function identifyNode(db: Db, rt: NodesRuntime, nodeId: string, seconds = 10) {
  const data = await sendCommand(rt, db, nodeId, "identify", { seconds });
  const [n] = await db.select({ id: node.id, name: node.name }).from(node).where(eq(node.id, nodeId));
  await db.transaction((tx) =>
    record(tx, {
      action: "node.identify",
      target: { type: "node", id: nodeId, label: n?.name ?? nodeId },
      data: { seconds },
    }),
  );
  return { ok: true, data };
}

export async function testNodeLight(
  db: Db,
  config: Config,
  rt: NodesRuntime,
  nodeId: string,
  state: LightState,
  seconds = 5,
) {
  const settings = await getSettings(db, config);
  const colors = settings.status_light_colors ?? SETTINGS_DEFAULTS.status_light_colors;
  const color = colors[state];
  const data = await sendCommand(rt, db, nodeId, "test_light", { state, color, seconds });
  const [n] = await db.select({ id: node.id, name: node.name }).from(node).where(eq(node.id, nodeId));
  await db.transaction((tx) =>
    record(tx, {
      action: "node.test_light",
      target: { type: "node", id: nodeId, label: n?.name ?? nodeId },
      data: { state, color, seconds },
    }),
  );
  return { ok: true, state, color, data };
}
