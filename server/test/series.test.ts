import type { SeriesView } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { binding, node, nodeEvent, reservoir } from "../src/db/schema.js";
import { rollUp } from "../src/ingest/rollups.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(() => t?.close());

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000);

/** One value a minute for `minutes`, ending now: 6.0 + a slow wave. */
async function fill(nid: string, entity: string, minutes: number) {
  await t.db.execute(sql`
    INSERT INTO sample (time, node_id, entity_id, value)
    SELECT now() - (g * interval '1 minute'), ${nid}, ${entity}, 6 + ((g % 60)::float / 100)
    FROM generate_series(0, ${minutes - 1}) g ON CONFLICT DO NOTHING`);
}

async function unitOn(systemId: string, from: Date, to: Date | null = null) {
  const nid = nodeId("unit", 0xf10000);
  await seedMeta(t, unitMeta(nid), ago(3 * 24 * 60));
  await t.db.update(node).set({ status: "attached" }).where(eq(node.id, nid));
  const [res] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, systemId));
  for (const e of ["ph", "water_temp", "level_low"])
    await t.db.insert(binding).values({
      nodeId: nid,
      entityId: e,
      targetType: "reservoir",
      targetId: res!.id,
      role: e,
      validFrom: from,
      validTo: to,
    });
  return nid;
}

describe("node sensor series", () => {
  it("24 h: raw values, at most 2000 points, ending with the newest", async () => {
    const s = await h.tote(await h.room());
    const nid = await unitOn(s.id, ago(3 * 24 * 60));
    await fill(nid, "ph", 2 * 24 * 60);
    const v: SeriesView = await h.ok("GET", `/api/nodes/${nid}/entities/ph/series?range=24h`);
    expect(v.points.length).toBeGreaterThan(1000);
    expect(v.points.length).toBeLessThanOrEqual(2000);
    expect(v.points[0]![0]).toBeGreaterThanOrEqual(NOW - 24 * 3600_000 - 60_000);
    expect(v.points.at(-1)![0]).toBeGreaterThan(NOW - 2 * 60_000);
    expect(v.binary).toBe(false);
    expect(v.stats!.min).toBeCloseTo(6, 5);
    expect(v.stats!.max).toBeCloseTo(6.59, 5);
  });

  it("7 d: 5-minute averages plus what came in since the last one", async () => {
    const s = await h.tote(await h.room());
    const nid = await unitOn(s.id, ago(3 * 24 * 60));
    await fill(nid, "ph", 2 * 24 * 60);
    await rollUp(t.db, new Date(NOW - 10 * 60_000), { lookback: "31 days" });
    const v: SeriesView = await h.ok("GET", `/api/nodes/${nid}/entities/ph/series?range=7d`);
    const steps = v.points.slice(1, 50).map((p, i) => p[0] - v.points[i]![0]);
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(5 * 60_000);
    expect(v.points.length).toBeLessThanOrEqual(2000);
    expect(v.points.at(-1)![0]).toBeGreaterThan(NOW - 5 * 60_000);
  });

  it("a water level is a step series; offline time is a gap; values not ok are holes", async () => {
    const s = await h.tote(await h.room());
    const nid = await unitOn(s.id, ago(3 * 24 * 60));
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality) VALUES
      (${ago(120).toISOString()}::timestamptz, ${nid}, 'level_low', 0, 'ok'),
      (${ago(60).toISOString()}::timestamptz, ${nid}, 'level_low', 1, 'ok'),
      (${ago(30).toISOString()}::timestamptz, ${nid}, 'level_low', 1, 'fault')`);
    await t.db.insert(nodeEvent).values([
      { nodeId: nid, type: "went_offline", time: ago(100) },
      { nodeId: nid, type: "came_online", time: ago(80) },
    ]);
    const v: SeriesView = await h.ok("GET", `/api/nodes/${nid}/entities/level_low/series?range=24h`);
    expect(v.binary).toBe(true);
    expect(v.points.map((p) => p[1])).toEqual([0, 1, null]);
    expect(v.gaps).toEqual([[ago(100).getTime(), ago(80).getTime()]]);
  });

  it("unknown sensors are not found", async () => {
    const s = await h.tote(await h.room());
    const nid = await unitOn(s.id, ago(60));
    expect((await h.api("GET", `/api/nodes/${nid}/entities/nope/series?range=24h`)).statusCode).toBe(404);
    expect((await h.api("GET", `/api/nodes/${nid}/entities/ph/series?range=2w`)).statusCode).toBe(400);
  });
});

describe("system series", () => {
  it("follows the node across a move, with hand readings, care and the target band", async () => {
    const r = await h.room();
    const a = await h.tote(r);
    const b = await h.tote(r);
    const moved = ago(12 * 60);
    const nid = await unitOn(a.id, ago(3 * 24 * 60), moved);
    const [resB] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, b.id));
    for (const e of ["ph", "water_temp", "level_low"])
      await t.db
        .insert(binding)
        .values({ nodeId: nid, entityId: e, targetType: "reservoir", targetId: resB!.id, role: e, validFrom: moved });
    await fill(nid, "ph", 24 * 60);
    await h.ok(
      "POST",
      "/api/readings",
      { scope_type: "system", scope_id: a.id, ph: 6.1, at: ago(20 * 60).toISOString() },
      201,
    );
    await h.ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: a.id, kind: "ph_adjust", at: ago(19 * 60).toISOString() },
      201,
    );
    await h.ok("PUT", `/api/systems/${a.id}/targets`, { ph: { min: 5.8, max: 6.2 } });

    const onA: SeriesView = await h.ok("GET", `/api/systems/${a.id}/series?metric=ph&range=24h`);
    const onB: SeriesView = await h.ok("GET", `/api/systems/${b.id}/series?metric=ph&range=24h`);
    expect(onA.points.at(-1)![0]).toBeLessThan(moved.getTime());
    expect(onB.points[0]![0]).toBeGreaterThanOrEqual(moved.getTime());
    expect(onA.manual).toEqual([[ago(20 * 60).getTime(), 6.1]]);
    expect(onA.care).toEqual([{ t: ago(19 * 60).getTime(), kind: "ph_adjust" }]);
    expect(onA.limits).toEqual({ min: 5.8, max: 6.2 });
    expect(onB.manual).toEqual([]);
  });

  it("a node attached minutes ago already shows on the 7 d and 30 d charts", async () => {
    const s = await h.tote(await h.room());
    const nid = await unitOn(s.id, ago(3));
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES
      (${ago(2).toISOString()}::timestamptz, ${nid}, 'ph', 6.1), (${ago(1).toISOString()}::timestamptz, ${nid}, 'ph', 6.3)`);
    for (const range of ["7d", "30d", "1y"]) {
      const v: SeriesView = await h.ok("GET", `/api/systems/${s.id}/series?metric=ph&range=${range}`);
      expect([range, v.points.length > 0]).toEqual([range, true]);
    }
  });

  it("refuses an unknown metric", async () => {
    const s = await h.tote(await h.room());
    expect((await h.api("GET", `/api/systems/${s.id}/series?metric=level&range=24h`)).statusCode).toBe(400);
  });
});
