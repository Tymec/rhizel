import { isRiskyEntity } from "@rhizel/protocol";
import {
  type BindingTargetType,
  type Container,
  entityWords,
  isFloorSentinel,
  isT2Probe,
  type RecordSafetyTest,
  SAFETY_TEST_MAX_AGE_DAYS,
  type SafetyAckRequest,
  type SafetyBadgeLevel,
  type SafetyCommissioningGap,
  type SafetyEmergencyNode,
  type SafetyEventView,
  type SafetyMaintenanceRequest,
  type SafetyNodeView,
  type SafetyOverview,
  type SafetyPayload,
  type SafetyProbeStatus,
  type SafetyProbeView,
  type SafetyRackView,
  type SafetyState,
  type SafetyTestListQuery,
  type SafetyTestModeRequest,
  type SafetyTestResult,
  type SafetyTestView,
  type SystemType,
  type WaterRisk,
  waterRisk,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import {
  alert,
  binding,
  commissioning,
  entity,
  location,
  node,
  nodeEvent,
  rack,
  reservoir,
  safetyTest,
  system,
} from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import type { EventBus } from "../events/bus.js";
import { isPushReady } from "../nodes/adopt.js";
import { liveness } from "../nodes/liveness.js";
import { sendCommand } from "../nodes/rpc.js";
import type { NodesRuntime } from "../nodes/runtime.js";
import { nodeRef } from "../nodes/service.js";
import { notifyAlert } from "../notify/alerts.js";
import { alertView, syncAlert } from "../rules/alerts.js";
import { logSafetyMaintenanceCare } from "./careLog.js";
import { BUS_DISAGREEMENT_GRACE_MS } from "./rules.js";

const DAY_MS = 86_400_000;
const SAFETY_EVENT_TYPES = [
  "leak_detected",
  "leak_cleared",
  "bus_tripped",
  "bus_cleared",
  "safety_ack",
  "fault",
  "fault_cleared",
  "sensor_tested",
  "maintenance_on",
  "maintenance_off",
  "came_online",
  "went_offline",
];

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
/** "leak tray 1" → "Leak tray 1", to start a line. */
const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const unixIso = (ts: number | null | undefined) => (typeof ts === "number" ? new Date(ts * 1000).toISOString() : null);

function worstRackState(
  nodes: SafetyNodeView[],
  busDisagreement: boolean,
  maintOnly = false,
): SafetyState | "OFFLINE" | "UNMONITORED" {
  if (nodes.length === 0) return "UNMONITORED";
  if (nodes.some((n) => n.state === "TRIPPED")) return "TRIPPED";
  if (nodes.some((n) => n.state === "SAFE_HOLD")) return "SAFE_HOLD";
  if (busDisagreement) return "TRIPPED";
  if (!maintOnly && nodes.some((n) => n.state === "BUS_LOST")) return "BUS_LOST";
  const master = nodes.find((n) => n.role === "rack" || n.bus_role === "master");
  if (master && master.liveness !== "online") return "OFFLINE";
  if (nodes.some((n) => n.state === "MAINT")) return "MAINT";
  if (nodes.some((n) => n.state === "TEST")) return "TEST";
  if (nodes.some((n) => n.state === "ARMED")) return "ARMED";
  return nodes.some((n) => n.liveness === "online") ? "ARMED" : "OFFLINE";
}

function worstOverallState(
  racks: SafetyRackView[],
  unassigned: SafetyNodeView[],
): SafetyState | "OFFLINE" | "UNMONITORED" {
  const states: (SafetyState | "OFFLINE" | "UNMONITORED")[] = [
    ...racks.map((r) => r.state),
    ...unassigned.map((n) => (n.liveness !== "online" ? "OFFLINE" : (n.state ?? "ARMED"))),
  ];
  const order: (SafetyState | "OFFLINE" | "UNMONITORED")[] = [
    "TRIPPED",
    "SAFE_HOLD",
    "BUS_LOST",
    "OFFLINE",
    "MAINT",
    "TEST",
    "ARMED",
    "UNMONITORED",
  ];
  for (const s of order) if (states.includes(s)) return s;
  return "UNMONITORED";
}

/** Aggregated rack-wide safety overview (`GET /api/safety`, M5c §3.3). */
export async function getSafetyOverview(db: Executor, config: Config, now = clockNow()): Promise<SafetyOverview> {
  const nowMs = now.getTime();
  const [pushReady, rackRows, locRows, nodeRows, sysRows, commRows, disagreeAlerts] = await Promise.all([
    isPushReady(db, config),
    db.select().from(rack).orderBy(rack.name),
    db.select().from(location),
    db.select().from(node).where(ne(node.status, "removed")).orderBy(node.createdAt),
    db.select().from(system).where(ne(system.status, "retired")).orderBy(system.name),
    db.select().from(commissioning),
    db
      .select({ scopeId: alert.scopeId })
      .from(alert)
      .where(and(isNull(alert.closedAt), eq(alert.scopeType, "rack"), eq(alert.kind, "bus_disagreement"))),
  ]);
  const disagreeAlertRacks = new Set(disagreeAlerts.map((a) => a.scopeId));

  const locName = new Map(locRows.map((l) => [l.id, l.name]));
  const rackMap = new Map(rackRows.map((r) => [r.id, r]));
  const nodeIds = nodeRows.map((n) => n.id);

  const [entRows, openBindings, latestSamples, testRows, eventRows] = nodeIds.length
    ? await Promise.all([
        db
          .select()
          .from(entity)
          .where(and(inArray(entity.nodeId, nodeIds), isNull(entity.goneAt))),
        db
          .select()
          .from(binding)
          .where(and(inArray(binding.nodeId, nodeIds), isNull(binding.validTo))),
        db.execute(sql`
          SELECT DISTINCT ON (node_id, entity_id) node_id, entity_id, value, quality, time
          FROM sample
          WHERE node_id IN (${sql.join(
            nodeIds.map((id) => sql`${id}`),
            sql`, `,
          )})
          ORDER BY node_id, entity_id, time DESC
        `) as unknown as Promise<
          { node_id: string; entity_id: string; value: number | null; quality: string; time: string }[]
        >,
        db.select().from(safetyTest).where(inArray(safetyTest.nodeId, nodeIds)).orderBy(desc(safetyTest.time)),
        db
          .select()
          .from(nodeEvent)
          .where(and(inArray(nodeEvent.nodeId, nodeIds), inArray(nodeEvent.type, SAFETY_EVENT_TYPES)))
          .orderBy(desc(nodeEvent.time))
          .limit(30),
      ])
    : [[], [], [], [], []];

  // Resolve target names for bindings.
  const sysName = new Map(sysRows.map((s) => [s.id, s.name]));
  const resIds = [...new Set(openBindings.filter((b) => b.targetType === "reservoir").map((b) => b.targetId))];
  const resRows = resIds.length
    ? await db
        .select({ id: reservoir.id, name: reservoir.name, sysName: system.name })
        .from(reservoir)
        .leftJoin(system, eq(system.id, reservoir.systemId))
        .where(inArray(reservoir.id, resIds))
    : [];
  const resName = new Map(resRows.map((r) => [r.id, r.sysName ?? r.name ?? "Reservoir"]));

  const targetNameOf = (type: BindingTargetType, id: string): string | null => {
    if (type === "system") return sysName.get(id) ?? null;
    if (type === "reservoir") return resName.get(id) ?? null;
    return rackMap.get(id)?.name ?? null;
  };

  const entByNode = new Map<string, (typeof entRows)[number][]>();
  for (const e of entRows) {
    const list = entByNode.get(e.nodeId) ?? [];
    list.push(e);
    entByNode.set(e.nodeId, list);
  }
  const bindingByKey = new Map(openBindings.map((b) => [`${b.nodeId}:${b.entityId}`, b]));
  const sampleByKey = new Map(latestSamples.map((s) => [`${s.node_id}:${s.entity_id}`, s]));

  const latestTestByKey = new Map<string, (typeof testRows)[number]>();
  const latestPassedByKey = new Map<string, (typeof testRows)[number]>();
  for (const row of testRows) {
    const k = `${row.nodeId}:${row.entityId}`;
    if (!latestTestByKey.has(k)) latestTestByKey.set(k, row);
    if (row.result === "passed" && !latestPassedByKey.has(k)) latestPassedByKey.set(k, row);
  }

  const nodeNameById = new Map(nodeRows.map((n) => [n.id, n.name]));

  // Identify safety-participating nodes (rack nodes, bus members, nodes reporting safety, or nodes with leak entities).
  const safetyNodeSet = new Set<string>();
  const safetyNodeViews: SafetyNodeView[] = [];
  for (const n of nodeRows) {
    const ents = entByNode.get(n.id) ?? [];
    const meta = n.lastMeta as { capabilities?: string[] } | null;
    const caps = Array.isArray(meta?.capabilities) ? meta.capabilities : [];
    const hasLeak = ents.some((e) => e.class === "leak");
    const isSafetyNode =
      n.role === "rack" || n.safety !== null || hasLeak || caps.includes("safety_bus") || caps.includes("buzzer");
    if (!isSafetyNode) continue;
    safetyNodeSet.add(n.id);
    const s = n.safety as SafetyPayload | null;
    const activeMaint = (s?.maintenance ?? [])
      .filter((m) => m.until * 1000 > nowMs)
      .map((m) => ({ scope: m.scope, until: new Date(m.until * 1000).toISOString(), by: m.by ?? null }));
    safetyNodeViews.push({
      id: n.id,
      name: n.name,
      role: n.role,
      simulated: n.simulated,
      liveness: liveness(
        {
          ...n,
          power: n.power as "usb" | "battery",
          conn: n.conn as "online" | "offline" | "asleep" | "unknown",
        },
        now,
      ),
      rack_id: n.rackId,
      rack_name: n.rackId ? (rackMap.get(n.rackId)?.name ?? null) : null,
      state: s?.state ?? null,
      since: unixIso(s?.since),
      sources: s?.sources ?? [],
      bus: s?.bus ?? null,
      bus_role: s?.bus_role ?? (n.role === "rack" ? "master" : caps.includes("safety_bus") ? "member" : null),
      silenced_until:
        s?.silenced_until && s.silenced_until * 1000 > nowMs ? new Date(s.silenced_until * 1000).toISOString() : null,
      test_entity: s?.state === "TEST" ? (s.test_entity ?? null) : null,
      test_until:
        s?.state === "TEST" && s.test_until && s.test_until * 1000 > nowMs
          ? new Date(s.test_until * 1000).toISOString()
          : null,
      maintenance: activeMaint,
      capabilities: caps,
      safety_at: iso(n.safetyAt),
      last_seen_at: iso(n.lastSeenAt),
    });
  }

  const safetyNodeById = new Map(safetyNodeViews.map((n) => [n.id, n]));

  // Build SafetyProbeView list across all non-gone leak entities on safety nodes.
  const allProbes: SafetyProbeView[] = [];
  for (const n of nodeRows) {
    if (!safetyNodeSet.has(n.id)) continue;
    const nv = safetyNodeById.get(n.id)!;
    const ents = (entByNode.get(n.id) ?? []).filter((e) => e.class === "leak");
    const maintMap = new Map(nv.maintenance.map((m) => [m.scope, m.until]));
    for (const e of ents) {
      const k = `${n.id}:${e.entityId}`;
      const ob = bindingByKey.get(k);
      const samp = sampleByKey.get(k);
      const latestTest = latestTestByKey.get(k);
      const latestPassed = latestPassedByKey.get(k);
      const floor = isFloorSentinel({ id: e.entityId, role: ob?.role, meta: e.meta });
      const t2 = !floor && isT2Probe({ id: e.entityId, role: ob?.role, meta: e.meta });
      const kind: SafetyProbeView["kind"] = floor
        ? "floor"
        : t2
          ? "t2"
          : e.entityId === "leak_base" || nv.bus_role === "member"
            ? "base"
            : "tray";

      const target = ob
        ? {
            type: ob.targetType as BindingTargetType,
            id: ob.targetId,
            name: targetNameOf(ob.targetType as BindingTargetType, ob.targetId),
          }
        : null;

      const wet = samp?.value == null ? null : samp.value === 1;
      const quality = samp?.quality ?? null;
      const maintUntil = maintMap.get(e.entityId) ?? null;
      const testingUntil = nv.test_entity === e.entityId ? nv.test_until : null;

      let status: SafetyProbeStatus = "unknown";
      if (quality === "fault") status = "fault";
      else if (testingUntil) status = "test";
      else if (wet === true || nv.sources.includes(e.entityId)) status = maintUntil && !floor ? "maint" : "wet";
      else if (maintUntil && !floor) status = "maint";
      else if (wet === false || nv.liveness === "online") status = "ok";

      const baselineMs = (latestPassed?.time ?? ob?.validFrom ?? n.createdAt).getTime();
      const daysSince = latestPassed ? Math.floor((nowMs - latestPassed.time.getTime()) / DAY_MS) : null;
      const testDue = n.status === "attached" && nowMs - baselineMs > SAFETY_TEST_MAX_AGE_DAYS * DAY_MS;

      const label = target?.name ? `${target.name} (${entityWords(e.entityId)})` : entityWords(e.entityId);

      allProbes.push({
        node_id: n.id,
        node_name: n.name,
        node_liveness: nv.liveness,
        simulated: n.simulated,
        rack_id: n.rackId,
        rack_name: nv.rack_name,
        entity_id: e.entityId,
        label,
        kind,
        floor_sentinel: floor,
        target,
        verified_at: iso(ob?.verifiedAt),
        wet,
        quality,
        status,
        maintenance_until: floor ? null : maintUntil,
        testing_until: testingUntil,
        last_tested_at: iso(latestTest?.time),
        last_test_result: (latestTest?.result as SafetyTestResult | undefined) ?? null,
        test_due: testDue,
        days_since_test: daysSince,
        can_mute: !floor && (nv.capabilities.includes("maintenance") || nv.role === "rack"),
      });
    }
  }

  // Group into SafetyRackView.
  const racksOut: SafetyRackView[] = [];
  const maintOnlyRacks = new Set<string>();
  for (const rk of rackRows) {
    const rNodes = safetyNodeViews.filter((n) => n.rack_id === rk.id);
    const hasSystems = sysRows.some((s) => s.rackId === rk.id);
    if (rNodes.length === 0 && !hasSystems) continue;
    const busNodes = rNodes.filter(
      (n) =>
        n.liveness === "online" &&
        (n.bus_role === "master" || n.bus_role === "member") &&
        (n.bus === "ok" || n.bus === "tripped"),
    );
    // Nodes on one bus publish one after the other, so a trip shows as a disagreement for a moment. Like its alert
    // (WS-BUS-03), it counts once it has lasted the grace with nothing new from them, or its alert is open.
    const lastSafetyMs = Math.max(0, ...busNodes.map((n) => (n.safety_at ? Date.parse(n.safety_at) : 0)));
    const busDisagreement =
      busNodes.some((n) => n.bus === "ok") &&
      busNodes.some((n) => n.bus === "tripped") &&
      (disagreeAlertRacks.has(rk.id) || nowMs - lastSafetyMs >= BUS_DISAGREEMENT_GRACE_MS);
    const bus: SafetyRackView["bus"] = busDisagreement
      ? "disagreement"
      : busNodes.some((n) => n.bus === "tripped")
        ? "tripped"
        : busNodes.some((n) => n.bus === "ok")
          ? "ok"
          : "unknown";
    const master = rNodes.find((n) => n.role === "rack" || n.bus_role === "master") ?? null;
    const rackProbes = allProbes.filter((p) => p.rack_id === rk.id && !p.floor_sentinel);
    const rackFloors = allProbes.filter((p) => p.rack_id === rk.id && p.floor_sentinel);
    const floorIds = new Set(rackFloors.map((p) => p.entity_id));
    // WS-MNT-02 / WS-ALR-01: if master's active sources are all muted in maintenance (no floor, no member local leak),
    // member BUS_LOST is an expected maintenance bus cut, not an emergency.
    const maintScopes = new Set(master?.maintenance.map((m) => m.scope) ?? []);
    const masterNonBus = (master?.sources ?? []).filter((s) => s !== "bus" && s !== "self_check");
    const anyMemberLocal = rNodes.some(
      (n) => n.id !== master?.id && n.sources.some((s) => s !== "bus" && s !== "self_check"),
    );
    const maintOnly =
      masterNonBus.length > 0 && masterNonBus.every((s) => !floorIds.has(s) && maintScopes.has(s)) && !anyMemberLocal;
    if (maintOnly) maintOnlyRacks.add(rk.id);
    const activeMaintenance = rNodes.flatMap((n) =>
      n.maintenance.map((m) => {
        const probe = rackProbes.find((p) => p.node_id === n.id && p.entity_id === m.scope);
        return { ...m, node_id: n.id, label: probe?.label ?? entityWords(m.scope) };
      }),
    );

    racksOut.push({
      id: rk.id,
      name: rk.name,
      location_name: locName.get(rk.locationId) ?? "",
      state: worstRackState(rNodes, busDisagreement, maintOnly),
      bus,
      bus_disagreement: busDisagreement,
      has_buzzer: rNodes.some((n) => n.capabilities.includes("buzzer")),
      master_node_id: master?.id ?? null,
      nodes: rNodes,
      probes: rackProbes,
      floor_sentinels: rackFloors,
      active_maintenance: activeMaintenance,
    });
  }

  const unassignedNodes = safetyNodeViews.filter((n) => !n.rack_id);

  // Commissioning gaps (WS-VER-01 & WS-VER-01b).
  const commissioningGaps: SafetyCommissioningGap[] = [];
  const commBySystem = new Map<string, Set<string>>();
  for (const c of commRows) {
    if (!c.systemId) continue;
    const set = commBySystem.get(c.systemId) ?? new Set();
    set.add(c.kind);
    commBySystem.set(c.systemId, set);
  }
  for (const s of sysRows) {
    const risk = waterRisk(
      s.type as SystemType,
      (s.container as Container | null) ?? undefined,
      s.waterRiskOverride as WaterRisk | null,
    );
    if (risk === "none") continue;
    const done = commBySystem.get(s.id) ?? new Set();
    if (!done.has("leak_test")) {
      commissioningGaps.push({
        kind: "leak_test",
        target_type: "system",
        target_id: s.id,
        target_name: s.name,
        detail: "Needs a leak test",
      });
    }
    if (risk === "active" && !done.has("t2_worksheet")) {
      commissioningGaps.push({
        kind: "t2_worksheet",
        target_type: "system",
        target_id: s.id,
        target_name: s.name,
        detail: "Needs its T2 containment worksheet",
      });
    }
  }
  for (const n of nodeRows) {
    if (n.status !== "attached") continue;
    for (const e of entByNode.get(n.id) ?? []) {
      if (!isRiskyEntity({ kind: e.kind, class: e.class ?? undefined })) continue;
      const ob = bindingByKey.get(`${n.id}:${e.entityId}`);
      if (!ob || ob.verifiedAt) continue;
      commissioningGaps.push({
        kind: "unverified_binding",
        target_type: "node",
        target_id: n.id,
        target_name: n.name ?? n.id,
        detail: `${sentence(entityWords(e.entityId))} needs a trigger check`,
        node_id: n.id,
        entity_id: e.entityId,
      });
    }
  }

  // Recent safety events (only for safety nodes).
  const recentEvents: SafetyEventView[] = eventRows
    .filter((ev) => safetyNodeSet.has(ev.nodeId))
    .slice(0, 20)
    .map((ev) => ({
      id: ev.id,
      time: ev.time.toISOString(),
      node_id: ev.nodeId,
      node_name: nodeNameById.get(ev.nodeId) ?? null,
      type: ev.type,
      entity_id: ev.entityId,
      data: ev.data,
    }));

  // Emergency nodes & overall badge (excluding member BUS_LOST during maintenance-only rack drip).
  const emergencyNodes: SafetyEmergencyNode[] = safetyNodeViews
    .filter(
      (n) =>
        n.state === "TRIPPED" ||
        n.state === "SAFE_HOLD" ||
        (n.state === "BUS_LOST" && !(n.rack_id && maintOnlyRacks.has(n.rack_id))),
    )
    .map((n) => ({
      id: n.id,
      name: n.name,
      rack_name: n.rack_name,
      state: n.state!,
      sources: n.sources,
      has_buzzer: n.capabilities.includes("buzzer"),
      silenced_until: n.silenced_until,
    }));

  const busDisagreements = racksOut.filter((r) => r.bus_disagreement).length;
  const activeMaintenanceCount = safetyNodeViews.reduce((acc, n) => acc + n.maintenance.length, 0);
  const activeTestsCount = safetyNodeViews.filter((n) => n.state === "TEST" && n.test_entity).length;
  const testsDueCount = allProbes.filter((p) => p.test_due).length;
  const hasFaultProbe = allProbes.some((p) => p.status === "fault");
  const hasOfflineMaster = safetyNodeViews.some(
    (n) => (n.role === "rack" || n.bus_role === "master") && n.liveness !== "online",
  );
  const emergency = emergencyNodes.length > 0 || busDisagreements > 0;
  const badge: SafetyBadgeLevel =
    emergency || hasFaultProbe || hasOfflineMaster
      ? "danger"
      : !pushReady || activeMaintenanceCount > 0 || activeTestsCount > 0 || testsDueCount > 0
        ? "warn"
        : "ok";

  // Only decides where the Safety link sits in the app; never touches the badge or any interlock.
  const waterNodes = nodeRows.some((n) =>
    (entByNode.get(n.id) ?? []).some((e) => isRiskyEntity({ kind: e.kind, class: e.class ?? undefined })),
  );
  const inUse =
    nodeRows.length > 0 ||
    sysRows.some(
      (s) =>
        waterRisk(
          s.type as SystemType,
          (s.container as Container | null) ?? undefined,
          s.waterRiskOverride as WaterRisk | null,
        ) !== "none",
    );

  return {
    push_ready: pushReady,
    summary: {
      in_use: inUse,
      water_nodes: waterNodes,
      badge,
      worst_state: worstOverallState(racksOut, unassignedNodes),
      emergency,
      emergency_nodes: emergencyNodes,
      bus_disagreements: busDisagreements,
      active_maintenance: activeMaintenanceCount,
      active_tests: activeTestsCount,
      tests_due: testsDueCount,
      commissioning_gaps: commissioningGaps.length,
      total_probes: allProbes.length,
    },
    racks: racksOut,
    unassigned_nodes: unassignedNodes,
    probes: allProbes,
    commissioning: commissioningGaps,
    recent_events: recentEvents,
  };
}

/** List recorded monthly safety probe tests (`GET /api/safety/tests`). */
export async function listSafetyTests(db: Executor, q: SafetyTestListQuery): Promise<SafetyTestView[]> {
  const conds = [];
  if (q.node_id) conds.push(eq(safetyTest.nodeId, q.node_id));
  if (q.entity_id) conds.push(eq(safetyTest.entityId, q.entity_id));
  const rows = await db
    .select({
      id: safetyTest.id,
      nodeId: safetyTest.nodeId,
      nodeName: node.name,
      entityId: safetyTest.entityId,
      time: safetyTest.time,
      result: safetyTest.result,
      note: safetyTest.note,
    })
    .from(safetyTest)
    .leftJoin(node, eq(node.id, safetyTest.nodeId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(safetyTest.time))
    .limit(q.limit);
  return rows.map((r) => ({
    id: r.id,
    node_id: r.nodeId,
    node_name: r.nodeName ?? null,
    entity_id: r.entityId,
    time: r.time.toISOString(),
    result: r.result as SafetyTestResult,
    note: r.note,
  }));
}

/** Record a monthly probe test result (`POST /api/safety/tests`). Closes `sensor_test_due` if passed. */
export async function recordSafetyTest(
  db: Db,
  config: Config,
  bus: EventBus,
  input: RecordSafetyTest,
  now = clockNow(),
): Promise<SafetyTestView> {
  const [n] = await db.select().from(node).where(eq(node.id, input.node_id));
  if (!n || n.status === "removed") throw new NotFoundError("No such node");
  const [e] = await db
    .select()
    .from(entity)
    .where(and(eq(entity.nodeId, input.node_id), eq(entity.entityId, input.entity_id), isNull(entity.goneAt)));
  if (e?.class !== "leak") throw new HttpError(400, "invalid_input", "Not a leak sensor on this node");

  const { row, closedAlert } = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(safetyTest)
      .values({
        nodeId: input.node_id,
        entityId: input.entity_id,
        time: now,
        result: input.result,
        note: input.note ?? null,
      })
      .returning();
    await record(tx, {
      action: "safety.test_record",
      target: nodeRef(n),
      entry: { type: "safety_test", id: inserted!.id },
      data: { entity_id: input.entity_id, result: input.result, ...(input.note && { note: input.note }) },
    });
    const closed =
      input.result === "passed"
        ? await syncAlert(
            tx,
            { scopeType: "node", scopeId: input.node_id, kind: "sensor_test_due", metric: input.entity_id },
            null,
            now,
            { safety_test_id: inserted!.id },
          )
        : null;
    return { row: inserted!, closedAlert: closed };
  });

  if (closedAlert) {
    void notifyAlert(db, config, closedAlert.alert, closedAlert.change, now).catch(() => {});
    const view = await alertView(db, closedAlert.alert);
    bus.emit({
      type: "live",
      event: { type: "alert", id: closedAlert.alert.id, change: closedAlert.change, system_ids: view.scope.system_ids },
    });
  }

  return {
    id: row.id,
    node_id: row.nodeId,
    node_name: n.name,
    entity_id: row.entityId,
    time: row.time.toISOString(),
    result: row.result as SafetyTestResult,
    note: row.note,
  };
}

/** Send `safety_ack` RPC to clear a node's own latch/cap (`WS-BUS-07`, `WS-STP-02`). */
export async function sendSafetyAck(db: Db, rt: NodesRuntime, nodeId: string, input: SafetyAckRequest) {
  const [n] = await db.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") throw new NotFoundError("No such node");
  const args: Record<string, unknown> = { scope: input.scope };
  if (input.entity) args.entity = input.entity;
  const data = await sendCommand(rt, db, nodeId, "safety_ack", args);
  await db.transaction((tx) =>
    record(tx, {
      action: "safety.ack",
      target: nodeRef(n),
      data: { scope: input.scope, ...(input.entity && { entity: input.entity }) },
    }),
  );
  return { ok: true, data };
}

/** Send `safety_silence` RPC to mute the local buzzer for 1–15 min (`WS-ALR-02`). */
export async function sendSafetySilence(db: Db, rt: NodesRuntime, nodeId: string, input: { minutes: number }) {
  const [n] = await db.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") throw new NotFoundError("No such node");
  const data = await sendCommand(rt, db, nodeId, "safety_silence", { minutes: input.minutes });
  await db.transaction((tx) =>
    record(tx, {
      action: "safety.silence",
      target: nodeRef(n),
      data: { minutes: input.minutes },
    }),
  );
  return { ok: true, data };
}

/** Send `maintenance` RPC (`WS-MNT-01..05`). Rejects floor sentinel before publishing. */
export async function sendMaintenance(db: Db, rt: NodesRuntime, nodeId: string, input: SafetyMaintenanceRequest) {
  const [n] = await db.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") throw new NotFoundError("No such node");

  if (input.scope !== "all_t1") {
    const [e] = await db
      .select()
      .from(entity)
      .where(and(eq(entity.nodeId, nodeId), eq(entity.entityId, input.scope), isNull(entity.goneAt)));
    const [ob] = await db
      .select()
      .from(binding)
      .where(and(eq(binding.nodeId, nodeId), eq(binding.entityId, input.scope), isNull(binding.validTo)));
    if (isFloorSentinel({ id: input.scope, role: ob?.role, meta: e?.meta })) {
      throw new HttpError(
        400,
        "invalid_input",
        "floor_never_muted: The floor sentinel cannot be muted in maintenance mode",
      );
    }
    if (e?.class !== "leak") {
      throw new HttpError(400, "invalid_input", "Scope must be a leak probe on this node or all_t1");
    }
  }

  const data = await sendCommand(rt, db, nodeId, "maintenance", { scope: input.scope, minutes: input.minutes });
  const now = clockNow();
  await db.transaction(async (tx) => {
    await record(tx, {
      action: "safety.maintenance",
      target: nodeRef(n),
      data: { scope: input.scope, minutes: input.minutes },
    });
    await logSafetyMaintenanceCare(tx, {
      nodeId,
      scope: input.scope,
      action: input.minutes === 0 ? "off" : "on",
      minutes: input.minutes || undefined,
      by: "ui",
      reason: input.minutes === 0 ? "ended" : undefined,
      at: now,
    });
  });
  return { ok: true, data };
}

/** Send `test_mode` RPC (`WS-VER-02`, `FW-SAFE-05`) for a single leak sensor. */
export async function sendTestMode(db: Db, rt: NodesRuntime, nodeId: string, input: SafetyTestModeRequest) {
  const [n] = await db.select().from(node).where(eq(node.id, nodeId));
  if (!n || n.status === "removed") throw new NotFoundError("No such node");

  if (input.action === "start") {
    const [e] = await db
      .select()
      .from(entity)
      .where(and(eq(entity.nodeId, nodeId), eq(entity.entityId, input.entity), isNull(entity.goneAt)));
    if (e?.class !== "leak") {
      throw new HttpError(400, "invalid_input", "Not a testable leak sensor on this node");
    }
    if (n.safety?.state === "TRIPPED" || n.safety?.state === "SAFE_HOLD") {
      throw new ConflictError("Cannot start test mode while safety is tripped or in safe hold");
    }
  }

  const args: Record<string, unknown> =
    input.action === "start"
      ? { action: "start", entity: input.entity, ...(input.timeout_s !== undefined && { timeout_s: input.timeout_s }) }
      : { action: "stop" };
  const data = await sendCommand(rt, db, nodeId, "test_mode", args);
  await db.transaction((tx) =>
    record(tx, {
      action: "safety.test_mode",
      target: nodeRef(n),
      data: input.action === "start" ? { action: "start", entity: input.entity } : { action: "stop" },
    }),
  );
  return { ok: true, data };
}
