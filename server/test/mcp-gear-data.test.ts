import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, envReading } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
let token: string;
const { ok, room, vessel, tote, plant } = careApi(() => t);
const asked: string[] = [];
const opened: Client[] = [];

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  token = (await makeKey(t, "Claude Code")).token;
  c = await mcpClient(t, token);
});
afterAll(async () => {
  for (const x of opened) await x.close().catch(() => {});
  await c?.close();
  await t?.close();
});

const callOn = async (client: Client, name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return { isError: res.isError === true, text, json: () => JSON.parse(text) };
};
const call = (name: string, args: Record<string, unknown>) => callOn(c, name, args);
const okCall = async (name: string, args: Record<string, unknown>) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json();
};
async function formClient(answer?: ElicitResult) {
  const x = await mcpClient(t, token, answer ? { capabilities: { capabilities: { elicitation: {} } } } : {});
  if (answer)
    x.setRequestHandler(ElicitRequestSchema, async (req) => {
      asked.push(req.params.message);
      return answer;
    });
  opened.push(x);
  return x;
}

describe("gear data over MCP", () => {
  it("has log_env_reading and no light_display tool", async () => {
    const names = (await c.listTools()).tools.map((x) => x.name);
    expect(names).toContain("log_env_reading");
    expect(names.filter((n) => /display|settings/.test(n))).toEqual([]);
  });

  it("add_equipment takes the state; list_equipment shows it with used_watts and latest_probe", async () => {
    const r = await room();
    const lamp = await okCall("add_equipment", {
      location_id: r,
      kind: "light",
      name: "Lamp",
      watts: 200,
      level: 20,
      on_at: "06:00",
      off_at: "22:00",
    });
    expect(lamp).toMatchObject({ level: 20, hours_per_day: 16, used_watts: 40 });
    const heater = await okCall("add_equipment", { location_id: r, kind: "heater", name: "Mat", setpoint_c: 27 });
    await okCall("log_env_reading", { target_type: "equipment", target_id: heater.id, metric: "probe_c", value: 25.5 });
    const list = await okCall("list_equipment", { location_id: r });
    expect(list.find((e: { name: string }) => e.name === "Mat")).toMatchObject({
      setpoint_c: 27,
      latest_probe: { value: 25.5 },
    });
    expect(list.find((e: { name: string }) => e.name === "Lamp")).toMatchObject({ level: 20, used_watts: 40 });
  });

  it("update_equipment refuses a first level without watts and says why", async () => {
    const e = await okCall("add_equipment", { location_id: await room(), kind: "light", name: "L", watts: 40 });
    const bad = await call("update_equipment", { equipment_id: e.id, level: 20 });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/full power/);
    const fine = await okCall("update_equipment", { equipment_id: e.id, level: 20, watts: 200 });
    expect(fine.used_watts).toBe(40);
  });

  it("log_env_reading: lux on a plant and a tray (batch), wrong pairings refused, logged under the key", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "capsicum-annuum" });
    const before = (await t.db.select().from(activity)).length;
    const rd = await okCall("log_env_reading", { target_type: "plant", target_id: p.id, metric: "lux", value: 23000 });
    expect(rd).toMatchObject({ value: 23000, metric: "lux" });
    const rows = (await t.db.select().from(activity)).slice(before);
    expect(rows.map((x) => x.action)).toEqual(["env_reading.create"]);
    expect(rows[0]).toMatchObject({ actorType: "assistant", actorLabel: "Claude Code" });
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 9 },
      201,
    );
    const batch = await ok("POST", "/api/seed-batches", { vessel_id: v.id, packet_id: packet.id, sown_count: 3 }, 201);
    expect(
      await okCall("log_env_reading", { target_type: "batch", target_id: batch.id, metric: "lux", value: 9000 }),
    ).toMatchObject({
      target_type: "vessel",
    });
    const wrong = await call("log_env_reading", {
      target_type: "plant",
      target_id: p.id,
      metric: "probe_c",
      value: 20,
    });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toMatch(/equipment/);
  });

  it("get_plant light, get_vessel / get_system / list_places lux", async () => {
    const r = await room();
    const s = await tote(r);
    const v = await vessel(r);
    const a = await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "ficus-elastica", stage: "growing" });
    await ok(
      "POST",
      "/api/equipment",
      { location_id: r, kind: "light", name: "L", whole_room: true, hours_per_day: 16 },
      201,
    );
    await okCall("log_env_reading", { target_type: "vessel", target_id: v.id, metric: "lux", value: 4000 });
    await okCall("log_env_reading", { target_type: "system", target_id: s.id, metric: "lux", value: 5000 });
    await okCall("log_env_reading", { target_type: "area", target_id: a.id, metric: "lux", value: 6000 });
    await okCall("log_env_reading", { target_type: "plant", target_id: p.id, metric: "lux", value: 12000 });
    const plantView = await okCall("get_plant", { id: p.id });
    expect(plantView.light).toMatchObject({ lux: 12000, verdict: "in_range", range: [10000, 20000], dli: 10 });
    expect((await okCall("get_vessel", { id: v.id })).lux).toMatchObject({ value: 4000 });
    expect((await okCall("get_system", { id: s.id })).lux).toMatchObject({ value: 5000 });
    const places = await okCall("list_places", {});
    const shelf = places.rooms.find((x: { id: string }) => x.id === r).areas[0];
    expect(shelf.lux).toMatchObject({ value: 6000 });
  });

  it("get_series: hand readings by target, and the bad argument mixes", async () => {
    const r = await room();
    const v = await vessel(r);
    const s = await tote(r);
    const h = await okCall("add_equipment", { location_id: r, kind: "heater", name: "Mat" });
    for (const value of [1000, 2000])
      await okCall("log_env_reading", { target_type: "vessel", target_id: v.id, metric: "lux", value });
    await okCall("log_env_reading", { target_type: "equipment", target_id: h.id, metric: "probe_c", value: 24 });
    const lux = await okCall("get_series", { target_type: "vessel", target_id: v.id, metric: "lux", range: "7d" });
    expect(lux.points.map((x: { value: number; source: string }) => [x.value, x.source])).toEqual([
      [1000, "hand"],
      [2000, "hand"],
    ]);
    expect(lux.stats).toMatchObject({ n: 2, min: 1000, max: 2000, avg: 1500 });
    const probe = await okCall("get_series", {
      target_type: "equipment",
      target_id: h.id,
      metric: "probe_c",
      range: "24h",
    });
    expect(probe.points).toHaveLength(1);
    expect((await call("get_series", { system_id: s.id, metric: "lux", range: "7d" })).isError).toBe(true);
    expect(
      (await call("get_series", { system_id: s.id, metric: "ph", target_type: "vessel", target_id: v.id, range: "7d" }))
        .isError,
    ).toBe(true);
    expect(
      (await call("get_series", { target_type: "equipment", target_id: h.id, metric: "lux", range: "7d" })).isError,
    ).toBe(true);
  });

  it("delete_reading takes an env reading id: a yes deletes, a no or no forms leaves it", async () => {
    const r = await room();
    const v = await vessel(r, { name: "Seed tray A" });
    const rd = await okCall("log_env_reading", {
      target_type: "vessel",
      target_id: v.id,
      metric: "lux",
      value: 23000,
      at: "2026-12-03T10:00:00Z",
    });
    const left = async () => (await t.db.select().from(envReading).where(eq(envReading.id, rd.id))).length;
    for (const x of [
      await formClient({ action: "decline" }),
      await formClient({ action: "accept", content: { confirm: false } }),
      await formClient(),
    ])
      expect((await callOn(x, "delete_reading", { id: rd.id })).isError).toBe(true);
    expect(await left()).toBe(1);
    const res = await callOn(await formClient({ action: "accept", content: { confirm: true } }), "delete_reading", {
      id: rd.id,
    });
    expect(res.isError, res.text).toBe(false);
    expect(asked.at(-1)).toMatch(
      /Delete the light reading 23,000 lx on Seed tray A from 3 Dec\? This can't be undone\./,
    );
    expect(await left()).toBe(0);
  });

  it("delete_equipment and delete_area say how many readings go with them", async () => {
    const r = await room();
    const h = await okCall("add_equipment", { location_id: r, kind: "heater", name: "Mat" });
    for (const value of [24, 25])
      await okCall("log_env_reading", { target_type: "equipment", target_id: h.id, metric: "probe_c", value });
    const a = await ok("POST", "/api/areas", { location_id: r, name: "Sill" }, 201);
    await okCall("log_env_reading", { target_type: "area", target_id: a.id, metric: "lux", value: 900 });
    const yes = await formClient({ action: "accept", content: { confirm: true } });
    expect((await callOn(yes, "delete_equipment", { equipment_id: h.id })).isError).toBe(false);
    expect(asked.at(-1)).toMatch(/Its 2 readings go too\. This can't be undone\./);
    expect((await callOn(yes, "delete_area", { area_id: a.id })).isError).toBe(false);
    expect(asked.at(-1)).toMatch(/Its 1 reading goes too\.$/);
    expect(await t.db.select().from(envReading).where(eq(envReading.targetId, h.id))).toEqual([]);
    expect(await t.db.select().from(envReading).where(eq(envReading.targetId, a.id))).toEqual([]);
  });
});
