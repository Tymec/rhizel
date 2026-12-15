import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.js";
import { equipment, equipmentServes } from "../src/db/schema.js";
import { listBatches } from "../src/propagation/batches.js";
import { listVessels } from "../src/propagation/vessels.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
const { ok, room, vessel: newVessel, pot, plant } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  c = await mcpClient(t, (await makeKey(t, "Claude Code")).token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

type Heated = { equipment_id: string; name: string; setpoint_c: number | null } | null;
const heater = async (roomId: string, picks: { type: string; id: string }[], name = "Mat") => {
  const [e] = await t.db
    .insert(equipment)
    .values({ locationId: roomId, kind: "heater", name, watts: 20, hoursPerDay: 24, setpointC: 26 })
    .returning();
  for (const p of picks)
    await t.db.insert(equipmentServes).values({ equipmentId: e!.id, targetType: p.type, targetId: p.id });
  return e!;
};
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as { type: string; text: string }[])[0]!.text;
  expect(res.isError, text).not.toBe(true);
  return JSON.parse(text);
};
const batchIn = async (vessel_id: string) => {
  const p = (await ok(
    "POST",
    "/api/packets",
    { species_id: "capsicum-annuum", count_kind: "exact", count: 10 },
    201,
  )) as { id: string };
  return (await ok("POST", "/api/seed-batches", { vessel_id, packet_id: p.id, sown_count: 10 }, 201)) as { id: string };
};

describe("Heated on views", () => {
  it("GET /api/vessels items carry heated", async () => {
    const r = await room();
    const warm = await newVessel(r, { name: "Warm tray" });
    const cold = await newVessel(r, { name: "Cold tray" });
    const h = await heater(r, [{ type: "vessel", id: warm.id }]);
    const list = (await ok("GET", `/api/vessels?location_id=${r}`)) as { id: string; heated: Heated }[];
    expect(list.find((v) => v.id === warm.id)?.heated).toMatchObject({
      equipment_id: h.id,
      name: "Mat",
      setpoint_c: 26,
    });
    expect(list.find((v) => v.id === cold.id)?.heated).toBeNull();
    expect(((await ok("GET", `/api/vessels/${warm.id}`)) as { heated: Heated }).heated?.equipment_id).toBe(h.id);
  });

  it("GET /api/systems items carry heated", async () => {
    const r = await room();
    const warm = await pot(r, { name: "Warm pot" });
    const cold = await pot(r, { name: "Cold pot" });
    const h = await heater(r, [{ type: "system", id: warm.id }]);
    const list = (await ok("GET", `/api/systems?location_id=${r}`)) as { id: string; heated: Heated }[];
    expect(list.find((s) => s.id === warm.id)?.heated?.equipment_id).toBe(h.id);
    expect(list.find((s) => s.id === cold.id)?.heated).toBeNull();
    expect(((await ok("GET", `/api/systems/${warm.id}`)) as { heated: Heated }).heated?.equipment_id).toBe(h.id);
  });

  it("GET /api/batches items carry heated", async () => {
    const r = await room();
    const v = await newVessel(r);
    const b = await batchIn(v.id);
    const h = await heater(r, [{ type: "vessel", id: v.id }]);
    const one = (await ok("GET", `/api/seed-batches/${b.id}`)) as { heated: Heated };
    expect(one.heated?.equipment_id).toBe(h.id);
    const list = (await ok("GET", "/api/seed-batches")) as { id: string; heated: Heated }[];
    expect(list.find((x) => x.id === b.id)?.heated?.equipment_id).toBe(h.id);
    const other = await batchIn((await newVessel(r)).id);
    expect(((await ok("GET", `/api/seed-batches/${other.id}`)) as { heated: Heated }).heated).toBeNull();
  });

  it("a heater pick added makes the vessel heated and removing it clears it", async () => {
    const r = await room();
    const v = await newVessel(r);
    const h = await heater(r, []);
    const get = async () => ((await ok("GET", `/api/vessels/${v.id}`)) as { heated: Heated }).heated;
    expect(await get()).toBeNull();
    await t.db.insert(equipmentServes).values({ equipmentId: h.id, targetType: "vessel", targetId: v.id });
    expect((await get())?.equipment_id).toBe(h.id);
    await t.db
      .delete(equipmentServes)
      .where(and(eq(equipmentServes.equipmentId, h.id), eq(equipmentServes.targetId, v.id)));
    expect(await get()).toBeNull();
  });

  it("heated is null on every view when no heater exists", async () => {
    const r = await room();
    const v = await newVessel(r);
    const s = await pot(r);
    const b = await batchIn(v.id);
    expect(((await ok("GET", `/api/vessels/${v.id}`)) as { heated: Heated }).heated).toBeNull();
    expect(((await ok("GET", `/api/systems/${s.id}`)) as { heated: Heated }).heated).toBeNull();
    expect(((await ok("GET", `/api/seed-batches/${b.id}`)) as { heated: Heated }).heated).toBeNull();
  });

  it("vessel and batch lists build heated in a constant number of queries", async () => {
    const r = await room();
    const count = async (fn: (db: typeof t.db) => Promise<unknown>) => {
      let n = 0;
      const db = drizzle((t.db as unknown as { $client: Sql }).$client, {
        schema,
        logger: { logQuery: () => void n++ },
      });
      await fn(db as unknown as typeof t.db);
      return n;
    };
    const run = async () => [
      await count((db) => listVessels(db, { location_id: r })),
      await count((db) => listBatches(db, {})),
    ];
    for (let i = 0; i < 2; i++) {
      const v = await newVessel(r);
      await batchIn(v.id);
      await heater(r, [{ type: "vessel", id: v.id }], `Mat ${i}`);
    }
    const few = await run();
    for (let i = 2; i < 12; i++) {
      const v = await newVessel(r);
      await batchIn(v.id);
      await heater(r, [{ type: "vessel", id: v.id }], `Mat ${i}`);
    }
    expect(await run()).toEqual(few);
  });
});

describe("Heated on assistant reads", () => {
  it("get_vessel returns heated", async () => {
    const r = await room();
    const v = await newVessel(r);
    expect((await call("get_vessel", { id: v.id })).vessel.heated).toBeNull();
    const h = await heater(r, [{ type: "vessel", id: v.id }]);
    expect((await call("get_vessel", { id: v.id })).vessel.heated).toMatchObject({
      equipment_id: h.id,
      setpoint_c: 26,
    });
  });

  it("get_plant returns heated", async () => {
    const r = await room();
    const v = await newVessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { name: "Habanero" });
    expect((await call("get_plant", { id: p.id })).plant.heated).toBeNull();
    const h = await heater(r, [{ type: "vessel", id: v.id }]);
    expect((await call("get_plant", { id: p.id })).plant.heated).toMatchObject({ equipment_id: h.id });
  });

  it("the plant REST view does not carry heated", async () => {
    const r = await room();
    const v = await newVessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { name: "Chili" });
    await heater(r, [{ type: "vessel", id: v.id }]);
    expect(((await ok("GET", `/api/plants/${p.id}`)) as { heated?: unknown }).heated).toBeUndefined();
  });

  it("list_places returns heated on systems and vessels", async () => {
    const r = await room("Heated room");
    const v = await newVessel(r, { name: "Seed tray" });
    const s = await pot(r, { name: "Warm pot" });
    const h = await heater(r, [
      { type: "vessel", id: v.id },
      { type: "system", id: s.id },
    ]);
    const places = await call("list_places");
    const text = JSON.stringify(places);
    const found: { id: string; heated?: Heated }[] = [];
    const walk = (x: unknown) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === "object") {
        const o = x as { id?: string; heated?: Heated };
        if (o.id === v.id || o.id === s.id) found.push(o as { id: string; heated?: Heated });
        Object.values(x).forEach(walk);
      }
    };
    walk(places);
    expect(text).toContain(h.id);
    expect(found).toHaveLength(2);
    for (const f of found) expect(f.heated?.equipment_id).toBe(h.id);
  });
});
