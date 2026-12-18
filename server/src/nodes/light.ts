import type { LightState, QuietHoursWindow } from "@rhizel/protocol";
import {
  type CareKind,
  type NodeLightConfig,
  PASSIVE_POT_TYPES,
  type PotType,
  potWaterKind,
  SETTINGS_DEFAULTS,
  type StatusLightQuiet,
  todayIn,
} from "@rhizel/shared";
import { and, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { record } from "../activity/record.js";
import { listTasks } from "../care/tasks.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import { alert, binding, node, reservoir, site, system, task } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { getSettings, timezoneFor } from "../settings/service.js";
import { publishConfig } from "./config.js";
import { sendCommand } from "./rpc.js";
import { type NodesRuntime, withHeldPublishes } from "./runtime.js";
import { watchedKinds } from "./watch.js";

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
  now = clockNow(),
  tz = "UTC",
  config?: Config,
): Promise<{ state: LightState; since: number | null }> {
  const [self] = await db
    .select({ rackId: node.rackId, safety: node.safety, power: node.power })
    .from(node)
    .where(eq(node.id, nodeId));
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

  // M5c §3.2 #9: rack-wide safety states (TRIPPED/SAFE_HOLD -> critical, MAINT/TEST -> warn).
  let safetyCritSince: number | null = null;
  let safetyWarnSince: number | null = null;
  const checkSafety = (s: typeof node.$inferSelect.safety) => {
    if (!s) return;
    if (s.state === "TRIPPED" || s.state === "SAFE_HOLD") {
      const ts = s.since ?? Math.floor(now.getTime() / 1000);
      safetyCritSince = safetyCritSince === null ? ts : Math.min(safetyCritSince, ts);
    } else if (s.state === "MAINT" || s.state === "TEST") {
      const ts = s.since ?? Math.floor(now.getTime() / 1000);
      safetyWarnSince = safetyWarnSince === null ? ts : Math.min(safetyWarnSince, ts);
    }
  };
  checkSafety(self?.safety ?? null);
  if (self?.rackId) {
    const peers = await db
      .select({ safety: node.safety })
      .from(node)
      .where(and(eq(node.rackId, self.rackId), ne(node.status, "removed")));
    for (const p of peers) checkSafety(p.safety);
  }

  const scopeConds = [and(eq(alert.scopeType, "node"), eq(alert.scopeId, nodeId))];
  if (self?.rackId) scopeConds.push(and(eq(alert.scopeType, "rack"), eq(alert.scopeId, self.rackId)));
  if (systemIds.size > 0) scopeConds.push(and(eq(alert.scopeType, "system"), inArray(alert.scopeId, [...systemIds])));
  if (reservoirIds.size > 0)
    scopeConds.push(and(eq(alert.scopeType, "reservoir"), inArray(alert.scopeId, [...reservoirIds])));

  const openAlerts = await db
    .select({ severity: alert.severity, openedAt: alert.openedAt })
    .from(alert)
    .where(and(isNull(alert.closedAt), or(...scopeConds)));

  const crits = openAlerts.filter((a) => a.severity === "critical");
  if (crits.length > 0 || safetyCritSince !== null) {
    const alertMin = crits.length > 0 ? Math.floor(Math.min(...crits.map((a) => a.openedAt.getTime())) / 1000) : null;
    const since =
      alertMin !== null && safetyCritSince !== null
        ? Math.min(alertMin, safetyCritSince)
        : (alertMin ?? safetyCritSince);
    return { state: "critical", since };
  }
  const warns = openAlerts.filter((a) => a.severity === "warning");
  if (warns.length > 0 || safetyWarnSince !== null) {
    const alertMin = warns.length > 0 ? Math.floor(Math.min(...warns.map((a) => a.openedAt.getTime())) / 1000) : null;
    const since =
      alertMin !== null && safetyWarnSince !== null
        ? Math.min(alertMin, safetyWarnSince)
        : (alertMin ?? safetyWarnSince);
    return { state: "warn", since };
  }

  // A battery node on a passive pot (MG design, contract change 3): only what is due counts.
  if (self?.power === "battery" && systemIds.size > 0) {
    const pots = await db
      .select({ id: system.id, type: system.type })
      .from(system)
      .where(and(inArray(system.id, [...systemIds]), inArray(system.type, [...PASSIVE_POT_TYPES])));
    if (pots.length > 0) return potAttention(db, pots, now, tz, config);
  }

  if (systemIds.size > 0) {
    const today = todayIn(tz, now);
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

/**
 * The node's light as its page shows it: in the grower's timezone and with the care-rule fallback, the same as the
 * wake reply and LightSync send the node.
 */
export async function nodeAttention(
  db: Executor,
  config: Config,
  nodeId: string,
  now = clockNow(),
): Promise<{ state: LightState; since: number | null }> {
  return computeNodeAttention(db, nodeId, now, await timezoneFor(db, config), config);
}

/** The care kinds a pot node's button and readings deal with: the ones that make a pot's light attention. */
const POT_ATTENTION_KINDS: readonly CareKind[] = ["water", "top_up", "fertilize", "mist", "check"];

/**
 * Attention on a pot node: an open reading task due today or earlier, or, while the node doesn't watch the pot's
 * water kind (fallback), a due interval task of the pot's kinds. Not-yet-due reading tasks and one-off reminders
 * don't count. Only a status colour: it never gates water.
 */
async function potAttention(
  db: Executor,
  pots: { id: string; type: string }[],
  now: Date,
  tz: string,
  config?: Config,
): Promise<{ state: LightState; since: number | null }> {
  const today = todayIn(tz, now);
  const ids = pots.map((p) => p.id);
  const reading = await db
    .select({ createdAt: task.createdAt })
    .from(task)
    .where(
      and(
        eq(task.state, "open"),
        eq(task.scopeType, "system"),
        inArray(task.scopeId, ids),
        eq(task.source, "reading"),
        lte(task.due, today),
      ),
    );
  if (reading.length > 0)
    return { state: "attention", since: Math.floor(Math.min(...reading.map((t) => t.createdAt.getTime())) / 1000) };
  if (!config) return { state: "ok", since: null };
  const watched = await watchedKinds(db, now);
  const fallback = new Set(
    pots.filter((p) => !watched.get(p.id)?.has(potWaterKind(p.type as PotType))).map((p) => p.id),
  );
  if (fallback.size === 0) return { state: "ok", since: null };
  const due = (await listTasks(db, config, { days: 0, now })).filter(
    (t) =>
      t.source === "rule" &&
      t.scope.type === "system" &&
      fallback.has(t.scope.id) &&
      POT_ATTENTION_KINDS.includes(t.kind) &&
      t.due <= today,
  );
  return due.length > 0 ? { state: "attention", since: null } : { state: "ok", since: null };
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
  private chains = new Map<string, Promise<void>>();

  private enqueue(nodeId: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.chains.get(nodeId) ?? Promise.resolve();
    const next = prev.then(fn, fn).finally(() => {
      if (this.chains.get(nodeId) === next) this.chains.delete(nodeId);
    });
    this.chains.set(nodeId, next);
    return next;
  }

  async syncNode(
    db: Db,
    config: Config,
    rt: NodesRuntime | null,
    nodeId: string,
    opts: { force?: boolean } = {},
  ): Promise<LightState | null> {
    if (!rt?.client.connected) return null;
    let out: LightState | null = null;
    await this.enqueue(nodeId, async () => {
      const [n] = await db
        .select({ id: node.id, status: node.status, power: node.power, conn: node.conn })
        .from(node)
        .where(eq(node.id, nodeId));
      if (!n || n.status === "removed" || n.power !== "usb" || n.conn !== "online") return;

      const settings = await getSettings(db, config);
      const { state, since } = await computeNodeAttention(db, nodeId, clockNow(), settings.timezone, config);
      out = state;
      if (!opts.force && this.lastSent.get(nodeId) === state) return;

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
    });
    return out;
  }

  async syncSystems(db: Db, config: Config, rt: NodesRuntime | null, systemIds: string[]): Promise<void> {
    if (!rt?.client.connected || systemIds.length === 0) return;
    const nodeIds = await nodesForSystems(db, systemIds);
    for (const id of nodeIds) await this.syncNode(db, config, rt, id);
  }

  async syncRack(db: Db, config: Config, rt: NodesRuntime | null, rackId: string): Promise<void> {
    if (!rt?.client.connected) return;
    const rows = await db
      .select({ id: node.id })
      .from(node)
      .where(and(eq(node.rackId, rackId), ne(node.status, "removed")));
    for (const r of rows) await this.syncNode(db, config, rt, r.id);
  }

  /** Syncs LEDs for all online mains nodes affected by an alert. */
  async syncAlertScope(
    db: Db,
    config: Config,
    rt: NodesRuntime | null,
    alertId: string,
    systemIds: string[],
  ): Promise<void> {
    if (!rt?.client.connected) return;
    const [a] = await db
      .select({ scopeType: alert.scopeType, scopeId: alert.scopeId })
      .from(alert)
      .where(eq(alert.id, alertId));
    if (a?.scopeType === "rack") {
      await this.syncRack(db, config, rt, a.scopeId);
    }
    if (systemIds.length > 0) {
      await this.syncSystems(db, config, rt, systemIds);
    } else if (a?.scopeType === "node" && a.scopeId !== "broker") {
      await this.syncNode(db, config, rt, a.scopeId);
    }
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
      await withHeldPublishes(db, rt, (tx, held) =>
        publishConfig(tx, held, b.id, settings.timezone, { attentionAck: ackTs }),
      ).catch(() => {});
    }
  }

  /** Subscribes to the in-process event bus so LEDs & battery attention_ack stay in sync after commits. */
  attach(bus: EventBus, deps: { db: Db; config: Config; getRuntime: () => NodesRuntime | null }): () => void {
    return bus.on((e) => {
      const rt = deps.getRuntime();
      if (!rt) return;
      if (e.type === "node" && e.conn === "online") {
        void this.syncNode(deps.db, deps.config, rt, e.nodeId, { force: true }).catch(() => {});
      } else if (e.type === "safety") {
        if (e.rackId) void this.syncRack(deps.db, deps.config, rt, e.rackId).catch(() => {});
        else void this.syncNode(deps.db, deps.config, rt, e.nodeId).catch(() => {});
      } else if (e.type === "live" && e.event.type === "alert") {
        void this.syncAlertScope(deps.db, deps.config, rt, e.event.id, e.event.system_ids).catch(() => {});
      } else if (e.type === "live" && e.event.type === "task") {
        void this.syncSystems(deps.db, deps.config, rt, [e.event.system_id]).catch(() => {});
        if (e.event.change === "closed") {
          void this.ackBatteryForSystem(deps.db, deps.config, rt, e.event.system_id).catch(() => {});
        }
      }
    });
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
