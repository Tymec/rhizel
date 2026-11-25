import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { node, nodeEvent } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
});
afterAll(async () => t?.close());

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const put = (nid: string, entity: string, value: number | null, at: string, data: object | null = null) =>
  t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, data)
    VALUES (${at}::timestamptz, ${nid}, ${entity}, ${value}, ${data ? JSON.stringify(data) : null}::jsonb)`);
const attachUnit = async () => {
  const nid = nodeId("unit", 0xb10000);
  await seedMeta(t, unitMeta(nid));
  const sys = await h.tote(await h.room());
  await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: sys.id });
  await t.db.update(node).set({ conn: "online" }).where(sql`${node.id} = ${nid}`);
  await backdate(nid);
  return { nid, sys };
};
/** As if attached two days ago, so values from the last two days count. */
const backdate = (nid: string) =>
  t.db.execute(sql`UPDATE binding SET valid_from = now() - interval '2 days' WHERE node_id = ${nid}`);
const latest = (id: string) => h.ok("GET", `/api/readings/latest?scope_type=system&scope_id=${id}`);

describe("readings card", () => {
  it("shows the newest of hand-logged and node values, with where each came from", async () => {
    const { nid, sys } = await attachUnit();
    await h.ok(
      "POST",
      "/api/readings",
      { scope_type: "system", scope_id: sys.id, ph: 5.9, ec: 1.4, at: ago(24 * 60) },
      201,
    );
    await put(nid, "ph", 6.4, ago(2));
    await put(nid, "water_temp", 21.3, ago(1));
    const r = await latest(sys.id);
    expect(r.ph).toMatchObject({ value: 6.4, source: "node", node_id: nid, stale: false });
    expect(r.ec).toMatchObject({ value: 1.4, source: "manual" });
    expect(r.water_c).toMatchObject({ value: 21.3, source: "node" });
  });

  it("a hand-logged value newer than the node's wins; an old node value is stale", async () => {
    const { nid, sys } = await attachUnit();
    await put(nid, "ph", 6.4, ago(60));
    await put(nid, "ec", 1.9, ago(60));
    await h.ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.0 }, 201);
    const r = await latest(sys.id);
    expect(r.ph).toMatchObject({ value: 6.0, source: "manual" });
    expect(r.ec).toMatchObject({ value: 1.9, source: "node", stale: true });
  });

  it("values from while it was waiting count on its first system; after a move, only the new system's", async () => {
    const nid = nodeId("pot", 0xb30000);
    await seedMeta(t, potMeta(nid));
    // A battery node reports once while waiting, then sleeps for hours.
    await put(nid, "soil_moisture", 44, ago(10));
    const first = await h.pot(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: first.id });
    const [card] = await h.ok("GET", `/api/systems/${first.id}/nodes`);
    expect(card.values.find((v: { entity_id: string }) => v.entity_id === "soil_moisture")).toMatchObject({
      value: 44,
    });
    // Moved: the new system doesn't show what it measured on the first one.
    const second = await h.pot(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: second.id });
    const [moved] = await h.ok("GET", `/api/systems/${second.id}/nodes`);
    expect(moved.values.find((v: { entity_id: string }) => v.entity_id === "soil_moisture")).toBeUndefined();
  });

  it("values after detaching don't count", async () => {
    const { nid, sys } = await attachUnit();
    await h.ok("POST", `/api/nodes/${nid}/detach`);
    await put(nid, "ec", 2.2, ago(0));
    expect((await latest(sys.id)).ec).toBeUndefined();
  });

  it("node values never open an adjust task (M2 only shows them)", async () => {
    const { nid } = await attachUnit();
    await put(nid, "ph", 9.5, ago(1));
    const tasks = JSON.stringify(await h.ok("GET", "/api/tasks"));
    expect(tasks).not.toContain("ph_adjust");
  });
});

describe("node card", () => {
  it("lists each attached node with its status and the values the readings card doesn't show", async () => {
    const { nid, sys } = await attachUnit();
    await put(nid, "level_low", 1, ago(1));
    await put(nid, "level_critical", 0, ago(1));
    await put(nid, "ph", 6.1, ago(1));
    const [card] = await h.ok("GET", `/api/systems/${sys.id}/nodes`);
    expect(card).toMatchObject({ id: nid, liveness: "online", simulated: false });
    expect(card.values.map((v: { entity_id: string }) => v.entity_id).sort()).toEqual(["level_critical", "level_low"]);
    expect(card.values.find((v: { entity_id: string }) => v.entity_id === "level_low")).toMatchObject({ value: true });
  });

  it("a pot node on a soil pot: air, light, soil, battery", async () => {
    const nid = nodeId("pot", 0xb20000);
    await seedMeta(t, potMeta(nid));
    const pot = await h.pot(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: pot.id });
    await backdate(nid);
    await put(nid, "soil_moisture", 44, ago(5));
    await put(nid, "battery", 82, ago(5), { volts: 3.91 });
    const [card] = await h.ok("GET", `/api/systems/${pot.id}/nodes`);
    expect(card.battery_pct).toBe(82);
    expect(card.values.find((v: { entity_id: string }) => v.entity_id === "soil_moisture")).toMatchObject({
      value: 44,
      unit: "%",
      class: "moisture",
    });
  });

  it("a system without nodes has an empty list", async () => {
    expect(await h.ok("GET", `/api/systems/${(await h.tote(await h.room())).id}/nodes`)).toEqual([]);
  });
});

describe("system history", () => {
  it("shows attach, came online and went offline, once each", async () => {
    const { nid, sys } = await attachUnit();
    await t.db.insert(nodeEvent).values([
      { nodeId: nid, type: "came_online", time: new Date() },
      { nodeId: nid, type: "went_offline", time: new Date() },
      { nodeId: nid, type: "boot", time: new Date() },
    ]);
    const events = await h.ok("GET", `/api/systems/${sys.id}/timeline`);
    const kinds = events
      .filter((e: { kind: string }) => e.kind === "node_event")
      .map((e: { data: { type: string } }) => e.data.type)
      .sort();
    expect(kinds).toEqual(["attached", "came_online", "went_offline"]);
  });
});
