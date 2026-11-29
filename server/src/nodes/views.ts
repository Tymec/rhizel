import { isRiskyEntity } from "@rhizel/protocol";
import type { EntityView, Liveness, NodeListItem, NodeStatus, NodeView } from "@rhizel/shared";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { binding, entity, node, nodeConfig, nodeEvent, reservoir, system } from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { liveness } from "./liveness.js";

type NodeRow = typeof node.$inferSelect;

/** The system each node is attached to now (through its open bindings). */
export async function attachedSystems(db: Executor, ids: string[]): Promise<Map<string, { id: string; name: string }>> {
  if (!ids.length) return new Map();
  const rows = await db
    .selectDistinct({ nodeId: binding.nodeId, id: system.id, name: system.name })
    .from(binding)
    .leftJoin(reservoir, and(eq(binding.targetType, "reservoir"), eq(reservoir.id, binding.targetId)))
    .innerJoin(
      system,
      sql`${system.id} = case when ${binding.targetType} = 'reservoir' then ${reservoir.systemId} else ${binding.targetId} end`,
    )
    .where(and(inArray(binding.nodeId, ids), isNull(binding.validTo)));
  return new Map(rows.map((r) => [r.nodeId, { id: r.id, name: r.name }]));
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
  sys: { id: string; name: string } | undefined,
  bat: { pct: number | null } | undefined,
  missing: Set<string>,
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
    role: r.role,
    simulated: r.simulated,
    status: r.status as NodeStatus,
    liveness: live,
    last_seen_at: iso(r.lastSeenAt),
    next_wake_at: iso(r.nextWakeAt),
    battery_pct: bat?.pct ?? null,
    system: sys ?? null,
    login_missing: missing.has(r.id),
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
  const [systems, bats] = await Promise.all([attachedSystems(db, ids), batteries(db, ids)]);
  return rows.map((r) => item(r, systems.get(r.id), bats.get(r.id), missing, now));
}

export async function getNode(db: Executor, missing: Set<string>, id: string, now: Date): Promise<NodeView> {
  const [r] = await db.select().from(node).where(eq(node.id, id));
  if (!r) throw new NotFoundError("No such node");
  const [systems, bats, ents, open, latest, day, [cfg], events] = await Promise.all([
    attachedSystems(db, [id]),
    batteries(db, [id]),
    db.select().from(entity).where(eq(entity.nodeId, id)).orderBy(entity.firstSeenAt, entity.entityId),
    db
      .select({ entityId: binding.entityId })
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
  ]);
  const bound = new Set(open.map((b) => b.entityId));
  const round = (v: number) => Math.round(Number(v) * 100) / 100;
  const entities: EntityView[] = ents.map((e) => {
    const last = latest.find((x) => x.entity_id === e.entityId);
    const binary = e.kind === "binary_sensor";
    const d = binary ? undefined : day.find((x) => x.entity_id === e.entityId);
    return {
      id: e.entityId,
      kind: e.kind,
      class: e.class,
      unit: e.unit,
      bound: bound.has(e.entityId),
      value: last?.value == null ? null : binary ? last.value === 1 : last.value,
      quality: last?.quality ?? null,
      time: last ? new Date(last.time).toISOString() : null,
      day: d ? { min: round(d.min), avg: round(d.avg), max: round(d.max) } : null,
      gone: e.goneAt !== null,
    };
  });
  const meta = r.lastMeta as { fw?: string; hw?: string } | null;
  return {
    ...item(r, systems.get(id), bats.get(id), missing, now),
    power: r.power as "usb" | "battery",
    // What the server asked for (pending until the node echoes it), else what the node said.
    report_s:
      r.power === "battery"
        ? ((cfg?.desired.intervals as { report_s?: number } | undefined)?.report_s ?? r.reportS)
        : null,
    fw: meta?.fw ?? null,
    hw: meta?.hw ?? null,
    battery_volts: bats.get(id)?.volts ?? null,
    entities,
    config: cfg
      ? {
          rev: cfg.rev,
          reported_rev: cfg.reportedRev,
          pending: cfg.reportedRev !== cfg.rev,
          rejected: cfg.rejected ?? null,
        }
      : null,
    events: events.map((e) => ({ time: e.time.toISOString(), type: e.type, data: e.data })),
    bad: { count: r.badCount, last: r.badLast ?? null },
    risky: ents.some((e) => !e.goneAt && isRiskyEntity({ kind: e.kind, class: e.class ?? undefined })),
  };
}
