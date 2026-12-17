import {
  type AlertKind,
  type AlertSeverity,
  isFloorSentinel,
  SAFETY_TEST_MAX_AGE_DAYS,
  type SafetyPayload,
} from "@rhizel/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { SENSOR_CHECK, withActor } from "../activity/context.js";
import type { Executor } from "../db/client.js";
import { alert } from "../db/schema.js";
import { type AlertChange, type AlertKey, type AlertRow, type AlertWant, syncAlert } from "../rules/alerts.js";
import { testNodeSql } from "../sim/testData.js";

const MIN = 60_000;
const DAY = 86_400_000;
/** WS-BUS-03 propagation grace before opening critical `bus_disagreement`. */
export const BUS_DISAGREEMENT_GRACE_MS = 10_000;
/** WS-MNT-03 warning window before timed maintenance expires. */
const MAINT_EXPIRING_MS = 5 * MIN;
/** WS-VER-02 monthly probe test overdue threshold. */
const TEST_DUE_MS = SAFETY_TEST_MAX_AGE_DAYS * DAY;

const SAFETY_NODE_ALERT_KINDS: AlertKind[] = [
  "leak",
  "floor_leak",
  "bus_tripped",
  "safe_hold",
  "probe_fault",
  "maintenance_expiring",
  "sensor_test_due",
];

type Change = { alert: AlertRow; change: AlertChange };

type AttachedNode = {
  id: string;
  role: string;
  rack_id: string | null;
  conn: string;
  /** Its data is test data (sim/testData.ts). */
  test: boolean;
  safety: SafetyPayload | null;
  created_at: string;
};

type LeakEntityRow = {
  node_id: string;
  entity_id: string;
  meta: Record<string, unknown> | null;
  binding_role: string | null;
  valid_from: string | null;
  latest_quality: string | null;
  last_passed_at: string | null;
};

/** Mutable state kept across evaluations for propagation grace timers (WS-BUS-03). */
export type SafetyEvalState = {
  disagreeSince: Map<string, number>;
};

export function createSafetyEvalState(): SafetyEvalState {
  return { disagreeSince: new Map() };
}

/**
 * Evaluates all M5c safety alert rules across attached nodes and racks:
 * - Leak & floor-sentinel trips with maintenance-mode attribution (`WS-ALR-01`, `WS-MNT-02`)
 * - Wired safety bus trips & > 10 s bus disagreement (`WS-BUS-03`)
 * - `SAFE_HOLD` (`FW-BOOT-05`) and probe open-circuit/fault (`WS-DET-03`)
 * - Maintenance expiring within 5 min (`WS-MNT-03`)
 * - Monthly probe test overdue > 35 days (`WS-VER-02`)
 */
export function evaluateSafety(
  db: Executor,
  state: SafetyEvalState,
  now: Date,
  opts: { includeSweepChecks?: boolean } = {},
): Promise<Change[]> {
  return withActor(SENSOR_CHECK, () => evalAll(db, state, now, opts));
}

async function evalAll(
  db: Executor,
  state: SafetyEvalState,
  now: Date,
  opts: { includeSweepChecks?: boolean },
): Promise<Change[]> {
  const out: Change[] = [];
  const t = now.getTime();
  const sync = async (key: AlertKey, want: AlertWant, reason: Record<string, unknown> = {}) => {
    const r = await syncAlert(db, key, want, now, reason);
    if (r) out.push(r);
  };

  const nodes = (await db.execute(sql`
    SELECT n.id, n.role, n.rack_id, n.conn, ${testNodeSql("n")} AS test, n.safety, n.created_at
    FROM node n
    WHERE n.status = 'attached' AND n.removed_at IS NULL
  `)) as unknown as AttachedNode[];

  const ids = nodes.map((n) => n.id);
  const leakEntities = ids.length
    ? ((await db.execute(sql`
        SELECT e.node_id, e.entity_id, e.meta, b.role AS binding_role, b.valid_from,
          (SELECT s.quality FROM sample s WHERE s.node_id = e.node_id AND s.entity_id = e.entity_id
           ORDER BY s.time DESC LIMIT 1) AS latest_quality,
          (SELECT max(st.time) FROM safety_test st
           WHERE st.node_id = e.node_id AND st.entity_id = e.entity_id AND st.result = 'passed') AS last_passed_at
        FROM entity e
        LEFT JOIN binding b ON b.node_id = e.node_id AND b.entity_id = e.entity_id AND b.valid_to IS NULL
        WHERE e.class = 'leak' AND e.gone_at IS NULL
          AND e.node_id IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})
      `)) as unknown as LeakEntityRow[])
    : [];

  const leakByNode = new Map<string, LeakEntityRow[]>();
  const leakByKey = new Map<string, LeakEntityRow>();
  for (const e of leakEntities) {
    const list = leakByNode.get(e.node_id) ?? [];
    list.push(e);
    leakByNode.set(e.node_id, list);
    leakByKey.set(`${e.node_id}:${e.entity_id}`, e);
  }

  // Helper: check if a source ID on nodeId is a floor sentinel.
  const isFloor = (nodeId: string, entityId: string): boolean => {
    const ent = leakByKey.get(`${nodeId}:${entityId}`);
    return isFloorSentinel({ id: entityId, role: ent?.binding_role, meta: ent?.meta });
  };

  // A leak that's already critical stays critical: putting its tray in maintenance afterwards (a latched trip, or a
  // wet-on-exit one, WS-MNT-04) never turns an alarm into a warning. Only a drip that starts during maintenance is one.
  const criticalLeaks = new Set(
    (
      await db
        .select({ scopeId: alert.scopeId, metric: alert.metric })
        .from(alert)
        .where(
          and(
            isNull(alert.closedAt),
            eq(alert.scopeType, "node"),
            eq(alert.kind, "leak"),
            eq(alert.severity, "critical"),
          ),
        )
    ).map((r) => `${r.scopeId}:${r.metric}`),
  );
  const mutedInMaint = (nodeId: string, src: string, scopes: ReadonlySet<string>) =>
    scopes.has(src) && !isFloor(nodeId, src) && !criticalLeaks.has(`${nodeId}:${src}`);

  // Pre-compute per-rack maintenance-only trip status (WS-MNT-02 / WS-ALR-01).
  // When a rack's bus master has active sources and ALL non-bus sources are muted in maintenance (none is floor),
  // and no member on that rack has an unmuted local leak source, member BUS_LOST does not open critical bus_tripped.
  const rackMaintOnly = new Set<string>();
  const nodesByRack = new Map<string, AttachedNode[]>();
  for (const n of nodes) {
    if (!n.rack_id) continue;
    const list = nodesByRack.get(n.rack_id) ?? [];
    list.push(n);
    nodesByRack.set(n.rack_id, list);
  }

  for (const [rackId, rNodes] of nodesByRack) {
    const master = rNodes.find((n) => n.role === "rack" || n.safety?.bus_role === "master");
    if (!master?.safety) continue;
    const activeMaint = new Set(
      (master.safety.maintenance ?? []).filter((m) => m.until * 1000 > t).map((m) => m.scope),
    );
    const nonBusMasterSources = (master.safety.sources ?? []).filter((s) => s !== "bus" && s !== "self_check");
    if (nonBusMasterSources.length === 0) continue;
    const allMasterInMaint = nonBusMasterSources.every((s) => mutedInMaint(master.id, s, activeMaint));
    const anyMemberLocalLeak = rNodes.some((n) => {
      if (n.id === master.id || !n.safety) return false;
      const memberSources = (n.safety.sources ?? []).filter((s) => s !== "bus" && s !== "self_check");
      return memberSources.length > 0;
    });
    if (allMasterInMaint && !anyMemberLocalLeak) rackMaintOnly.add(rackId);
  }

  // Track desired open alerts per node so we can close stale ones cleanly.
  const desiredNodeAlerts = new Map<string, { key: AlertKey; want: AlertWant; reason: Record<string, unknown> }>();
  const wantKey = (k: AlertKey) => `${k.scopeType}:${k.scopeId}:${k.kind}:${k.metric ?? ""}`;
  const setWant = (key: AlertKey, want: NonNullable<AlertWant>, reason: Record<string, unknown> = {}) => {
    desiredNodeAlerts.set(wantKey(key), { key, want, reason });
  };

  for (const n of nodes) {
    const test = n.test;
    const s = n.safety;
    const nodeLeaks = leakByNode.get(n.id) ?? [];

    if (s) {
      const activeMaint = (s.maintenance ?? []).filter((m) => m.until * 1000 > t);
      const maintScopes = new Set(activeMaint.map((m) => m.scope));
      const sources = s.sources ?? [];

      // 1. Source-based leak / floor_leak alerts (with WS-MNT-02 maintenance attribution).
      for (const src of sources) {
        if (src === "bus" || src === "self_check") continue;
        if (isFloor(n.id, src)) {
          setWant(
            { scopeType: "node", scopeId: n.id, kind: "floor_leak", metric: src },
            { severity: "critical", value: 1, limit: null, test },
            { state: s.state, source: src },
          );
        } else {
          const inMaint = mutedInMaint(n.id, src, maintScopes);
          const severity: AlertSeverity = inMaint ? "warning" : "critical";
          setWant(
            { scopeType: "node", scopeId: n.id, kind: "leak", metric: src },
            { severity, value: 1, limit: null, test },
            { state: s.state, source: src, maintenance: inMaint },
          );
        }
      }

      // 2. bus_tripped (suppressed for member BUS_LOST during rack maintenance-only trip).
      const busTripped = s.state === "BUS_LOST" || (s.state === "TRIPPED" && sources.includes("bus"));
      const suppressedByMaint = s.state === "BUS_LOST" && n.rack_id !== null && rackMaintOnly.has(n.rack_id);
      if (busTripped && !suppressedByMaint) {
        setWant(
          { scopeType: "node", scopeId: n.id, kind: "bus_tripped", metric: null },
          { severity: "critical", value: null, limit: null, test },
          { state: s.state, bus: s.bus ?? null },
        );
      }

      // 3. SAFE_HOLD (FW-BOOT-05).
      if (s.state === "SAFE_HOLD") {
        setWant(
          { scopeType: "node", scopeId: n.id, kind: "safe_hold", metric: null },
          { severity: "critical", value: null, limit: null, test },
          { sources },
        );
      }

      // 4. Maintenance expiring within 5 min (WS-MNT-03).
      for (const m of activeMaint) {
        const remMs = m.until * 1000 - t;
        if (remMs > 0 && remMs <= MAINT_EXPIRING_MS) {
          setWant(
            { scopeType: "node", scopeId: n.id, kind: "maintenance_expiring", metric: m.scope },
            { severity: "warning", value: Math.ceil(remMs / MIN), limit: 5, test },
            { scope: m.scope, until: m.until },
          );
        }
      }
    }

    // 5. Probe open-circuit / fault (WS-DET-03).
    for (const e of nodeLeaks) {
      if (e.latest_quality === "fault") {
        setWant(
          { scopeType: "node", scopeId: n.id, kind: "probe_fault", metric: e.entity_id },
          { severity: "critical", value: null, limit: null, test },
          { quality: "fault" },
        );
      }

      // 6. Monthly probe test overdue > 35 d (WS-VER-02) — checked during sweep (or always if requested).
      if (opts.includeSweepChecks) {
        const baselineStr = e.last_passed_at ?? e.valid_from ?? n.created_at;
        const baselineMs = new Date(baselineStr).getTime();
        if (t - baselineMs > TEST_DUE_MS) {
          const days = Math.floor((t - baselineMs) / DAY);
          setWant(
            { scopeType: "node", scopeId: n.id, kind: "sensor_test_due", metric: e.entity_id },
            { severity: "warning", value: days, limit: SAFETY_TEST_MAX_AGE_DAYS, test },
            { last_passed_at: e.last_passed_at, days },
          );
        }
      }
    }
  }

  // Apply all desired node alerts.
  for (const { key, want, reason } of desiredNodeAlerts.values()) {
    await sync(key, want, reason);
  }

  // Close any open node safety alerts that are no longer desired.
  const kindsToReconcile = opts.includeSweepChecks
    ? SAFETY_NODE_ALERT_KINDS
    : SAFETY_NODE_ALERT_KINDS.filter((k) => k !== "sensor_test_due");

  const openNodeAlerts = await db
    .select()
    .from(alert)
    .where(and(isNull(alert.closedAt), eq(alert.scopeType, "node"), inArray(alert.kind, kindsToReconcile)));
  for (const a of openNodeAlerts) {
    const key: AlertKey = {
      scopeType: "node",
      scopeId: a.scopeId,
      kind: a.kind as AlertKind,
      metric: a.metric,
    };
    if (!desiredNodeAlerts.has(wantKey(key))) {
      await sync(key, null, { cleared: true });
    }
  }

  // 7. Bus disagreement across online bus nodes on each rack (WS-BUS-03, > 10 s grace).
  const activeDisagreeRacks = new Set<string>();
  const openRackBusAlerts = await db
    .select()
    .from(alert)
    .where(and(isNull(alert.closedAt), eq(alert.scopeType, "rack"), eq(alert.kind, "bus_disagreement")));

  for (const [rackId, rNodes] of nodesByRack) {
    const busNodes = rNodes.filter(
      (n) =>
        n.conn === "online" &&
        n.safety &&
        (n.safety.bus_role === "master" || n.safety.bus_role === "member") &&
        (n.safety.bus === "ok" || n.safety.bus === "tripped"),
    );
    const hasOk = busNodes.some((n) => n.safety!.bus === "ok");
    const hasTripped = busNodes.some((n) => n.safety!.bus === "tripped");
    if (hasOk && hasTripped) {
      activeDisagreeRacks.add(rackId);
      const first = state.disagreeSince.get(rackId) ?? t;
      state.disagreeSince.set(rackId, first);
      if (t - first >= BUS_DISAGREEMENT_GRACE_MS) {
        const test = busNodes.every((n) => n.test);
        await sync(
          { scopeType: "rack", scopeId: rackId, kind: "bus_disagreement", metric: null },
          { severity: "critical", value: null, limit: null, test },
          {
            ok_nodes: busNodes.filter((n) => n.safety!.bus === "ok").map((n) => n.id),
            tripped_nodes: busNodes.filter((n) => n.safety!.bus === "tripped").map((n) => n.id),
          },
        );
      }
    } else {
      state.disagreeSince.delete(rackId);
    }
  }

  // Clean up stale disagreeSince entries and close cleared rack bus_disagreement alerts.
  for (const rackId of [...state.disagreeSince.keys()]) {
    if (!activeDisagreeRacks.has(rackId)) state.disagreeSince.delete(rackId);
  }
  for (const a of openRackBusAlerts) {
    if (!activeDisagreeRacks.has(a.scopeId)) {
      await sync({ scopeType: "rack", scopeId: a.scopeId, kind: "bus_disagreement", metric: null }, null, {
        cleared: true,
      });
    }
  }

  return out;
}
