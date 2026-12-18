import { isRiskyEntity } from "@rhizel/protocol";
import {
  type BindingTargetType,
  type CalibrationView,
  type EntityView,
  type Liveness,
  type NodeListItem,
  type NodeStatus,
  type NodeView,
  PASSIVE_POT_TYPES,
  type PotType,
  SETTINGS_DEFAULTS,
  type StatusLightQuiet,
  type WatchView,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Executor } from "../db/client.js";
import {
  binding,
  calibration,
  entity,
  node,
  nodeConfig,
  nodeEvent,
  rack,
  reservoir,
  setting,
  system,
} from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { nodeAttention, resolveQuietHours } from "./light.js";
import { liveness } from "./liveness.js";
import { potNodeView } from "./potView.js";
import { potWatch } from "./watch.js";

type NodeRow = typeof node.$inferSelect;

/** The system each node is attached to now (through its open system/reservoir bindings). */
export async function attachedSystems(
  db: Executor,
  ids: string[],
): Promise<Map<string, { id: string; name: string; type: string }>> {
  if (!ids.length) return new Map();
  const rows = await db
    .selectDistinct({ nodeId: binding.nodeId, id: system.id, name: system.name, type: system.type })
    .from(binding)
    .leftJoin(reservoir, and(eq(binding.targetType, "reservoir"), eq(reservoir.id, binding.targetId)))
    .innerJoin(
      system,
      sql`${system.id} = case when ${binding.targetType} = 'reservoir' then ${reservoir.systemId} when ${binding.targetType} = 'system' then ${binding.targetId} else null end`,
    )
    .where(and(inArray(binding.nodeId, ids), isNull(binding.validTo)));
  // A node that reads several systems shows its own pot (a passive pot first, then the lowest id), never by chance.
  const isPot = (type: string) => PASSIVE_POT_TYPES.some((t) => t === type);
  const out = new Map<string, { id: string; name: string; type: string }>();
  for (const r of rows) {
    const had = out.get(r.nodeId);
    const better =
      !had || (isPot(r.type) && !isPot(had.type)) || (isPot(r.type) === isPot(had.type) && r.id < had.id);
    if (better) out.set(r.nodeId, { id: r.id, name: r.name, type: r.type });
  }
  return out;
}

/** Nodes with status='attached' that have at least one live (non-gone) entity with no open binding. */
async function unboundNodes(db: Executor, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = (await db.execute(sql`
    SELECT DISTINCT e.node_id FROM entity e
    JOIN node n ON n.id = e.node_id AND n.status = 'attached'
    LEFT JOIN binding b ON b.node_id = e.node_id AND b.entity_id = e.entity_id AND b.valid_to IS NULL
    WHERE e.node_id IN ${ids} AND e.gone_at IS NULL AND b.id IS NULL`)) as unknown as { node_id: string }[];
  return new Set(rows.map((r) => r.node_id));
}

/** Latest battery sample per node: % and volts. */
async function batteries(db: Executor, ids: string[]) {
  if (!ids.length) return new Map<string, { pct: number | null; volts: number | null }>();
  const rows = (await db.execute(sql`
    SELECT DISTINCT ON (s.node_id) s.node_id, s.value, s.data
    FROM sample s JOIN entity e ON e.node_id = s.node_id AND e.entity_id = s.entity_id
    WHERE e.class = 'battery' AND s.node_id IN ${ids}
    ORDER BY s.node_id, s.time DESC`)) as unknown as {
    node_id: string;
    value: number | null;
    data: { volts?: number } | null;
  }[];
  return new Map(rows.map((r) => [r.node_id, { pct: r.value, volts: r.data?.volts ?? null }]));
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

function item(
  r: NodeRow,
  sys: { id: string; name: string; type: string } | undefined,
  bat: { pct: number | null } | undefined,
  missing: Set<string>,
  hasUnbound: boolean,
  now: Date,
): NodeListItem {
  const live: Liveness = liveness(
    {
      power: r.power as "usb" | "battery",
      conn: r.conn as "online",
      connAt: r.connAt,
      nextWakeAt: r.nextWakeAt,
      lastSeenAt: r.lastSeenAt,
      reportS: r.reportS,
    },
    now,
  );
  return {
    id: r.id,
    name: r.name,
    aliases: r.aliases,
    role: r.role,
    simulated: r.simulated,
    status: r.status as NodeStatus,
    liveness: live,
    last_seen_at: iso(r.lastSeenAt),
    next_wake_at: iso(r.nextWakeAt),
    battery_pct: bat?.pct ?? null,
    system: sys ? { id: sys.id, name: sys.name } : null,
    // A battery node on a passive pot: what kind of pot, for the list.
    ...(r.power === "battery" &&
      sys &&
      PASSIVE_POT_TYPES.some((t) => t === sys.type) && { pot_type: sys.type as PotType }),
    login_missing: missing.has(r.id),
    rack_id: r.rackId ?? null,
    has_unbound: hasUnbound,
  };
}

export async function listNodes(
  db: Executor,
  missing: Set<string>,
  now: Date,
  opts: { removed?: boolean } = {},
): Promise<NodeListItem[]> {
  const rows = await db
    .select()
    .from(node)
    .where(opts.removed ? undefined : sql`${node.status} <> 'removed'`)
    .orderBy(node.createdAt);
  const ids = rows.map((r) => r.id);
  const [systems, bats, unbound] = await Promise.all([
    attachedSystems(db, ids),
    batteries(db, ids),
    unboundNodes(db, ids),
  ]);
  return rows.map((r) => item(r, systems.get(r.id), bats.get(r.id), missing, unbound.has(r.id), now));
}

/** Several nodes' full views, with the pots' watch state worked out once for all of them. */
export async function getNodes(
  db: Executor,
  config: Config,
  missing: Set<string>,
  ids: string[],
  now: Date,
): Promise<NodeView[]> {
  const watches = await potWatch(db, now);
  return Promise.all(ids.map((id) => getNode(db, config, missing, id, now, watches)));
}

export async function getNode(
  db: Executor,
  config: Config,
  missing: Set<string>,
  id: string,
  now: Date,
  watches?: Map<string, WatchView>,
): Promise<NodeView> {
  const [r] = await db.select().from(node).where(eq(node.id, id));
  if (!r) throw new NotFoundError("No such node");
  const [systems, bats, ents, openBindings, latest, day, [cfg], events, cals, [quietSetting], [rk], attention] =
    await Promise.all([
      attachedSystems(db, [id]),
      batteries(db, [id]),
      db.select().from(entity).where(eq(entity.nodeId, id)).orderBy(entity.firstSeenAt, entity.entityId),
      db
        .select()
        .from(binding)
        .where(and(eq(binding.nodeId, id), isNull(binding.validTo))),
      db.execute(sql`SELECT DISTINCT ON (entity_id) entity_id, value, quality, time FROM sample
                     WHERE node_id = ${id} ORDER BY entity_id, time DESC`) as unknown as Promise<
        { entity_id: string; value: number | null; quality: string; time: string }[]
      >,
      db.execute(sql`SELECT entity_id, min(value) AS min, avg(value) AS avg, max(value) AS max FROM sample
                     WHERE node_id = ${id} AND time > ${new Date(now.getTime() - 86_400_000).toISOString()}::timestamptz AND value IS NOT NULL
                     GROUP BY entity_id`) as unknown as Promise<
        { entity_id: string; min: number; avg: number; max: number }[]
      >,
      db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, id)),
      db.select().from(nodeEvent).where(eq(nodeEvent.nodeId, id)).orderBy(desc(nodeEvent.time)).limit(20),
      db.select().from(calibration).where(eq(calibration.nodeId, id)).orderBy(desc(calibration.time)).limit(20),
      db.select().from(setting).where(eq(setting.key, "status_light_quiet")),
      r.rackId ? db.select({ name: rack.name }).from(rack).where(eq(rack.id, r.rackId)) : Promise.resolve([]),
      nodeAttention(db, config, id, now),
    ]);

  // Resolve human-readable target names for open bindings.
  const sysIds = [...new Set(openBindings.filter((b) => b.targetType === "system").map((b) => b.targetId))];
  const resIds = [...new Set(openBindings.filter((b) => b.targetType === "reservoir").map((b) => b.targetId))];
  const rackIds = [...new Set(openBindings.filter((b) => b.targetType === "rack").map((b) => b.targetId))];
  const [sysRows, resRows, rackRows] = await Promise.all([
    sysIds.length ? db.select({ id: system.id, name: system.name }).from(system).where(inArray(system.id, sysIds)) : [],
    resIds.length
      ? db
          .select({ id: reservoir.id, name: reservoir.name, sysName: system.name })
          .from(reservoir)
          .leftJoin(system, eq(system.id, reservoir.systemId))
          .where(inArray(reservoir.id, resIds))
      : [],
    rackIds.length ? db.select({ id: rack.id, name: rack.name }).from(rack).where(inArray(rack.id, rackIds)) : [],
  ]);
  const targetNames = new Map<string, string>();
  for (const s of sysRows) targetNames.set(`system:${s.id}`, s.name);
  for (const x of resRows) targetNames.set(`reservoir:${x.id}`, x.sysName ?? x.name ?? "Reservoir");
  for (const x of rackRows) targetNames.set(`rack:${x.id}`, x.name);

  const openByEntity = new Map(openBindings.map((b) => [b.entityId, b]));
  const latestCalByEntity = new Map<string, (typeof cals)[number]>();
  for (const c of cals) if (!latestCalByEntity.has(c.entityId)) latestCalByEntity.set(c.entityId, c);

  const round = (v: number) => Math.round(Number(v) * 100) / 100;
  const entities: EntityView[] = ents.map((e) => {
    const last = latest.find((x) => x.entity_id === e.entityId);
    const binary = e.kind === "binary_sensor";
    const d = binary ? undefined : day.find((x) => x.entity_id === e.entityId);
    const ob = openByEntity.get(e.entityId);
    const lc = latestCalByEntity.get(e.entityId);
    return {
      id: e.entityId,
      kind: e.kind,
      class: e.class,
      unit: e.unit,
      bound: Boolean(ob),
      binding: ob
        ? {
            target_type: ob.targetType as BindingTargetType,
            target_id: ob.targetId,
            target_name: targetNames.get(`${ob.targetType}:${ob.targetId}`) ?? null,
            role: ob.role,
            verified_at: iso(ob.verifiedAt),
          }
        : null,
      calibration: lc
        ? {
            time: lc.time.toISOString(),
            slope_pct: lc.slopePct ?? null,
            offset_mv: lc.offsetMv ?? null,
            k_factor: lc.kFactor ?? null,
          }
        : null,
      value: last?.value == null ? null : binary ? last.value === 1 : last.value,
      quality: last?.quality ?? null,
      time: last ? new Date(last.time).toISOString() : null,
      day: d ? { min: round(d.min), avg: round(d.avg), max: round(d.max) } : null,
      gone: e.goneAt !== null,
    };
  });

  const hasUnbound = r.status === "attached" && entities.some((e) => !e.gone && !e.bound);
  const globalQuiet = (quietSetting?.value as StatusLightQuiet | undefined) ?? SETTINGS_DEFAULTS.status_light_quiet;
  const calibrationsView: CalibrationView[] = cals.map((c) => ({
    id: c.id,
    node_id: c.nodeId,
    entity_id: c.entityId,
    time: c.time.toISOString(),
    points: c.points,
    slope_pct: c.slopePct ?? null,
    offset_mv: c.offsetMv ?? null,
    k_factor: c.kFactor ?? null,
  }));

  const meta = r.lastMeta as { fw?: string; hw?: string } | null;
  return {
    ...item(r, systems.get(id), bats.get(id), missing, hasUnbound, now),
    power: r.power as "usb" | "battery",
    // What the server asked for (pending until the node echoes it), else what the node said.
    report_s:
      r.power === "battery"
        ? ((cfg?.desired.intervals as { report_s?: number } | undefined)?.report_s ?? r.reportS)
        : null,
    chem_s: r.chemS ?? null,
    tds_factor: r.tdsFactor ?? null,
    rack_name: rk?.name ?? null,
    light_config: r.lightConfig ?? null,
    effective_quiet_hours: resolveQuietHours(globalQuiet, r.lightConfig),
    light_state: attention.state,
    fw: meta?.fw ?? null,
    hw: meta?.hw ?? null,
    battery_volts: bats.get(id)?.volts ?? null,
    entities,
    calibrations: calibrationsView,
    config: cfg
      ? {
          rev: cfg.rev,
          reported_rev: cfg.reportedRev,
          pending: cfg.reportedRev !== cfg.rev,
          rejected: cfg.rejected ?? null,
        }
      : null,
    events: events.map((e) => ({ time: e.time.toISOString(), type: e.type, entity_id: e.entityId, data: e.data })),
    bad: { count: r.badCount, last: r.badLast ?? null },
    risky: ents.some((e) => !e.goneAt && isRiskyEntity({ kind: e.kind, class: e.class ?? undefined })),
    safety: r.safety ?? null,
    safety_at: iso(r.safetyAt),
    pot: await potNodeView(db, r, cfg?.desired, systems.get(id)?.id, now, watches),
  };
}
