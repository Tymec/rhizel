import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const { ok, room, tote, plant, vessel } = careApi(() => t);
let ids: { r: string; shelf: string; tray: string; sys: string; basil: string; batch: string; young: string };

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  const r = await room("Bedroom");
  const shelf = (await ok("POST", "/api/areas", { location_id: r, name: "Top shelf", kind: "shelf" }, 201)).id;
  const tray = (await vessel(r, { name: "Seed tray", area_id: shelf })).id;
  const sys = (await tote(r, { name: "Pepper tote", area_id: shelf })).id;
  const basil = (await tote(r, { name: "Basil tote" })).id;
  const packet = await ok(
    "POST",
    "/api/packets",
    { species_id: "capsicum-annuum", cultivar: "Jalapeño", count_kind: "exact", count: 30 },
    201,
  );
  const batch = (
    await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: tray, packet_id: packet.id, sown_count: 12, sown_at: "2026-12-02" },
      201,
    )
  ).id;
  await ok("POST", `/api/seed-batches/${batch}/counts`, { sprouted: 9, alive: 8 });
  const young = (await plant({ type: "vessel", id: tray }, { name: "Early sprout", stage: "seedling" })).id;
  await ok("POST", "/api/equipment", { location_id: r, kind: "fan", name: "Room fan", whole_room: true }, 201);
  ids = { r, shelf, tray, sys, basil, batch, young };
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as { type: string; text: string }[])[0]!.text;
  if (res.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

describe("MCP reads with areas", () => {
  it("get_vessel: room, area, batches, plants, what affects it, care", async () => {
    const tools = (await c.listTools()).tools;
    expect(tools.find((x) => x.name === "get_vessel")?.annotations?.readOnlyHint).toBe(true);
    const got = await call("get_vessel", { id: ids.tray });
    expect(got.vessel).toMatchObject({
      name: "Seed tray",
      room: { id: ids.r, name: "Bedroom" },
      area: { id: ids.shelf, name: "Top shelf" },
      kind: "cube_tray",
      status: "active",
    });
    expect(got.batches.active).toEqual([
      expect.objectContaining({ id: ids.batch, cultivar: "Jalapeño", sown_count: 12, sprouted: 9, alive: 8 }),
    ]);
    expect(got.batches.recent).toEqual([]);
    expect(got.plants).toEqual([expect.objectContaining({ id: ids.young, name: "Early sprout" })]);
    expect(got.affected_by).toEqual([expect.objectContaining({ via: "room", via_name: "Bedroom" })]);
    expect(got.care).toBeDefined();
    expect(Array.isArray(got.recent_care)).toBe(true);
  });

  it("find returns areas, vessel contents, and the area in where", async () => {
    const areas = (await call("find", { query: "top", kinds: ["area"] })).matches;
    expect(areas).toEqual([{ id: ids.shelf, kind: "area", name: "Top shelf", where: "Bedroom" }]);
    const [tray] = (await call("find", { query: "seed tray", kinds: ["vessel"] })).matches;
    expect(tray).toMatchObject({ where: "Top shelf · Bedroom" });
    expect(tray.contents).toMatch(/^.+ 'Jalapeño' sown 2 Dec, 9 up · 1 plant$/);
    const [sys] = (await call("find", { query: "pepper tote", kinds: ["system"] })).matches;
    expect(sys.where).toBe("Top shelf · Bedroom");
    const [young] = (await call("find", { query: "early sprout", kinds: ["plant"] })).matches;
    expect(young.where).toBe("Seed tray · Top shelf · Bedroom");
  });

  it("list_places groups systems and vessels by area", async () => {
    const places = await call("list_places");
    const bedroom = places.rooms.find((r: { id: string }) => r.id === ids.r);
    expect(bedroom.areas).toEqual([
      expect.objectContaining({
        id: ids.shelf,
        name: "Top shelf",
        kind: "shelf",
        systems: [expect.objectContaining({ id: ids.sys, area_id: ids.shelf })],
        vessels: [expect.objectContaining({ id: ids.tray })],
      }),
    ]);
    expect(bedroom.systems.map((s: { id: string }) => s.id)).toEqual([ids.basil]);
    expect(bedroom.vessels).toEqual([]);
  });

  it("get_plant and get_system list what affects them", async () => {
    const p = await call("get_plant", { id: ids.young });
    expect(p.affected_by).toEqual([
      expect.objectContaining({ equipment: expect.objectContaining({ name: "Room fan" }) }),
    ]);
    expect(p.plant.placement).toMatchObject({ area_name: "Top shelf" });
    const s = await call("get_system", { id: ids.sys });
    expect(s.affected_by.map((a: { via: string }) => a.via)).toEqual(["room"]);
    expect(s.system.area_name).toBe("Top shelf");
  });
});
