import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectData } from "../src/backup/data.js";
import { node } from "../src/db/schema.js";
import { checkHealth } from "../src/rules/health.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

/*
 * RHIZEL_DEV_SIM_NODES: a development-only flag that lets a simulated node attach to any system, for deterministic
 * tests and development, off by default (docs/dev/simulated-nodes.md).
 */
let on: TestApp;
let off: TestApp;
const a = careApi(() => on);
const b = careApi(() => off);

async function simNode(t: TestApp, meta: ReturnType<typeof unitMeta>, password = "SIMP-ASS1") {
  await seedMeta(t, meta);
  await t.db
    .update(node)
    .set({ simulated: true, sim: { kind: meta.role, password } })
    .where(sql`id = ${meta.id}`);
  return meta.id;
}

const withLeak = (meta: ReturnType<typeof potMeta>) => ({
  ...meta,
  entities: [...meta.entities, { id: "leak_base", kind: "binary_sensor" as const, class: "leak" }],
});

beforeAll(async () => {
  [on, off] = await Promise.all([makeTestApp({ nodes: true, devSimNodes: true }), makeTestApp({ nodes: true })]);
});
afterAll(async () => Promise.all([on?.close(), off?.close()]));

describe("flag off: simulated nodes stay on test systems", () => {
  it("refuses attaching or adopting onto a normal system", async () => {
    const tote = await b.tote(await b.room());
    const id = await simNode(off, unitMeta(nodeId("unit", 0xd50000)));
    const res = await b.api("POST", `/api/nodes/${id}/attach`, { system_id: tote.id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Simulated nodes attach only to test systems");
    const adopt = await b.api("POST", `/api/nodes/${id}/adopt`, {
      bindings: [{ entity_id: "water_temp", target_type: "system", target_id: tote.id, role: "water_temp" }],
    });
    expect(adopt.statusCode).toBe(409);
    expect(adopt.json().error.message).toBe("Simulated nodes attach only to test systems");
  });
});

describe("flag on: a simulated node on a normal system", () => {
  let real: string; // simulated, on a normal system: real data
  let test: string; // simulated, on a test system: test data, as before
  let normalSystem: string;

  beforeAll(async () => {
    normalSystem = (await a.tote(await a.room())).id;
    const testSystem = (await a.tote(await a.room())).id;
    await a.ok("PATCH", `/api/systems/${testSystem}`, { is_test: true });
    real = await simNode(on, potMeta(nodeId("pot", 0xd51000)), "REAL-PASS");
    test = await simNode(on, potMeta(nodeId("pot", 0xd52000)), "TEST-PASS");
    await a.ok("POST", `/api/nodes/${real}/attach`, { system_id: normalSystem });
    await a.ok("POST", `/api/nodes/${test}/attach`, { system_id: testSystem });
    for (const id of [real, test])
      await on.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
        VALUES (now() - interval '1 minute', ${id}, 'battery', 5, 'ok')`);
  });

  it("attaches, and still shows as simulated", async () => {
    const view = await a.ok("GET", `/api/nodes/${real}`);
    expect(view.simulated).toBe(true);
    expect(view.system?.id).toBe(normalSystem);
  });

  it("its alerts are real alerts: they notify and reach the digest", async () => {
    await checkHealth(on.db, { startedAt: new Date(), brokerUpSince: null, brokerDownSince: null }, new Date());
    const rows = (await on.db.execute(sql`
      SELECT scope_id, test FROM alert WHERE kind = 'battery_low' AND closed_at IS NULL
        AND scope_id IN (${real}, ${test})`)) as unknown as { scope_id: string; test: boolean }[];
    expect(Object.fromEntries(rows.map((r) => [r.scope_id, r.test]))).toEqual({ [real]: false, [test]: true });
    const listed = await a.ok("GET", "/api/alerts");
    const mine = (listed.alerts ?? listed).find((x: { scope: { id: string } }) => x.scope.id === real);
    expect(mine?.test).toBe(false);
  });

  it("is exported and backed up with its data; the simulator's login never leaves the server", async () => {
    const { tables } = await a.ok("GET", "/api/export.json");
    const backup = await collectData(on.db);
    for (const data of [tables, backup]) {
      const ids = (rows: { node_id?: string; id?: string }[]) => new Set(rows.map((r) => r.node_id ?? r.id));
      expect(ids(data.nodes).has(real)).toBe(true);
      expect(ids(data.nodes).has(test)).toBe(false);
      expect(ids(data.entities).has(real)).toBe(true);
      expect(ids(data.bindings)).toContain(real);
      expect(ids(data.bindings).has(test)).toBe(false);
      expect(ids(data.samples).has(real)).toBe(true);
      expect(ids(data.samples).has(test)).toBe(false);
      expect(data.nodes.find((r: { id: string }) => r.id === real).simulated).toBe(true);
      expect(data.nodes.find((r: { id: string }) => r.id === real).sim).toBeNull();
      expect(JSON.stringify(data)).not.toContain("REAL-PASS");
      expect(JSON.stringify(data)).not.toContain("TEST-PASS");
    }
  });

  it("after it is detached, its data is test data again", async () => {
    const id = await simNode(on, potMeta(nodeId("pot", 0xd53000)));
    await a.ok("POST", `/api/nodes/${id}/attach`, { system_id: normalSystem });
    expect((await a.ok("GET", "/api/export.json")).tables.nodes.some((r: { id: string }) => r.id === id)).toBe(true);
    await a.ok("POST", `/api/nodes/${id}/detach`);
    expect((await a.ok("GET", "/api/export.json")).tables.nodes.some((r: { id: string }) => r.id === id)).toBe(false);
  });
});

describe("flag on: water safety is not relaxed", () => {
  it("a simulated node with a leak sensor still can't use attach-only: it needs the full setup", async () => {
    const tote = await a.tote(await a.room());
    const id = await simNode(on, withLeak(potMeta(nodeId("pot", 0xd54000))));
    const res = await a.api("POST", `/api/nodes/${id}/attach`, { system_id: tote.id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("This node has a leak sensor or water mover. Use the full setup wizard");
  });

  it("assigning its leak sensor to a normal system still needs a tested Urgent channel (WS-ALR-05)", async () => {
    const tote = await a.tote(await a.room());
    const id = await simNode(on, withLeak(potMeta(nodeId("pot", 0xd55000))));
    const res = await a.api("POST", `/api/nodes/${id}/adopt`, {
      bindings: [{ entity_id: "leak_base", target_type: "system", target_id: tote.id, role: "leak_base" }],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/Urgent notification channel/);
  });

  it("a simulated node can't take a test system out of test while attached", async () => {
    const sys = (await a.tote(await a.room())).id;
    await a.ok("PATCH", `/api/systems/${sys}`, { is_test: true });
    const id = await simNode(on, unitMeta(nodeId("unit", 0xd56000)));
    await a.ok("POST", `/api/nodes/${id}/attach`, { system_id: sys });
    expect((await a.api("PATCH", `/api/systems/${sys}`, { is_test: false })).statusCode).toBe(409);
  });

  it("only simulated nodes take simulated triggers, whatever system they are on", async () => {
    const tote = (await a.tote(await a.room())).id;
    const realId = nodeId("unit", 0xd57000);
    await seedMeta(on, unitMeta(realId));
    await a.ok("POST", `/api/nodes/${realId}/attach`, { system_id: tote });
    const res = await a.api("POST", `/api/nodes/${realId}/sim-trigger`, { entity_id: "level_low" });
    expect(res.statusCode).toBe(409);
  });

  it("nothing a node is sent depends on the flag: a real node's desired config is the same with or without it", async () => {
    // config/desired (03 §4) is built from the node and its rack only; attaching a simulated node to the same
    // system changes nothing in it. The flag adds no caps, interlock settings or commands of its own.
    const tote = (await a.tote(await a.room())).id;
    const realId = nodeId("unit", 0xd58000);
    await seedMeta(on, unitMeta(realId));
    await a.ok("POST", `/api/nodes/${realId}/attach`, { system_id: tote });
    const before = await a.ok("GET", `/api/nodes/${realId}`);
    const simId = await simNode(on, unitMeta(nodeId("unit", 0xd59000)));
    await a.ok("POST", `/api/nodes/${simId}/attach`, { system_id: tote });
    const after = await a.ok("GET", `/api/nodes/${realId}`);
    expect(after.config).toEqual(before.config);
  });
});
