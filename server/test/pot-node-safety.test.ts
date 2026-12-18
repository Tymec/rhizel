import type { Meta } from "@rhizel/protocol";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alert, node, reservoir } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { RulesEngine } from "../src/rules/engine.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta } from "./nodeHelpers.js";

// Spec 06 WS-DET-04: a pot node moves no water, so its float is never a safety level.

let t: TestApp;
const h = careApi(() => t);
let bus: EventBus;
let engine: RulesEngine;
let clock = new Date();

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  bus = new EventBus();
  engine = new RulesEngine({
    db: t.db,
    config: t.app.config,
    bus,
    log: { warn() {}, debug() {} },
    notify: async () => {},
    now: () => clock,
  });
  engine.start();
});
afterAll(async () => {
  engine?.stop();
  await t?.close();
});

const T0 = Date.now() - 6 * 3600_000;
const at = (min: number) => new Date(T0 + min * 60_000);

/** A battery pot node with a float and a water probe. */
const potFloatMeta = (id: string): Meta => ({
  v: 1,
  id,
  role: "pot",
  power: "battery",
  report_s: 10_800,
  entities: [
    { id: "level_pot", kind: "binary_sensor", class: "water_level" },
    { id: "water_temp", kind: "sensor", class: "temperature", unit: "°C" },
    { id: "battery", kind: "sensor", class: "battery", unit: "%" },
  ],
});

async function potNode(type: "kratky" | "hydroculture" | "water_culture") {
  const nid = nodeId("pot", 0xf30000);
  await seedMeta(t, potFloatMeta(nid));
  const sys = await h.pot(await h.room(), { type, name: `Pot ${nid.slice(-4)}` });
  return { nid, sysId: sys.id };
}

const adopt = (nid: string, sysId: string, roles: { level_pot: string; water_temp?: string }) =>
  h.api("POST", `/api/nodes/${nid}/adopt`, {
    bindings: [
      { entity_id: "level_pot", target_type: "system", target_id: sysId, role: roles.level_pot },
      ...(roles.water_temp
        ? [{ entity_id: "water_temp", target_type: "system", target_id: sysId, role: roles.water_temp }]
        : []),
    ],
  });

async function adopted(type: "kratky" | "hydroculture" | "water_culture") {
  const p = await potNode(type);
  const res = await adopt(p.nid, p.sysId, { level_pot: "level_pot", water_temp: "water_temp" });
  expect(res.statusCode, res.body).toBe(200);
  await t.db.update(node).set({ conn: "online" }).where(eq(node.id, p.nid));
  return p;
}

async function feed(nid: string, entityId: string, value: number, min: number) {
  clock = at(min);
  const row = { time: at(min), nodeId: nid, entityId, value, quality: "ok", data: null };
  await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
    VALUES (${row.time.toISOString()}::timestamptz, ${nid}, ${entityId}, ${value}, 'ok') ON CONFLICT DO NOTHING`);
  bus.emit({ type: "sample", row });
  await engine.idle();
}

/** Open alerts on the system or its reservoir. */
async function openAlerts(sysId: string) {
  const res = await t.db.select({ id: reservoir.id }).from(reservoir).where(eq(reservoir.systemId, sysId));
  return t.db
    .select()
    .from(alert)
    .where(and(inArray(alert.scopeId, [sysId, ...res.map((r) => r.id)]), isNull(alert.closedAt)));
}

describe("pot float roles", () => {
  for (const role of ["level_low", "level_critical"]) {
    it(`refuses binding level_pot with role ${role}`, async () => {
      const p = await potNode("kratky");
      const res = await adopt(p.nid, p.sysId, { level_pot: role });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toBe("A pot float can't be a safety level");
    });
  }

  it("refuses it on the bindings edit too", async () => {
    const p = await adopted("kratky");
    const res = await h.api("PUT", `/api/nodes/${p.nid}/bindings`, {
      bindings: [{ entity_id: "level_pot", target_type: "system", target_id: p.sysId, role: "level_critical" }],
    });
    expect(res.statusCode).toBe(409);
  });

  it("accepts level_pot with role level_pot on a kratky pot", async () => {
    await adopted("kratky");
  });

  it("a level_pot false sample never opens a level or out_of_range alert", async () => {
    const p = await adopted("kratky");
    for (const m of [0, 15, 30]) await feed(p.nid, "level_pot", 0, m);
    expect(await openAlerts(p.sysId)).toHaveLength(0);
  });

  for (const role of ["level_low", "level_critical"] as const) {
    it(`a legacy level_pot binding with role ${role} (from before the refusal) still opens no alert`, async () => {
      const p = await adopted("kratky");
      // Straight into the table, past the routes' 409: only the engine's own guard stands in the way.
      await t.db.execute(sql`UPDATE binding SET role = ${role}
        WHERE node_id = ${p.nid} AND entity_id = 'level_pot' AND valid_to IS NULL`);
      for (const m of [0, 15, 30]) await feed(p.nid, "level_pot", 0, m);
      expect(await openAlerts(p.sysId)).toHaveLength(0);
    });
  }
});

describe("water temperature on passive pots", () => {
  it("opens no built-in alert on a hydroculture pot", async () => {
    const p = await adopted("hydroculture");
    for (const m of [100, 105, 110, 115]) await feed(p.nid, "water_temp", 28, m);
    expect(await openAlerts(p.sysId)).toHaveLength(0);
  });

  it("opens no built-in alert on a water culture pot", async () => {
    const p = await adopted("water_culture");
    for (const m of [100, 105, 110, 115]) await feed(p.nid, "water_temp", 28, m);
    expect(await openAlerts(p.sysId)).toHaveLength(0);
  });

  it("still alerts on a hydroculture pot when the grower set a target", async () => {
    const p = await adopted("hydroculture");
    await h.ok("PUT", `/api/systems/${p.sysId}/targets`, { water_c: { min: 15, max: 24 } });
    for (const m of [200, 205, 210, 215]) await feed(p.nid, "water_temp", 28, m);
    const open = await openAlerts(p.sysId);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ kind: "out_of_range", metric: "water_c", severity: "warning" });
  });

  it("keeps the built-in alert on a kratky pot", async () => {
    const p = await adopted("kratky");
    for (const m of [300, 305, 310, 315]) await feed(p.nid, "water_temp", 28, m);
    const open = await openAlerts(p.sysId);
    expect(open.map((a) => a.metric)).toEqual(["water_c"]);
  });
});
