import { topic } from "@rhizel/protocol";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  alert,
  binding,
  calibration,
  commissioning,
  maintenance,
  node,
  nodeConfig,
  nodeEvent,
  sample,
} from "../src/db/schema.js";
import { type Ingest, startIngest } from "../src/ingest/client.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { computeNodeAttention, resolveQuietHours } from "../src/nodes/light.js";
import { checkHealth } from "../src/rules/health.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let ingest: Ingest;
const a = careApi(() => t);
const NODE_ID = "rz-unit-ab0001";
const POT_ID = "rz-pot-ab0002";

beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  ingest = await startIngest(t.db, t.app.nodes!, t.app.log, t.app.bus);
}, 60_000);

afterAll(async () => {
  await ingest?.stop();
  await t?.close();
});

describe("M5b server: RPC, adoption, bindings, calibration, pen-check, lights & rules", () => {
  it("resolves quiet hours from global setting and per-node override", () => {
    const globalOn = { enabled: true, from: "22:00", to: "07:00" };
    const globalOff = { enabled: false, from: "22:00", to: "07:00" };
    expect(resolveQuietHours(globalOn, null)).toEqual({ from: "22:00", to: "07:00" });
    expect(resolveQuietHours(globalOff, null)).toBeNull();
    expect(resolveQuietHours(globalOn, { quiet_mode: "off" })).toBeNull();
    expect(resolveQuietHours(globalOn, { quiet_mode: "custom", quiet_from: "23:00", quiet_to: "06:00" })).toEqual({
      from: "23:00",
      to: "06:00",
    });
  });

  it("handles RPC success, node error, offline/asleep rejection and calibration_sample SSE without DB bloat", async () => {
    const created = await a.ok("POST", "/api/nodes", { id: NODE_ID }, 201);
    await seedMeta(t, unitMeta(NODE_ID));
    // Offline node rejected immediately
    const offRes = await a.api("POST", `/api/nodes/${NODE_ID}/identify`, { seconds: 5 });
    expect(offRes.statusCode).toBe(409);

    // Asleep node rejected with wake hint
    await t.db.update(node).set({ conn: "asleep" }).where(eq(node.id, NODE_ID));
    const asleepRes = await a.api("POST", `/api/nodes/${NODE_ID}/identify`, { seconds: 5 });
    expect(asleepRes.statusCode).toBe(409);
    expect(asleepRes.json().error.message).toContain("Wake the node");

    // Mark online & attach a mock MQTT responder for cmd using the node's own login
    await t.db.update(node).set({ conn: "online" }).where(eq(node.id, NODE_ID));
    const mqtt = await connectMqtt(inject("mqttUrl"), {
      clientId: NODE_ID,
      username: NODE_ID,
      password: created.password,
    });
    const receivedCmds: { cmd: string; args?: Record<string, unknown> }[] = [];
    mqtt.on("message", (tp, buf) => {
      if (tp !== topic.cmd(NODE_ID)) return;
      const req = JSON.parse(buf.toString()) as { req: string; cmd: string; args?: Record<string, unknown> };
      receivedCmds.push({ cmd: req.cmd, args: req.args });
      if (req.cmd === "identify" || req.cmd === "test_light") {
        void mqtt.publishAsync(topic.cmdResult(NODE_ID), JSON.stringify({ req: req.req, ok: true, data: {} }));
      } else if (req.cmd === "calibrate_ph" && req.args?.step === "start") {
        void mqtt.publishAsync(
          topic.cmdResult(NODE_ID),
          JSON.stringify({ req: req.req, ok: true, data: { timeout_s: 600 } }),
        );
      } else if (req.cmd === "calibrate_ph" && req.args?.step === "capture") {
        void mqtt.publishAsync(
          topic.cmdResult(NODE_ID),
          JSON.stringify({ req: req.req, ok: false, error: "unstable" }),
        );
      } else if (req.cmd === "calibrate_ph" && req.args?.step === "commit") {
        void mqtt.publishAsync(
          topic.cmdResult(NODE_ID),
          JSON.stringify({
            req: req.req,
            ok: true,
            data: {
              slope_pct: 82.5,
              offset_mv: -3.2,
              points: [
                { ref: 4.01, raw: 174.1, temp_c: 22.0 },
                { ref: 7.0, raw: -3.2, temp_c: 22.0 },
              ],
              ts: Math.floor(Date.now() / 1000),
            },
          }),
        );
      }
    });
    await mqtt.subscribeAsync(topic.cmd(NODE_ID));

    try {
      const idRes = await a.ok("POST", `/api/nodes/${NODE_ID}/identify`, { seconds: 8 });
      expect(idRes.ok).toBe(true);

      const lightRes = await a.ok("POST", `/api/nodes/${NODE_ID}/test-light`, { state: "warn", seconds: 5 });
      expect(lightRes.ok).toBe(true);
      expect(lightRes.color).toBe("#f59e0b");

      // calibration_sample event streams onto bus without creating a node_event DB row
      const liveEvents: unknown[] = [];
      const off = t.app.bus.on((e) => {
        if (e.type === "live" && e.event.type === "calibration_sample") liveEvents.push(e.event);
      });
      await mqtt.publishAsync(
        topic.event(NODE_ID),
        JSON.stringify({
          type: "calibration_sample",
          entity: "ph",
          ts: Math.floor(Date.now() / 1000),
          data: { raw: 175.4, val: 4.02, sigma: 0.4, stable: true, stable_s: 10, temp_c: 22.1 },
        }),
      );
      await new Promise((r) => setTimeout(r, 200));
      off();
      expect(liveEvents.length).toBeGreaterThanOrEqual(1);
      const dbCalSampleEvents = await t.db
        .select()
        .from(nodeEvent)
        .where(and(eq(nodeEvent.nodeId, NODE_ID), eq(nodeEvent.type, "calibration_sample")));
      expect(dbCalSampleEvents).toHaveLength(0);

      // Calibration start -> error on unstable capture -> commit saves row & opens probe_slope_low (<85%)
      const startRes = await a.ok("POST", `/api/nodes/${NODE_ID}/calibrate`, { entity_id: "ph", step: "start" });
      expect(startRes.data.timeout_s).toBe(600);

      const badCap = await a.api("POST", `/api/nodes/${NODE_ID}/calibrate`, {
        entity_id: "ph",
        step: "capture",
        buffer: 4.01,
      });
      expect(badCap.statusCode).toBe(409);
      expect(badCap.json().error.message).toBe("unstable");

      // Adopt node first so commit also logs maintenance on bound system
      const room = await a.room();
      const tote = await a.tote(room);
      const [resRow] = (await t.db.execute(sql`SELECT id FROM reservoir WHERE system_id = ${tote.id}`)) as unknown as {
        id: string;
      }[];
      const adoptRes = await a.ok("POST", `/api/nodes/${NODE_ID}/adopt`, {
        name: "Pepper unit",
        bindings: [
          { entity_id: "ph", target_type: "reservoir", target_id: resRow!.id, role: "ph" },
          { entity_id: "ec", target_type: "reservoir", target_id: resRow!.id, role: "ec" },
          { entity_id: "level_low", target_type: "reservoir", target_id: resRow!.id, role: "level_low" },
        ],
      });
      expect(adoptRes.status).toBe("attached");
      expect(adoptRes.has_unbound).toBe(true); // water_temp and level_critical intentionally left unbound

      // Verify binary binding (WS-VER-01b)
      const verifyRes = await a.ok("POST", `/api/nodes/${NODE_ID}/verify-bindings`, { entities: ["level_low"] });
      expect(verifyRes.verified).toEqual(["level_low"]);
      const levelEnt = verifyRes.node.entities.find((e: { id: string }) => e.id === "level_low");
      expect(levelEnt.binding.verified_at).toBeTruthy();
      const commRows = await t.db
        .select()
        .from(commissioning)
        .where(and(eq(commissioning.nodeId, NODE_ID), eq(commissioning.kind, "sensor_checklist")));
      expect(commRows).toHaveLength(1);

      // Commit pH calibration with low slope (82.5%)
      const commitRes = await a.ok("POST", `/api/nodes/${NODE_ID}/calibrate`, { entity_id: "ph", step: "commit" });
      expect(commitRes.calibration.slope_pct).toBeCloseTo(82.5, 1);
      const calList = await a.ok("GET", `/api/nodes/${NODE_ID}/calibrations`);
      expect(calList).toHaveLength(1);
      const slopeAlerts = await t.db
        .select()
        .from(alert)
        .where(and(eq(alert.scopeId, NODE_ID), eq(alert.kind, "probe_slope_low"), isNull(alert.closedAt)));
      expect(slopeAlerts).toHaveLength(1);
      const maintRows = await t.db
        .select()
        .from(maintenance)
        .where(and(eq(maintenance.scopeId, tote.id), eq(maintenance.kind, "calibrate")));
      expect(maintRows).toHaveLength(1);

      // Pen-check mismatch: seed fresh ok pH sample 6.7, log hand pH 6.1 -> opens pen_mismatch + returns hint
      await t.db.insert(sample).values({
        time: new Date(),
        nodeId: NODE_ID,
        entityId: "ph",
        value: 6.7,
        quality: "ok",
      });
      const r1 = await a.ok(
        "POST",
        "/api/readings",
        {
          scope_type: "system",
          scope_id: tote.id,
          ph: 6.1,
        },
        201,
      );
      expect(r1.pen_mismatch).toHaveLength(1);
      expect(r1.pen_mismatch[0].node_id).toBe(NODE_ID);
      const mismatchOpen = await t.db
        .select()
        .from(alert)
        .where(and(eq(alert.scopeId, NODE_ID), eq(alert.kind, "pen_mismatch"), isNull(alert.closedAt)));
      expect(mismatchOpen).toHaveLength(1);

      // Agreeing hand reading closes pen_mismatch
      const r2 = await a.ok(
        "POST",
        "/api/readings",
        {
          scope_type: "system",
          scope_id: tote.id,
          ph: 6.65,
        },
        201,
      );
      expect(r2.pen_mismatch).toBeUndefined();
      const mismatchAfter = await t.db
        .select()
        .from(alert)
        .where(and(eq(alert.scopeId, NODE_ID), eq(alert.kind, "pen_mismatch"), isNull(alert.closedAt)));
      expect(mismatchAfter).toHaveLength(0);

      // Attention computation reflects open warning alert (`probe_slope_low`)
      const att = await computeNodeAttention(t.db, NODE_ID);
      expect(att.state).toBe("warn");

      // Config update publishes v0.5 fields
      const patchRes = await a.ok("PATCH", `/api/nodes/${NODE_ID}`, {
        chem_s: 300,
        tds_factor: 0.7,
        light_config: { enabled: false, quiet_mode: "off" },
      });
      expect(patchRes.chem_s).toBe(300);
      expect(patchRes.tds_factor).toBeCloseTo(0.7, 2);
      expect(patchRes.effective_quiet_hours).toBeNull();
      const [cfg] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, NODE_ID));
      expect((cfg!.desired.intervals as { chem_s?: number }).chem_s).toBe(300);
      expect(cfg!.desired.tds_factor).toBeCloseTo(0.7, 2);
      expect(cfg!.desired.quiet_hours).toBeNull();
      expect((cfg!.desired.status_light as { enabled?: boolean }).enabled).toBe(false);
    } finally {
      await mqtt.endAsync();
    }
  });

  it("enforces WS-ALR-05 push_ready gate when binding a risky entity", async () => {
    await seedMeta(t, {
      v: 1,
      id: POT_ID,
      role: "rack",
      entities: [{ id: "leak_base", kind: "binary_sensor", class: "leak" }],
    });
    const room = await a.room();
    const tote = await a.tote(room);
    const res = await a.api("POST", `/api/nodes/${POT_ID}/adopt`, {
      name: "Leak sensor",
      bindings: [{ entity_id: "leak_base", target_type: "system", target_id: tote.id, role: "leak_base" }],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toContain("Urgent notification");
  });

  it("evaluates calibration_due (>21d), config_out_of_sync, and chem_s-scaled stale_entity in checkHealth", async () => {
    const now = new Date();
    // Move existing calibration on NODE_ID back 25 days
    await t.db
      .update(calibration)
      .set({ time: new Date(now.getTime() - 25 * 86_400_000) })
      .where(eq(calibration.nodeId, NODE_ID));
    // Set desiredAt 5 min ago with reportedRev = null (config_out_of_sync)
    await t.db
      .update(nodeConfig)
      .set({ desiredAt: new Date(now.getTime() - 5 * 60_000), reportedRev: null })
      .where(eq(nodeConfig.nodeId, NODE_ID));
    // Set lastSeenAt = now, ph sample 5 min ago (chem_s is 300 -> stale limit is 900s = 15 min, so NOT stale!)
    await t.db.update(node).set({ lastSeenAt: now, conn: "online" }).where(eq(node.id, NODE_ID));
    await t.db.execute(
      sql`UPDATE sample SET time = ${new Date(now.getTime() - 5 * 60_000).toISOString()}::timestamptz WHERE node_id = ${NODE_ID} AND entity_id = 'ph'`,
    );
    await t.db
      .update(binding)
      .set({ validFrom: new Date(now.getTime() - 60 * 60_000) })
      .where(eq(binding.nodeId, NODE_ID));

    await checkHealth(
      t.db,
      {
        startedAt: new Date(now.getTime() - 30 * 60_000),
        brokerUpSince: new Date(now.getTime() - 30 * 60_000),
        brokerDownSince: null,
      },
      now,
    );

    const openAlerts = await t.db
      .select({ kind: alert.kind, metric: alert.metric })
      .from(alert)
      .where(and(eq(alert.scopeId, NODE_ID), isNull(alert.closedAt)));
    const kinds = openAlerts.map((x) => `${x.kind}:${x.metric ?? ""}`);
    expect(kinds).toContain("calibration_due:ph");
    expect(kinds).toContain("config_out_of_sync:");
    expect(kinds).not.toContain("stale_entity:ph"); // 5 min < 3 * 300s (15 min)
  });
});
