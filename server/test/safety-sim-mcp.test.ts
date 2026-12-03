import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { LiveEvent } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, nodeConfig, notifyTarget, system } from "../src/db/schema.js";
import { type Ingest, startIngest } from "../src/ingest/client.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let ingest: Ingest;
let mcp: Client;
const a = careApi(() => t);
let rackId: string;
let testSysId: string;
let rackNodeId: string;
let memberNodeId: string;

const mcpCall = async (name: string, args: Record<string, unknown>) => {
  const res = await mcp.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  if (res.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

/** Rejects if `p` hasn't settled in `ms`: a lock-up shows as a failure here, not as a hung test. */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} didn't finish in ${ms} ms`)), ms);
    }),
  ]);
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 8_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("Timed out waiting for condition");
}

beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  ingest = await startIngest(t.db, t.app.nodes!, t.app.log, t.app.bus);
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
  await a.ok("PATCH", "/api/settings", { developer_mode: true });

  const roomId = await a.room("Lab");
  rackId = (await a.ok("POST", "/api/racks", { location_id: roomId, name: "Sim Rack" }, 201)).id;
  testSysId = (
    await a.ok(
      "POST",
      "/api/systems",
      {
        location_id: roomId,
        rack_id: rackId,
        type: "dwc",
        name: "Test Tray 1",
        container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 },
        layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
      },
      201,
    )
  ).id;
  await t.db.update(system).set({ isTest: true }).where(eq(system.id, testSysId));

  // Spawn simulated rack master + bus_member nodes.
  const simRack = await a.ok("POST", "/api/dev/sims", { kind: "rack" }, 201);
  const simMember = await a.ok("POST", "/api/dev/sims", { kind: "bus_member" }, 201);
  rackNodeId = simRack.id;
  memberNodeId = simMember.id;
  expect(rackNodeId).toMatch(/^rz-rack-[0-9a-f]{6}$/);
  expect(memberNodeId).toMatch(/^rz-circ-[0-9a-f]{6}$/);

  // Wait for meta & initial safety payload to ingest.
  await waitFor(async () => {
    const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
    const m = await a.ok("GET", `/api/nodes/${memberNodeId}`);
    return (
      r.entities.length >= 6 && m.entities.length >= 2 && r.safety?.state === "ARMED" && m.safety?.state === "ARMED"
    );
  });

  // Adopt both onto the same rack.
  await a.ok("POST", `/api/nodes/${rackNodeId}/adopt`, {
    name: "Sim Rack Master",
    rack_id: rackId,
    bindings: [
      { entity_id: "leak_tray_1", target_type: "system", target_id: testSysId, role: "leak_tray" },
      { entity_id: "leak_floor", target_type: "rack", target_id: rackId, role: "floor_sentinel" },
    ],
  });
  await a.ok("POST", `/api/nodes/${memberNodeId}/adopt`, {
    name: "Sim Circulator",
    rack_id: rackId,
    bindings: [{ entity_id: "leak_base", target_type: "rack", target_id: rackId, role: "leak_base" }],
  });

  const key = await makeKey(t, "safety-reader");
  mcp = await mcpClient(t, key.token);
}, 60_000);

afterAll(async () => {
  await mcp?.close();
  await ingest?.stop();
  await t?.close();
});

describe("M5c simulated rack + bus_member end-to-end & read-only MCP tools", () => {
  it("rejects floor sentinel maintenance (WS-MNT-01), supports tray maintenance & wet-on-exit (WS-MNT-04)", async () => {
    const floorRes = await a.api("POST", `/api/safety/nodes/${rackNodeId}/maintenance`, {
      scope: "leak_floor",
      minutes: 30,
    });
    expect(floorRes.statusCode).toBe(400);

    // Start maintenance on leak_tray_1 for 30 min.
    await a.ok("POST", `/api/safety/nodes/${rackNodeId}/maintenance`, { scope: "leak_tray_1", minutes: 30 });
    await waitFor(async () => {
      const ov = await a.ok("GET", "/api/safety");
      const rk = ov.racks.find((r: { id: string }) => r.id === rackId);
      return rk?.state === "MAINT" && rk.active_maintenance.length === 1 ? rk : null;
    });

    // Drip tray 1 while muted -> stays MAINT (non-latching), and overview stays warn (not emergency) even if member enters BUS_LOST.
    await a.ok("POST", `/api/dev/sims/${rackNodeId}/safety`, { action: "wet", entity: "leak_tray_1" });
    // Two nodes publish on their own connections, so wait until the server has heard both: the member has lost the bus.
    await waitFor(async () => {
      const n = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      const m = await a.ok("GET", `/api/nodes/${memberNodeId}`);
      return n.safety?.state === "MAINT" && n.safety.sources.includes("leak_tray_1") && m.safety?.state === "BUS_LOST";
    });
    // Only this file's rack and nodes: the summary also counts nodes that other test files' simulators announce on
    // the shared broker (waiting here, then offline or tripped), so it isn't this test's to assert on.
    const duringMaintDrip = await a.ok("GET", "/api/safety");
    const ours = new Set([rackNodeId, memberNodeId]);
    const rk = duringMaintDrip.racks.find((r: { id: string }) => r.id === rackId);
    expect(rk).toMatchObject({ state: "MAINT", bus: "tripped", bus_disagreement: false });
    expect(duringMaintDrip.summary.emergency_nodes.filter((n: { id: string }) => ours.has(n.id))).toEqual([]);
    expect(rk.probes.filter((p: { status: string }) => p.status === "fault")).toEqual([]);
    expect(rk.nodes.map((n: { liveness: string }) => n.liveness)).toEqual(["online", "online"]);
    expect(duringMaintDrip.summary.active_maintenance).toBeGreaterThanOrEqual(1);

    // End maintenance while STILL wet -> enters latched TRIPPED (WS-MNT-04)!
    await a.ok("POST", `/api/safety/nodes/${rackNodeId}/maintenance`, { scope: "leak_tray_1", minutes: 0 });
    await waitFor(async () => {
      const n = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      return n.safety?.state === "TRIPPED" ? n : null;
    });

    // Silence buzzer for 15 min (WS-ALR-02).
    const sil = await a.ok("POST", `/api/safety/nodes/${rackNodeId}/silence`, { minutes: 15 });
    expect(sil.ok).toBe(true);

    // Ack while still wet MUST fail (WS-STP-07).
    const badAck = await a.api("POST", `/api/safety/nodes/${rackNodeId}/ack`, { scope: "latch" });
    expect(badAck.statusCode).toBeGreaterThanOrEqual(400);

    // Dry tray 1, then ack -> returns to ARMED!
    await a.ok("POST", `/api/dev/sims/${rackNodeId}/safety`, { action: "dry", entity: "leak_tray_1" });
    await a.ok("POST", `/api/safety/nodes/${rackNodeId}/ack`, { scope: "latch" });
    await waitFor(async () => {
      const n = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      return n.safety?.state === "ARMED" ? n : null;
    });
  });

  it("enforces per-node latch ack (WS-BUS-07) and per-sensor TEST mode (WS-VER-02)", async () => {
    // Member leak_base trips -> member TRIPPED, master also latches bus -> TRIPPED.
    await a.ok("POST", `/api/dev/sims/${memberNodeId}/safety`, { action: "wet", entity: "leak_base" });
    await waitFor(async () => {
      const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      const m = await a.ok("GET", `/api/nodes/${memberNodeId}`);
      return m.safety?.state === "TRIPPED" && r.safety?.state === "TRIPPED" && r.safety?.bus === "tripped";
    });

    // Dry member leak_base; ack MASTER alone -> master clears latch, but bus stays "tripped" until member is acked!
    await a.ok("POST", `/api/dev/sims/${memberNodeId}/safety`, { action: "dry", entity: "leak_base" });
    await a.ok("POST", `/api/safety/nodes/${rackNodeId}/ack`, { scope: "latch" });
    await waitFor(async () => {
      const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      return r.safety?.state === "ARMED" && r.safety?.bus === "tripped" ? r : null;
    });

    // Ack member -> bus returns "ok" on both!
    await a.ok("POST", `/api/safety/nodes/${memberNodeId}/ack`, { scope: "latch" });
    await waitFor(async () => {
      const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      const m = await a.ok("GET", `/api/nodes/${memberNodeId}`);
      return r.safety?.bus === "ok" && m.safety?.state === "ARMED" && m.safety?.bus === "ok";
    });

    // Per-sensor TEST mode (WS-VER-02): start on leak_tray_1, observe live SSE trigger without latching!
    const liveTriggers: LiveEvent[] = [];
    const off = t.app.bus.on((e) => {
      if (e.type === "live" && e.event.type === "sensor_test_trigger") liveTriggers.push(e.event);
    });
    try {
      await a.ok("POST", `/api/safety/nodes/${rackNodeId}/test-mode`, {
        action: "start",
        entity: "leak_tray_1",
        timeout_s: 300,
      });
      await waitFor(async () => {
        const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
        return r.safety?.state === "TEST" && r.safety.test_entity === "leak_tray_1" ? r : null;
      });
      await a.ok("POST", `/api/dev/sims/${rackNodeId}/safety`, { action: "wet", entity: "leak_tray_1" });
      await waitFor(async () => (liveTriggers.length > 0 ? liveTriggers[0] : null));
      expect(liveTriggers[0]).toMatchObject({
        type: "sensor_test_trigger",
        node_id: rackNodeId,
        entity_id: "leak_tray_1",
        result: "ok",
      });
      // Still in TEST, never tripped!
      const stillTest = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      expect(stillTest.safety?.state).toBe("TEST");
      await a.ok("POST", `/api/safety/nodes/${rackNodeId}/test-mode`, { action: "stop" });
      await waitFor(async () => {
        const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
        return r.safety?.state === "ARMED" ? r : null;
      });
    } finally {
      off();
    }

    // Record test & verify all safety.* activity actions were logged.
    await a.ok("POST", "/api/safety/tests", { node_id: rackNodeId, entity_id: "leak_tray_1", result: "passed" }, 201);
    const acts = await t.db.select().from(activity).where(eq(activity.targetId, rackNodeId));
    const actions = new Set(acts.map((x) => x.action));
    expect(actions.has("safety.maintenance")).toBe(true);
    expect(actions.has("safety.silence")).toBe(true);
    expect(actions.has("safety.ack")).toBe(true);
    expect(actions.has("safety.test_mode")).toBe(true);
    expect(actions.has("safety.test_record")).toBe(true);
  });

  it("doesn't lock up when the rack node and its bus member evaluate the bus at the same moment", async () => {
    // Each node's evaluation re-evaluates its rack peers; two at once used to wait on each other's queue forever,
    // after which every command to either node timed out until the server restarted.
    await within(
      Promise.all([t.app.sims.wake(rackNodeId), t.app.sims.wake(memberNodeId)]),
      5_000,
      "simultaneous evaluations",
    );
    // A trip on the member, then a burst of evaluations on both while it holds the bus.
    await a.ok("POST", `/api/dev/sims/${memberNodeId}/safety`, { action: "wet", entity: "leak_base" });
    await within(
      Promise.all(Array.from({ length: 6 }, (_, i) => t.app.sims.wake(i % 2 ? rackNodeId : memberNodeId))),
      5_000,
      "a burst of evaluations",
    );
    await waitFor(async () => {
      const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      const m = await a.ok("GET", `/api/nodes/${memberNodeId}`);
      return m.safety?.state === "TRIPPED" && r.safety?.state === "TRIPPED";
    });
    // Both queues still answer commands. The member acked first: the master's latch still holds the loop low, so
    // the member has lost the bus (WS-BUS-07b), and the two agree that it's tripped.
    await a.ok("POST", `/api/dev/sims/${memberNodeId}/safety`, { action: "dry", entity: "leak_base" });
    const capAck = await a.api("POST", `/api/safety/nodes/${memberNodeId}/ack`, { scope: "cap", entity: "pump" });
    expect(capAck.statusCode).toBeGreaterThanOrEqual(400);
    const memberAck = await within(
      a.api("POST", `/api/safety/nodes/${memberNodeId}/ack`, { scope: "latch" }),
      5_000,
      "member ack",
    );
    expect(memberAck.statusCode, memberAck.body).toBe(200);
    await waitFor(async () => {
      const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      const m = await a.ok("GET", `/api/nodes/${memberNodeId}`);
      return r.safety?.state === "TRIPPED" && m.safety?.state === "BUS_LOST" && m.safety.bus === "tripped";
    });
    const rackAck = await within(
      a.api("POST", `/api/safety/nodes/${rackNodeId}/ack`, { scope: "latch" }),
      5_000,
      "ack",
    );
    expect(rackAck.statusCode, rackAck.body).toBe(200);
    await waitFor(async () => {
      const r = await a.ok("GET", `/api/nodes/${rackNodeId}`);
      const m = await a.ok("GET", `/api/nodes/${memberNodeId}`);
      return r.safety?.state === "ARMED" && m.safety?.state === "ARMED" && r.safety.bus === "ok";
    });
  });

  it("exposes read-only MCP safety tools (get_safety_status, list_safety_tests) and no mutating safety tools", async () => {
    const tools = (await mcp.listTools()).tools.map((x) => x.name);
    expect(tools).toContain("get_safety_status");
    expect(tools).toContain("list_safety_tests");
    expect(tools).not.toContain("safety_ack");
    expect(tools).not.toContain("safety_silence");
    expect(tools).not.toContain("set_maintenance");

    const status = (await mcpCall("get_safety_status", {})) as {
      push_ready: boolean;
      racks: { id: string; state: string }[];
    };
    expect(status.push_ready).toBe(true);
    expect(status.racks.some((r) => r.id === rackId)).toBe(true);

    const tests = (await mcpCall("list_safety_tests", { node_id: rackNodeId })) as {
      tests: { entity_id: string; result: string }[];
    };
    expect(tests.tests.some((x) => x.entity_id === "leak_tray_1" && x.result === "passed")).toBe(true);
  });

  it("removing a simulated member refreshes the master's rack_peers", async () => {
    const peers = async () =>
      (await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, rackNodeId)))[0]?.desired.rack_peers;
    expect(await peers()).toContain(memberNodeId);
    await a.ok("DELETE", `/api/dev/sims/${memberNodeId}`, undefined, 204);
    expect(await peers()).not.toContain(memberNodeId);
  });
});
