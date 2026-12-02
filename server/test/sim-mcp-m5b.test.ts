import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nodeConfig } from "../src/db/schema.js";
import { type Ingest, startIngest } from "../src/ingest/client.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let ingest: Ingest;
const a = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  ingest = await startIngest(t.db, t.app.nodes!, t.app.log, t.app.bus);
  await a.ok("PATCH", "/api/settings", { developer_mode: true });
}, 60_000);

afterAll(async () => {
  await t?.app.sims.close();
  await ingest?.stop();
  await t?.close();
});

describe("M5b simulator & end-to-end RPC/calibration/trigger", () => {
  it("handles identify, test-light, 2-point pH calibration, sim-trigger and config sync on a simulated unit node", async () => {
    const sim = await a.ok("POST", "/api/dev/sims", { kind: "unit" }, 201);
    const id = sim.id as string;

    // Wait briefly for sim node to come online and subscribe to cmd
    for (let i = 0; i < 30; i++) {
      const n = await a.ok("GET", `/api/nodes/${id}`);
      if (n.liveness === "online") break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const idRes = await a.ok("POST", `/api/nodes/${id}/identify`, { seconds: 5 });
    expect(idRes.ok).toBe(true);

    const lightRes = await a.ok("POST", `/api/nodes/${id}/test-light`, { state: "attention", seconds: 3 });
    expect(lightRes.ok).toBe(true);
    expect(lightRes.color).toBe("#3b82f6");

    // Full 2-point pH calibration against simulated unit node
    const st = await a.ok("POST", `/api/nodes/${id}/calibrate`, { entity_id: "ph", step: "start" });
    expect(st.data.timeout_s).toBe(600);
    const c1 = await a.ok("POST", `/api/nodes/${id}/calibrate`, { entity_id: "ph", step: "capture", buffer: 4.01 });
    expect(c1.data.points_captured).toEqual([4.01]);
    const c2 = await a.ok("POST", `/api/nodes/${id}/calibrate`, { entity_id: "ph", step: "capture", buffer: 7.0 });
    expect(c2.data.points_captured).toEqual([4.01, 7.0]);
    const committed = await a.ok("POST", `/api/nodes/${id}/calibrate`, { entity_id: "ph", step: "commit" });
    expect(committed.calibration.slope_pct).toBeCloseTo(97.4, 1);

    const cals = await a.ok("GET", `/api/nodes/${id}/calibrations`);
    expect(cals).toHaveLength(1);

    // sim-trigger flips level_low for WS-VER-01b
    const trig = await a.ok("POST", `/api/nodes/${id}/sim-trigger`, { entity_id: "level_low" });
    expect(trig.ok).toBe(true);
    expect(trig.entity_id).toBe("level_low");

    // PATCH chem_s -> simulated unit node echoes config/reported
    await a.ok("PATCH", `/api/nodes/${id}`, { chem_s: 120 });
    let synced = false;
    for (let i = 0; i < 30; i++) {
      const [cfg] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, id));
      if (cfg && cfg.reportedRev === cfg.rev) {
        synced = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(synced).toBe(true);
  }, 30_000);
});
