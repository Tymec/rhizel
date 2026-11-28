import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, alert, binding, reservoir, site } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let c: Client;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  const key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown>) => {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return res.isError ? { isError: true as const, text } : { isError: false as const, json: JSON.parse(text) };
};
const okCall = async (name: string, args: Record<string, unknown>) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json;
};

async function unitWithDay(systemId: string) {
  const nid = nodeId("unit", 0x9a0000);
  await seedMeta(t, unitMeta(nid));
  const [res] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, systemId));
  await t.db.insert(binding).values({
    nodeId: nid,
    entityId: "ph",
    targetType: "reservoir",
    targetId: res!.id,
    role: "ph",
    validFrom: new Date(Date.now() - 2 * 86_400_000),
  });
  await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value)
    SELECT now() - (g * interval '1 minute'), ${nid}, 'ph', 6 + (g % 30)::float / 100 FROM generate_series(0, 1439) g`);
  return nid;
}

describe("sensor tools", () => {
  it("are listed", async () => {
    const names = (await c.listTools()).tools.map((x) => x.name);
    for (const n of ["list_alerts", "get_series", "ack_alert", "set_targets"]) expect(names).toContain(n);
  });

  it("get_system has the targets and the open alerts", async () => {
    const s = await h.tote(await h.room());
    await h.plant({ type: "site", id: s.sites[0]!.id });
    await t.db.insert(alert).values({
      scopeType: "system",
      scopeId: s.id,
      kind: "out_of_range",
      metric: "air_c",
      severity: "warning",
      openedAt: new Date(),
    });
    const r = await okCall("get_system", { id: s.id });
    expect(r.targets.find((x: { metric: string }) => x.metric === "ph")).toMatchObject({
      limits: { min: 5.8, max: 6.3 },
      from: "plants",
    });
    expect(r.alerts).toHaveLength(1);
  });

  it("list_alerts and ack_alert", async () => {
    const s = await h.tote(await h.room());
    const [a] = await t.db
      .insert(alert)
      .values({
        scopeType: "system",
        scopeId: s.id,
        kind: "out_of_range",
        metric: "air_c",
        severity: "critical",
        openedAt: new Date(),
      })
      .returning();
    const list = await okCall("list_alerts", { system_id: s.id, open_only: true });
    expect(list.alerts.map((x: { id: string }) => x.id)).toEqual([a!.id]);
    const acked = await okCall("ack_alert", { alert_id: a!.id });
    expect(acked.acked_at).not.toBeNull();
    const [act] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "alert.ack"), eq(activity.entryId, a!.id)));
    expect(act!.actorLabel).toBe("Claude Code");
  });

  it("get_series keeps it to 200 points, by system metric or by sensor, never both", async () => {
    const s = await h.tote(await h.room());
    const nid = await unitWithDay(s.id);
    const bySystem = await okCall("get_series", { system_id: s.id, metric: "ph", range: "24h" });
    expect(bySystem.points.length).toBeLessThanOrEqual(200);
    expect(bySystem.points.length).toBeGreaterThan(100);
    expect(bySystem.stats.max).toBeCloseTo(6.29, 5);
    const bySensor = await okCall("get_series", { node_id: nid, entity_id: "ph", range: "24h" });
    expect(bySensor.points.length).toBeLessThanOrEqual(200);
    expect((await call("get_series", { system_id: s.id, node_id: nid, metric: "ph", range: "24h" })).isError).toBe(
      true,
    );
    expect((await call("get_series", { range: "24h" })).isError).toBe(true);
  });

  it("set_targets sets and resets; water targets of a shared reservoir only on its own system", async () => {
    const r = await h.room();
    const a = await h.tote(r, { name: "Rack tote" });
    const b = await h.tote(r);
    const [res] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, a.id));
    await t.db.update(site).set({ reservoirId: res!.id }).where(eq(site.systemId, b.id));
    const set = await okCall("set_targets", { system_id: a.id, targets: { ph: { min: 5.6, max: 6.1 } } });
    expect(set.targets.find((x: { metric: string }) => x.metric === "ph")).toMatchObject({ from: "yours" });
    const refused = await call("set_targets", { system_id: b.id, targets: { ph: { min: 5.6, max: 6.1 } } });
    expect(refused.isError).toBe(true);
    expect(refused.isError && refused.text).toContain("Rack tote");
    const reset = await okCall("set_targets", { system_id: a.id, targets: { ph: null } });
    expect(reset.targets.find((x: { metric: string }) => x.metric === "ph").from).not.toBe("yours");
  });
});
