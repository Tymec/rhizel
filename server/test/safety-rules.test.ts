import type { Meta, SafetyPayload } from "@rhizel/protocol";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careStatus } from "../src/care/rules.js";
import { alert, binding, maintenance, node, nodeConfig, notifyTarget, safetyTest } from "../src/db/schema.js";
import { handleMessage, type IngestContext } from "../src/ingest/handle.js";
import { SampleWriter } from "../src/ingest/writer.js";
import { computeNodeAttention } from "../src/nodes/light.js";
import { notifyAlert, sweepNotifications } from "../src/notify/alerts.js";
import { checkHealth, type HealthState } from "../src/rules/health.js";
import { logSafetyMaintenanceCare } from "../src/safety/careLog.js";
import { createSafetyEvalState, evaluateSafety } from "../src/safety/rules.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { seedMeta } from "./nodeHelpers.js";

let t: TestApp;
const a = careApi(() => t);
let rackId: string;
let sysId: string;
const RACK_NODE = "rz-rack-a1b2c3";
const CIRC_NODE = "rz-circ-d4e5f6";

const rackMeta = (id: string): Meta => ({
  v: 1,
  id,
  role: "rack",
  fw: "0.6.0",
  capabilities: ["safety_bus", "buzzer", "maintenance"],
  entities: [
    { id: "leak_tray_1", kind: "binary_sensor", class: "leak" },
    { id: "leak_tray_2", kind: "binary_sensor", class: "leak" },
    { id: "leak_t2_1", kind: "binary_sensor", class: "leak", binding_role: "t2_containment" },
    { id: "leak_floor", kind: "binary_sensor", class: "leak", binding_role: "floor_sentinel" },
    { id: "air_temp", kind: "sensor", class: "temperature", unit: "°C" },
  ],
});

const circMeta = (id: string): Meta => ({
  v: 1,
  id,
  role: "circulator",
  fw: "0.6.0",
  capabilities: ["safety_bus"],
  entities: [
    { id: "leak_base", kind: "binary_sensor", class: "leak" },
    { id: "level_high", kind: "binary_sensor", class: "water_level" },
  ],
});

const silentLog = { warn() {}, debug() {} };

async function sendIngest(topicStr: string, payload: unknown, now = new Date()) {
  const writer = new SampleWriter(t.db);
  const ctx: IngestContext = {
    db: t.db,
    writer,
    now: () => now,
    log: silentLog,
    bus: t.app.bus,
    seen: new Map(),
  };
  const buf = Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload));
  await handleMessage(ctx, topicStr, buf, false);
  await writer.flush();
}

beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  // Mark a push channel ok + urgent so risky entities can be adopted (WS-ALR-05).
  t.app.config.appriseUrl = "http://127.0.0.1:9/apprise";
  const tgt = await a.ok(
    "POST",
    "/api/notify/targets",
    {
      name: "Test Urgent",
      url: "gotify://example.test/tok",
      topics: ["urgent", "warnings"],
      enabled: true,
    },
    201,
  );
  await t.db.update(notifyTarget).set({ okAt: new Date() }).where(eq(notifyTarget.id, tgt.id));
  const roomId = await a.room("Grow room");
  const rk = await a.ok("POST", "/api/racks", { location_id: roomId, name: "Rack A" }, 201);
  rackId = rk.id;
  const sys = await a.ok(
    "POST",
    "/api/systems",
    {
      location_id: roomId,
      rack_id: rackId,
      type: "dwc",
      name: "Tray 1 DWC",
      container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 },
      layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
    },
    201,
  );
  sysId = sys.id;

  await seedMeta(t, rackMeta(RACK_NODE));
  await seedMeta(t, circMeta(CIRC_NODE));
  await a.ok("POST", `/api/nodes/${RACK_NODE}/adopt`, {
    name: "Main Rack Node",
    rack_id: rackId,
    bindings: [
      { entity_id: "leak_tray_1", target_type: "system", target_id: sysId, role: "leak_tray" },
      { entity_id: "leak_floor", target_type: "rack", target_id: rackId, role: "floor_sentinel" },
    ],
  });
  await a.ok("POST", `/api/nodes/${CIRC_NODE}/adopt`, {
    name: "Circulator 1",
    rack_id: rackId,
    bindings: [{ entity_id: "leak_base", target_type: "rack", target_id: rackId, role: "leak_base" }],
  });
  await t.db
    .update(node)
    .set({ conn: "online", connAt: new Date(), lastSeenAt: new Date() })
    .where(eq(node.id, RACK_NODE));
  await t.db
    .update(node)
    .set({ conn: "online", connAt: new Date(), lastSeenAt: new Date() })
    .where(eq(node.id, CIRC_NODE));
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe("M5c safety rules, ingest, rack_peers, care handoff & lights", () => {
  it("populates rack_peers in config/desired when peers join a rack", async () => {
    const [cfg] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, RACK_NODE));
    expect(cfg?.desired.rack_peers).toEqual([CIRC_NODE]);
  });

  it("ingests safety payload, handles maintenance-mode attribution & floor sentinel override (WS-MNT-01/02)", async () => {
    const now = new Date("2026-12-02T12:00:00Z");
    const until = Math.floor(now.getTime() / 1000) + 1800; // 30 min
    const evalState = createSafetyEvalState();

    // Tray 1 wet during active maintenance + member in BUS_LOST -> warning leak, NO critical bus_tripped.
    const maintSafety: SafetyPayload = {
      state: "MAINT",
      since: Math.floor(now.getTime() / 1000),
      sources: ["leak_tray_1"],
      bus: "tripped",
      bus_role: "master",
      maintenance: [{ scope: "leak_tray_1", until, by: "ui" }],
    };
    const memberBusLost: SafetyPayload = {
      state: "BUS_LOST",
      since: Math.floor(now.getTime() / 1000),
      sources: [],
      bus: "tripped",
      bus_role: "member",
    };
    await sendIngest(`rhizel/${RACK_NODE}/safety`, maintSafety, now);
    await sendIngest(`rhizel/${CIRC_NODE}/safety`, memberBusLost, now);

    await evaluateSafety(t.db, evalState, now);
    const open1 = await t.db.select().from(alert).where(isNull(alert.closedAt));
    const trayLeak = open1.find((x) => x.kind === "leak" && x.metric === "leak_tray_1");
    expect(trayLeak?.severity).toBe("warning");
    expect(open1.some((x) => x.kind === "bus_tripped" && x.scopeId === CIRC_NODE)).toBe(false);

    // Status light maps MAINT -> warn.
    expect((await computeNodeAttention(t.db, RACK_NODE, now)).state).toBe("warn");

    // Floor sentinel wet even while leak_tray_1 is in maintenance -> CRITICAL floor_leak!
    await sendIngest(
      `rhizel/${RACK_NODE}/safety`,
      { ...maintSafety, state: "TRIPPED", sources: ["leak_tray_1", "leak_floor"] },
      now,
    );
    await evaluateSafety(t.db, evalState, now);
    const open2 = await t.db.select().from(alert).where(isNull(alert.closedAt));
    expect(open2.find((x) => x.kind === "floor_leak" && x.metric === "leak_floor")?.severity).toBe("critical");
    expect((await computeNodeAttention(t.db, RACK_NODE, now)).state).toBe("critical");

    // Clear back to ARMED.
    const armed: SafetyPayload = {
      state: "ARMED",
      since: Math.floor(now.getTime() / 1000),
      sources: [],
      bus: "ok",
      bus_role: "master",
      maintenance: [],
    };
    await sendIngest(`rhizel/${RACK_NODE}/safety`, armed, now);
    await sendIngest(`rhizel/${CIRC_NODE}/safety`, { ...armed, bus_role: "member" }, now);
    await evaluateSafety(t.db, evalState, now);
    const open3 = await t.db.select().from(alert).where(isNull(alert.closedAt));
    expect(open3.filter((x) => x.kind === "leak" || x.kind === "floor_leak")).toHaveLength(0);
  });

  it("keeps a critical tray leak critical when its tray goes into maintenance afterwards (WS-MNT-02)", async () => {
    const now = new Date("2026-12-02T12:30:00Z");
    const sec = Math.floor(now.getTime() / 1000);
    const evalState = createSafetyEvalState();
    const leakOpen = async () =>
      (await t.db.select().from(alert).where(isNull(alert.closedAt))).find(
        (x) => x.kind === "leak" && x.metric === "leak_tray_1",
      );

    // A real trip: tray 1 wet with no maintenance -> critical, member lost the bus.
    await sendIngest(
      `rhizel/${RACK_NODE}/safety`,
      { state: "TRIPPED", since: sec, sources: ["leak_tray_1"], bus: "tripped", bus_role: "master", maintenance: [] },
      now,
    );
    await sendIngest(
      `rhizel/${CIRC_NODE}/safety`,
      { state: "BUS_LOST", since: sec, sources: [], bus: "tripped", bus_role: "member" },
      now,
    );
    await evaluateSafety(t.db, evalState, now);
    expect((await leakOpen())?.severity).toBe("critical");

    // Maintenance started on that tray while it's still latched: the alarm must not drop to a warning, and the
    // member's lost bus is still a critical bus trip.
    await sendIngest(
      `rhizel/${RACK_NODE}/safety`,
      {
        state: "TRIPPED",
        since: sec,
        sources: ["leak_tray_1"],
        bus: "tripped",
        bus_role: "master",
        maintenance: [{ scope: "leak_tray_1", until: sec + 1800, by: "ui" }],
      },
      now,
    );
    await evaluateSafety(t.db, evalState, new Date(now.getTime() + 1000));
    expect((await leakOpen())?.severity).toBe("critical");
    const open = await t.db.select().from(alert).where(isNull(alert.closedAt));
    expect(open.some((x) => x.kind === "bus_tripped" && x.scopeId === CIRC_NODE)).toBe(true);

    // Acked and dry: everything closes.
    await sendIngest(
      `rhizel/${RACK_NODE}/safety`,
      { state: "ARMED", since: sec, sources: [], bus: "ok", bus_role: "master", maintenance: [] },
      now,
    );
    await sendIngest(
      `rhizel/${CIRC_NODE}/safety`,
      { state: "ARMED", since: sec, sources: [], bus: "ok", bus_role: "member" },
      now,
    );
    await evaluateSafety(t.db, evalState, new Date(now.getTime() + 2000));
    expect(await leakOpen()).toBeUndefined();
  });

  it("opens bus_disagreement after 10 s grace and closes when aligned (WS-BUS-03)", async () => {
    const t0 = new Date("2026-12-02T13:00:00Z");
    const evalState = createSafetyEvalState();
    await sendIngest(
      `rhizel/${RACK_NODE}/safety`,
      { state: "TRIPPED", sources: ["leak_tray_1"], bus: "tripped", bus_role: "master" },
      t0,
    );
    await sendIngest(`rhizel/${CIRC_NODE}/safety`, { state: "ARMED", sources: [], bus: "ok", bus_role: "member" }, t0);

    // At t0 (0 s): inside 10 s grace -> not opened yet.
    await evaluateSafety(t.db, evalState, t0);
    expect(
      await t.db
        .select()
        .from(alert)
        .where(and(eq(alert.kind, "bus_disagreement"), isNull(alert.closedAt))),
    ).toHaveLength(0);

    // At t0 + 11 s -> opens critical bus_disagreement scoped to rack!
    const t1 = new Date(t0.getTime() + 11_000);
    await evaluateSafety(t.db, evalState, t1);
    const [busAlert] = await t.db
      .select()
      .from(alert)
      .where(and(eq(alert.kind, "bus_disagreement"), isNull(alert.closedAt)));
    expect(busAlert?.scopeType).toBe("rack");
    expect(busAlert?.scopeId).toBe(rackId);
    expect(busAlert?.severity).toBe("critical");

    // Align bus -> closes immediately.
    await sendIngest(`rhizel/${RACK_NODE}/safety`, { state: "ARMED", sources: [], bus: "ok", bus_role: "master" }, t1);
    await evaluateSafety(t.db, evalState, new Date(t1.getTime() + 1000));
    expect(
      await t.db
        .select()
        .from(alert)
        .where(and(eq(alert.kind, "bus_disagreement"), isNull(alert.closedAt))),
    ).toHaveLength(0);
  });

  it("opens bus_disagreement when its grace runs out, without waiting for another message or the sweep", async () => {
    t.app.rules.start();
    try {
      const t0 = new Date();
      await sendIngest(
        `rhizel/${RACK_NODE}/safety`,
        { state: "TRIPPED", sources: ["leak_tray_1"], bus: "tripped", bus_role: "master" },
        t0,
      );
      await sendIngest(
        `rhizel/${CIRC_NODE}/safety`,
        { state: "ARMED", sources: [], bus: "ok", bus_role: "member" },
        t0,
      );
      await t.app.rules.idle();
      const openDisagreement = async () =>
        t.db
          .select()
          .from(alert)
          .where(and(eq(alert.kind, "bus_disagreement"), isNull(alert.closedAt)));
      const rackView = async () =>
        (await a.ok("GET", "/api/safety")).racks.find((r: { id: string }) => r.id === rackId) as {
          bus: string;
          bus_disagreement: boolean;
        };
      expect(await openDisagreement()).toHaveLength(0);
      // The Safety page doesn't call it a disagreement while the nodes may still be catching up either.
      expect(await rackView()).toMatchObject({ bus: "tripped", bus_disagreement: false });
      // Nothing else arrives: the alert still opens once the 10 s grace is over.
      await new Promise((r) => setTimeout(r, 10_500));
      await t.app.rules.idle();
      expect(await openDisagreement()).toHaveLength(1);
      expect(await rackView()).toMatchObject({ bus: "disagreement", bus_disagreement: true });

      await sendIngest(`rhizel/${RACK_NODE}/safety`, { state: "ARMED", sources: [], bus: "ok", bus_role: "master" });
      await t.app.rules.idle();
      expect(await openDisagreement()).toHaveLength(0);
    } finally {
      t.app.rules.stop();
      await t.app.rules.idle();
    }
  });

  it("opens maintenance_expiring within 5 min (WS-MNT-03) and sensor_test_due after 35 d (WS-VER-02)", async () => {
    // The real clock: an untested probe counts from when its node was added, which the database stamps.
    const now = new Date();
    const evalState = createSafetyEvalState();
    const soon = Math.floor(now.getTime() / 1000) + 180; // 3 min left
    await sendIngest(
      `rhizel/${RACK_NODE}/safety`,
      {
        state: "MAINT",
        sources: [],
        bus: "ok",
        bus_role: "master",
        maintenance: [{ scope: "leak_tray_1", until: soon, by: "ui" }],
      },
      now,
    );
    await evaluateSafety(t.db, evalState, now, { includeSweepChecks: true });
    const [expAlert] = await t.db
      .select()
      .from(alert)
      .where(and(eq(alert.kind, "maintenance_expiring"), eq(alert.metric, "leak_tray_1"), isNull(alert.closedAt)));
    expect(expAlert?.severity).toBe("warning");

    // Overdue monthly test: evaluate 40 days later -> opens sensor_test_due.
    const later = new Date(now.getTime() + 40 * 86_400_000);
    await sendIngest(
      `rhizel/${RACK_NODE}/safety`,
      { state: "ARMED", sources: [], bus: "ok", bus_role: "master", maintenance: [] },
      later,
    );
    await evaluateSafety(t.db, evalState, later, { includeSweepChecks: true });
    const [dueAlert] = await t.db
      .select()
      .from(alert)
      .where(and(eq(alert.kind, "sensor_test_due"), eq(alert.metric, "leak_tray_1"), isNull(alert.closedAt)));
    expect(dueAlert?.severity).toBe("warning");

    // Recording a passed test via HTTP immediately closes sensor_test_due!
    await a.ok(
      "POST",
      "/api/safety/tests",
      { node_id: RACK_NODE, entity_id: "leak_tray_1", result: "passed", note: "wet dip ok" },
      201,
    );
    const afterPass = await t.db
      .select()
      .from(alert)
      .where(and(eq(alert.kind, "sensor_test_due"), eq(alert.metric, "leak_tray_1"), isNull(alert.closedAt)));
    expect(afterPass).toHaveLength(0);
    const tests = await a.ok("GET", `/api/safety/tests?node_id=${RACK_NODE}`);
    expect(tests.length).toBeGreaterThanOrEqual(1);
    expect(tests[0].result).toBe("passed");
  });

  it("opens critical node_offline (WS-ALR-03) and 10-min rack_node_silent dead-man (WS-ALR-04) for bus masters", async () => {
    const base = new Date("2026-12-02T15:00:00Z");
    const health: HealthState = {
      startedAt: new Date(base.getTime() - 20 * 60_000),
      brokerUpSince: new Date(base.getTime() - 20 * 60_000),
      brokerDownSince: null,
    };

    // Online rack master with last_seen_at 12 min ago -> rack_node_silent critical!
    await t.db
      .update(node)
      .set({ conn: "online", lastSeenAt: new Date(base.getTime() - 12 * 60_000) })
      .where(eq(node.id, RACK_NODE));
    await checkHealth(t.db, health, base);
    const [silent] = await t.db
      .select()
      .from(alert)
      .where(and(eq(alert.scopeId, RACK_NODE), eq(alert.kind, "rack_node_silent"), isNull(alert.closedAt)));
    expect(silent?.severity).toBe("critical");

    // Rack master offline for 6 min -> critical node_offline!
    await t.db
      .update(node)
      .set({
        conn: "offline",
        connAt: new Date(base.getTime() - 6 * 60_000),
        lastSeenAt: new Date(base.getTime() - 6 * 60_000),
      })
      .where(eq(node.id, RACK_NODE));
    await checkHealth(t.db, health, base);
    const [offAlert] = await t.db
      .select()
      .from(alert)
      .where(and(eq(alert.scopeId, RACK_NODE), eq(alert.kind, "node_offline"), isNull(alert.closedAt)));
    expect(offAlert?.severity).toBe("critical");

    // Restore online.
    await t.db.update(node).set({ conn: "online", connAt: base, lastSeenAt: base }).where(eq(node.id, RACK_NODE));
    await checkHealth(t.db, health, base);
  });

  it("pauses check_trays care rule when online rack node has a verified leak probe (WS-DET-09)", async () => {
    // Initially unverified -> check_trays is NOT paused.
    const before = await careStatus(t.db, t.app.config, "system", sysId);
    const checkBefore = before[0]!.kinds.find((k) => k.kind === "check_trays");
    expect(checkBefore?.paused).toBeNull();

    // Verify leak_tray_1 binding -> check_trays pauses with reason "sensor_covered"!
    await t.db
      .update(binding)
      .set({ verifiedAt: new Date() })
      .where(and(eq(binding.nodeId, RACK_NODE), eq(binding.entityId, "leak_tray_1"), isNull(binding.validTo)));
    const covered = await careStatus(t.db, t.app.config, "system", sysId);
    const checkCovered = covered[0]!.kinds.find((k) => k.kind === "check_trays");
    expect(checkCovered?.paused).toEqual({ reason: "sensor_covered", until: null });

    // If rack node goes offline -> check_trays resumes automatically!
    await t.db.update(node).set({ conn: "offline" }).where(eq(node.id, RACK_NODE));
    const offlineCare = await careStatus(t.db, t.app.config, "system", sysId);
    expect(offlineCare[0]!.kinds.find((k) => k.kind === "check_trays")?.paused).toBeNull();
    await t.db.update(node).set({ conn: "online" }).where(eq(node.id, RACK_NODE));
  });

  it("logs WS-MNT-07 care entries on bound systems from maintenance_on / maintenance_off events without duplicates", async () => {
    const now = new Date("2026-12-02T16:00:00Z");
    const until = Math.floor(now.getTime() / 1000) + 1800;
    await sendIngest(
      `rhizel/${RACK_NODE}/event`,
      {
        type: "maintenance_on",
        ts: Math.floor(now.getTime() / 1000),
        data: { scope: "leak_tray_1", until, by: "button" },
      },
      now,
    );
    // Duplicate within 15 s should be deduped.
    await sendIngest(
      `rhizel/${RACK_NODE}/event`,
      {
        type: "maintenance_on",
        ts: Math.floor(now.getTime() / 1000) + 2,
        data: { scope: "leak_tray_1", until, by: "button" },
      },
      new Date(now.getTime() + 2000),
    );
    const logs = await t.db
      .select()
      .from(maintenance)
      .where(and(eq(maintenance.scopeType, "system"), eq(maintenance.scopeId, sysId), eq(maintenance.kind, "check")));
    const maintLogs = logs.filter((l) => l.note?.startsWith("Safety maintenance started"));
    expect(maintLogs).toHaveLength(1);
  });

  it("repeats leak-class critical alerts every 5 min (WS-ALR-01) instead of 30 min", async () => {
    const t0 = new Date("2026-12-02T17:00:00Z");
    const [leakRow] = await t.db
      .insert(alert)
      .values({
        scopeType: "node",
        scopeId: RACK_NODE,
        kind: "floor_leak",
        metric: "leak_floor",
        severity: "critical",
        openedAt: t0,
        notifiedAt: t0,
        urgentSent: true,
        test: false,
      })
      .returning();
    const [tempRow] = await t.db
      .insert(alert)
      .values({
        scopeType: "system",
        scopeId: sysId,
        kind: "out_of_range",
        metric: "water_c",
        severity: "critical",
        openedAt: t0,
        notifiedAt: t0,
        urgentSent: true,
        test: false,
      })
      .returning();

    // At +6 min: floor_leak (5-min repeat) gets swept & updated; out_of_range (30-min repeat) is untouched!
    const t1 = new Date(t0.getTime() + 6 * 60_000);
    // Notify attempt fails because appriseUrl is 127.0.0.1:9 -> updates notifiedAt to t1 - repeat + 5m:
    // for 5-min repeat, notifiedAt becomes t1 (changed from t0!), while out_of_range stays at t0!
    await sweepNotifications(t.db, t.app.config, t1);
    const [leakAfter] = await t.db.select().from(alert).where(eq(alert.id, leakRow!.id));
    const [tempAfter] = await t.db.select().from(alert).where(eq(alert.id, tempRow!.id));
    expect(leakAfter!.notifiedAt!.getTime()).toBe(t1.getTime());
    expect(tempAfter!.notifiedAt!.getTime()).toBe(t0.getTime());

    // Clean up both synthetic alerts.
    await t.db.update(alert).set({ closedAt: t1 }).where(eq(alert.id, leakRow!.id));
    await t.db.update(alert).set({ closedAt: t1 }).where(eq(alert.id, tempRow!.id));
    expect(notifyAlert).toBeTypeOf("function");
    expect(safetyTest).toBeDefined();
  });

  it("care log: a node's reason improves the app's plain 'ended' entry; identical writes stay one", async () => {
    const at = new Date("2030-01-01T10:00:00Z");
    const entries = async () =>
      (await t.db.select().from(maintenance).where(eq(maintenance.scopeId, sysId))).filter(
        (m) => m.time.getTime() === at.getTime() && m.note?.startsWith("Safety maintenance ended"),
      );
    const base = { nodeId: RACK_NODE, scope: "leak_tray_1", action: "off" as const, at };
    await logSafetyMaintenanceCare(t.db, { ...base, reason: "ended", by: "ui" });
    await logSafetyMaintenanceCare(t.db, { ...base, reason: "ended", by: "ui" });
    expect(await entries()).toHaveLength(1);
    await logSafetyMaintenanceCare(t.db, { ...base, at: new Date(at.getTime() + 2000), reason: "wet_on_exit" });
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.note).toContain("wet on exit");
  });
});
