import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, area, equipmentServes, maintenance, vessel as vesselTable } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const { ok, room, tote, pot, plant, vessel } = careApi(() => t);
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

/** A client that answers Rhizel's confirmation forms. */
const answering = async (confirm: boolean) => {
  const y = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
  y.setRequestHandler(ElicitRequestSchema, async (req) => {
    asked.push(req.params.message);
    return { action: "accept", content: { confirm } };
  });
  return y;
};
const asked: string[] = [];
const callOn = async (client: Client, name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
};

describe("MCP area writes", () => {
  it("lists the area tools: three plain writes and a confirmed delete", async () => {
    const tools = (await c.listTools()).tools;
    for (const n of ["create_area", "update_area", "move_to_area"])
      expect(tools.find((x) => x.name === n)?.annotations?.destructiveHint, n).toBe(false);
    expect(tools.find((x) => x.name === "delete_area")?.annotations?.destructiveHint).toBe(true);
  });

  it("create, rename and move, all by the assistant's key; a move is all or nothing", async () => {
    const r = await room("Kitchen");
    const sill = await call("create_area", { location_id: r, name: "Windowsill", kind: "windowsill" });
    expect(sill).toMatchObject({ name: "Windowsill", kind: "windowsill", sort: 0 });
    expect(await call("update_area", { area_id: sill.id, name: "Sunny sill" })).toMatchObject({ name: "Sunny sill" });
    const jar = (await vessel(r, { kind: "jar", medium: "water", name: "Jar" })).id;
    const elsewhere = (await vessel(await room())).id;
    const refused = await c.callTool({
      name: "move_to_area",
      arguments: {
        area_id: sill.id,
        items: [
          { type: "vessel", id: jar },
          { type: "vessel", id: elsewhere },
        ],
      },
    });
    expect(refused.isError).toBe(true);
    expect((await t.db.select().from(vesselTable).where(eq(vesselTable.id, jar)))[0]!.areaId).toBeNull();
    expect(await call("move_to_area", { area_id: sill.id, items: [{ type: "vessel", id: jar }] })).toMatchObject({
      count: 1,
    });
    const byKey = (await t.db.select().from(activity)).filter((e) => e.targetId === sill.id);
    expect(byKey.map((e) => e.action).sort()).toEqual(["area.create", "area.move", "area.update"]);
    expect(byKey.every((e) => e.actorType === "assistant" && e.actorId === key.id)).toBe(true);
    // Vessels and systems take an area through their own tools too.
    const tray = await call("create_vessel", {
      location_id: r,
      name: "Tray on sill",
      kind: "cube_tray",
      medium: "rockwool",
      area_id: sill.id,
    });
    expect(tray.area_name).toBe("Sunny sill");
    expect((await call("update_vessel", { vessel_id: tray.id, area_id: null })).area_id).toBeNull();
  });

  it("delete_area asks, says what it holds and which lights keep reaching it; no keeps it, no forms refuses", async () => {
    const r = await room("Office");
    const shelf = await call("create_area", { location_id: r, name: "Shelf" });
    const tray = (await vessel(r, { area_id: shelf.id })).id;
    const lamp = await call("add_equipment", {
      location_id: r,
      kind: "light",
      name: "LED panel",
      serves: [{ type: "area", id: shelf.id }],
    });
    expect((await callOn(c, "delete_area", { area_id: shelf.id })).isError).toBe(true);
    const no = await callOn(await answering(false), "delete_area", { area_id: shelf.id });
    expect(no.isError).toBe(true);
    expect(await t.db.select().from(area).where(eq(area.id, shelf.id))).toHaveLength(1);
    const yes = await callOn(await answering(true), "delete_area", { area_id: shelf.id });
    expect(yes.isError, yes.text).toBe(false);
    expect(asked.at(-1)).toBe(
      "Delete the area “Shelf” in Office? Its 1 thing stays in Office with no area. LED panel keeps reaching it.",
    );
    expect(await t.db.select().from(area).where(eq(area.id, shelf.id))).toEqual([]);
    const picks = await t.db.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, lamp.id));
    expect(picks.map((p) => [p.targetType, p.targetId])).toEqual([["vessel", tray]]);
  });

  it("delete_area names only active devices, and none when the area holds nothing live", async () => {
    const r = await room("Den");
    const shelf = await call("create_area", { location_id: r, name: "Shelf" });
    const add = (name: string) =>
      call("add_equipment", { location_id: r, kind: "light", name, serves: [{ type: "area", id: shelf.id }] });
    await add("Lamp B");
    await add("Lamp A");
    const old = await add("Old lamp");
    await t.app.inject({ method: "POST", url: `/api/equipment/${old.id}/retire`, headers: { cookie: t.cookie } });
    const y = await answering(true);
    // Empty: nothing to keep reaching.
    const empty = await call("create_area", { location_id: r, name: "Sill" });
    await call("add_equipment", {
      location_id: r,
      kind: "light",
      name: "Sill lamp",
      serves: [{ type: "area", id: empty.id }],
    });
    expect((await callOn(y, "delete_area", { area_id: empty.id })).isError).toBe(false);
    expect(asked.at(-1)).toBe("Delete the area “Sill” in Den? It holds nothing.");
    // Two live trays and an archived one: all three stay, the two live ones keep being reached by the active lamps.
    const trays = [];
    for (let i = 0; i < 3; i++) trays.push((await vessel(r, { area_id: shelf.id })).id);
    await t.app.inject({
      method: "PATCH",
      url: `/api/vessels/${trays[2]}`,
      headers: { cookie: t.cookie },
      payload: { status: "archived" },
    });
    expect((await callOn(y, "delete_area", { area_id: shelf.id })).isError).toBe(false);
    expect(asked.at(-1)).toBe(
      "Delete the area “Shelf” in Den? Its 3 things stay in Den with no area. Lamp A, Lamp B keep reaching them.",
    );
  });

  it("equipment tools take the whole room, area picks and beside tags", async () => {
    const r = await room("Hall");
    const shelf = await call("create_area", { location_id: r, name: "Shelf" });
    const tray = (await vessel(r, { area_id: shelf.id })).id;
    const fan = await call("add_equipment", { location_id: r, kind: "fan", name: "Fan", whole_room: true });
    expect(fan.reaches.whole_room).toBe(true);
    const lamp = await call("add_equipment", {
      location_id: r,
      kind: "light",
      name: "Lamp",
      serves: [{ type: "area", id: shelf.id }],
      beside: [{ type: "vessel", id: tray }],
    });
    expect(lamp.beside).toEqual([{ type: "vessel", id: tray }]);
    expect(lamp.reaches.areas[0].items).toEqual([expect.objectContaining({ id: tray, beside: true })]);
    const reaching = await call("list_equipment", { target_type: "vessel", target_id: tray });
    expect(reaching.map((e: { name: string }) => e.name).sort()).toEqual(["Fan", "Lamp"]);
    const both = await c.callTool({
      name: "update_equipment",
      arguments: { equipment_id: fan.id, whole_room: true, serves: [{ type: "vessel", id: tray }] },
    });
    expect(both.isError).toBe(true);
  });
});

describe("log_care on several targets", () => {
  const careRows = async () => (await t.db.select().from(maintenance)).length;

  it("waters three vessels: three entries, one activity group, by the assistant", async () => {
    const r = await room();
    const vs = [(await vessel(r)).id, (await vessel(r)).id, (await vessel(r)).id];
    const out = await call("log_care", { scope_type: "vessel", scope_ids: vs, kind: "water" });
    expect(out.entries.map((e: { scope: { id: string } }) => e.scope.id).sort()).toEqual([...vs].sort());
    const logged = (await t.db.select().from(activity)).filter(
      (e) => e.action === "care.log" && vs.includes(e.targetId ?? ""),
    );
    expect(logged).toHaveLength(3);
    expect(new Set(logged.map((e) => e.groupId)).size).toBe(1);
    expect(logged[0]!.groupId).not.toBeNull();
    expect(logged.every((e) => e.actorId === key.id)).toBe(true);
  });

  it("two batches in one tray make one entry on the tray", async () => {
    const r = await room();
    const tray = (await vessel(r)).id;
    const packet = await ok("POST", "/api/packets", { species_id: "capsicum-annuum", count_kind: "unknown" }, 201);
    const b1 = (await ok("POST", "/api/seed-batches", { vessel_id: tray, packet_id: packet.id, sown_count: 4 }, 201))
      .id;
    const b2 = (await ok("POST", "/api/seed-batches", { vessel_id: tray, packet_id: packet.id, sown_count: 6 }, 201))
      .id;
    const out = await call("log_care", { batch_ids: [b1, b2], kind: "water" });
    expect(out.entries).toEqual([expect.objectContaining({ scope: { type: "vessel", id: tray } })]);
  });

  it("plants alone in their pots are watered through the pot, like a single log", async () => {
    const r = await room();
    const [p1, p2] = [await pot(r), await pot(r)];
    const a = await plant({ type: "site", id: p1.sites[0]!.id }, { name: "Basil" });
    const b = await plant({ type: "site", id: p2.sites[0]!.id }, { name: "Mint" });
    const out = await call("log_care", { scope_type: "plant", scope_ids: [a.id, b.id], kind: "water" });
    expect(out.entries.map((e: { scope: unknown }) => e.scope)).toEqual([
      { type: "system", id: p1.id },
      { type: "system", id: p2.id },
    ]);
    const single = await call("log_care", { scope_type: "plant", scope_id: a.id, kind: "water" });
    expect(single.scope).toEqual({ type: "system", id: p1.id });
  });

  it("is all or nothing, refuses uses with several targets and a bad mix of fields", async () => {
    const r = await room();
    const a = (await vessel(r)).id;
    const b = (await vessel(r)).id;
    const before = await careRows();
    const missing = await c.callTool({
      name: "log_care",
      arguments: { scope_type: "vessel", scope_ids: [a, crypto.randomUUID(), b], kind: "water" },
    });
    expect(missing.isError).toBe(true);
    const product = await ok(
      "POST",
      "/api/products",
      { name: "Grow A", product_role: "nutrient", unit: "ml", size: 1000 },
      201,
    );
    const uses = await c.callTool({
      name: "log_care",
      arguments: {
        scope_type: "vessel",
        scope_ids: [a, b],
        kind: "fertilize",
        uses: [{ product_id: product.id, amount: 5 }],
      },
    });
    expect(uses.isError).toBe(true);
    for (const args of [
      { scope_type: "vessel", scope_id: a, scope_ids: [a, b], kind: "water" },
      { scope_type: "vessel", batch_ids: [crypto.randomUUID()], kind: "water" },
      { scope_ids: [a, b], kind: "water" },
      { kind: "water" },
    ])
      expect((await c.callTool({ name: "log_care", arguments: args })).isError, JSON.stringify(args)).toBe(true);
    expect(await careRows()).toBe(before);
    // One target keeps the old shape (and may carry products).
    const one = await call("log_care", { scope_type: "vessel", scope_id: a, kind: "water" });
    expect(one).toMatchObject({ scope: { type: "vessel", id: a } });
  });

  it("a repot on two plants starts settling in on both", async () => {
    const r = await room();
    const p1 = (await plant({ type: "vessel", id: (await vessel(r)).id })).id;
    const p2 = (await plant({ type: "vessel", id: (await vessel(r)).id })).id;
    const out = await call("log_care", { scope_type: "plant", scope_ids: [p1, p2], kind: "repot" });
    expect(out.entries).toHaveLength(2);
    expect(out.settling_in).toBeDefined();
    for (const id of [p1, p2]) expect((await ok("GET", `/api/plants/${id}`)).recovery).not.toBeNull();
  });
});
