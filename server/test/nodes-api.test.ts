import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { activity, binding, node } from "../src/db/schema.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let bare: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  [t, bare] = await Promise.all([makeTestApp({ nodes: true }), makeTestApp()]);
});
afterAll(async () => {
  await Promise.all([t?.close(), bare?.close()]);
});

const id = (role = "unit") => nodeId(role, 0xc00000);
const canLogIn = async (user: string, password: string) => {
  try {
    const c = await connectMqtt(inject("mqttUrl"), { clientId: user, username: user, password });
    await c.endAsync();
    return true;
  } catch {
    return false;
  }
};
const openBindings = async (nodeIdV: string) =>
  (await t.db.select().from(binding).where(eq(binding.nodeId, nodeIdV))).filter((b) => !b.validTo);

describe("adding a node", () => {
  it("makes a broker login and shows the password once, with a setup code", async () => {
    const nid = id();
    const res = await h.ok("POST", "/api/nodes", { id: nid }, 201);
    expect(res.password).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(res.setup_code).toBe(`rz1:192.0.2.10:1883:${res.password}`);
    expect(res.node).toMatchObject({ id: nid, status: "waiting", liveness: "unknown", system: null });
    expect(await canLogIn(nid, res.password)).toBe(true);
    const [row] = await t.db.select().from(node).where(eq(node.id, nid));
    expect(row?.credential).toBe("app");
    const logged = (await t.db.select().from(activity)).filter((a) => a.action === "node.add" && a.targetId === nid);
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain(res.password);
  });

  it("refuses an id twice, and a malformed id", async () => {
    const nid = id();
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    const again = await h.api("POST", "/api/nodes", { id: nid });
    expect(again.statusCode).toBe(409);
    expect((await h.api("POST", "/api/nodes", { id: "rz-unit-XYZ" })).statusCode).toBe(400);
  });

  it("a new password replaces the old login", async () => {
    const nid = id();
    const first = await h.ok("POST", "/api/nodes", { id: nid }, 201);
    const next = await h.ok("POST", `/api/nodes/${nid}/password`);
    expect(next.password).not.toBe(first.password);
    expect(await canLogIn(nid, first.password)).toBe(false);
    expect(await canLogIn(nid, next.password)).toBe(true);
  });

  it("says where nodes reach the broker", async () => {
    expect(await h.ok("GET", "/api/nodes/broker")).toEqual({
      configured: true,
      host: "192.0.2.10",
      port: 1883,
      tz: "UTC0",
    });
  });
});

describe("attaching", () => {
  it("binds a unit node's water sensors to the system's reservoir", async () => {
    const nid = id();
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    await seedMeta(t, unitMeta(nid));
    const sys = await h.tote(await h.room());
    const view = await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: sys.id, name: "Pepper bucket" });
    expect(view).toMatchObject({ status: "attached", name: "Pepper bucket", system: { id: sys.id, name: "Tote" } });
    const b = await openBindings(nid);
    expect(b.map((x) => x.entityId).sort()).toEqual(["ec", "level_critical", "level_low", "ph", "water_temp"]);
    expect(new Set(b.map((x) => x.targetType))).toEqual(new Set(["reservoir"]));
  });

  it("refuses a unit node on a soil pot: no water to measure", async () => {
    const nid = id();
    await seedMeta(t, unitMeta(nid));
    const pot = await h.pot(await h.room());
    const res = await h.api("POST", `/api/nodes/${nid}/attach`, { system_id: pot.id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("This system has no water to measure");
  });

  it("binds a pot node's air, light, soil and battery to the system and leaves unknown sensors unbound", async () => {
    const nid = id("pot");
    await seedMeta(t, potMeta(nid));
    const pot = await h.pot(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: pot.id });
    const b = await openBindings(nid);
    expect(b.map((x) => x.entityId).sort()).toEqual(["air_rh", "air_temp", "battery", "light", "soil_moisture"]);
    expect(new Set(b.map((x) => x.targetType))).toEqual(new Set(["system"]));
    const view = await h.ok("GET", `/api/nodes/${nid}`);
    expect(view.entities.find((e: { id: string }) => e.id === "leaf_wetness")).toMatchObject({ bound: false });
    expect(view.power).toBe("battery");
  });

  it("refuses a node with a leak sensor or a pump: it needs the full setup", async () => {
    const nid = id();
    const meta = unitMeta(nid);
    meta.entities.push({ id: "leak_base", kind: "binary_sensor", class: "leak" });
    await seedMeta(t, meta);
    const res = await h.api("POST", `/api/nodes/${nid}/attach`, { system_id: (await h.tote(await h.room())).id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("This node has a leak sensor or water mover — use the full setup wizard");
    expect((await h.ok("GET", `/api/nodes/${nid}`)).risky).toBe(true);
  });

  it("refuses a node that hasn't connected yet", async () => {
    const nid = id();
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    const res = await h.api("POST", `/api/nodes/${nid}/attach`, { system_id: (await h.tote(await h.room())).id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Wait until the node has connected once");
  });

  it("refuses a simulated node on a system that isn't a test system", async () => {
    const nid = id();
    await seedMeta(t, unitMeta(nid));
    await t.db.update(node).set({ simulated: true }).where(eq(node.id, nid));
    const res = await h.api("POST", `/api/nodes/${nid}/attach`, { system_id: (await h.tote(await h.room())).id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Simulated nodes attach only to test systems");
  });

  it("moving to another system ends the first system's bindings; detach ends them all", async () => {
    const nid = id();
    await seedMeta(t, unitMeta(nid));
    const a = await h.tote(await h.room());
    const b = await h.tote(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: a.id });
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: b.id });
    const open = await openBindings(nid);
    expect(open).toHaveLength(5);
    const view = await h.ok("POST", `/api/nodes/${nid}/detach`);
    expect(view).toMatchObject({ status: "waiting", system: null });
    expect(await openBindings(nid)).toHaveLength(0);
    const all = await t.db.select().from(binding).where(eq(binding.nodeId, nid));
    expect(all).toHaveLength(10);
  });
});

describe("listing, renaming, removing", () => {
  it("lists waiting and attached nodes, not removed ones unless asked", async () => {
    const nid = id();
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    expect((await h.ok("GET", "/api/nodes")).map((n: { id: string }) => n.id)).toContain(nid);
    await h.ok("DELETE", `/api/nodes/${nid}`, undefined, 204);
    expect((await h.ok("GET", "/api/nodes")).map((n: { id: string }) => n.id)).not.toContain(nid);
    expect((await h.ok("GET", "/api/nodes?removed=true")).map((n: { id: string }) => n.id)).toContain(nid);
  });

  it("removing revokes the login and keeps the history; adding it again brings it back", async () => {
    const nid = id();
    const { password } = await h.ok("POST", "/api/nodes", { id: nid }, 201);
    await seedMeta(t, unitMeta(nid));
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: (await h.tote(await h.room())).id });
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES (now(), ${nid}, 'ph', 6.1)`);
    await h.ok("DELETE", `/api/nodes/${nid}`, undefined, 204);
    expect(await canLogIn(nid, password)).toBe(false);
    const [row] = await t.db.select().from(node).where(eq(node.id, nid));
    expect(row?.status).toBe("removed");
    expect(await openBindings(nid)).toHaveLength(0);
    const [s] = (await t.db.execute(sql`SELECT count(*)::int AS n FROM sample WHERE node_id = ${nid}`)) as unknown as {
      n: number;
    }[];
    expect(s?.n).toBe(1);
    const back = await h.ok("POST", "/api/nodes", { id: nid }, 201);
    expect(back.node.status).toBe("waiting");
  });

  it("renames", async () => {
    const nid = id();
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    expect((await h.ok("PATCH", `/api/nodes/${nid}`, { name: "Basil pot" })).name).toBe("Basil pot");
  });

  it("clears the bad-message count", async () => {
    const nid = id();
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    await t.db
      .update(node)
      .set({ badCount: 3, badLast: { at: new Date().toISOString(), topic: "x", error: "y" } })
      .where(eq(node.id, nid));
    const view = await h.ok("POST", `/api/nodes/${nid}/bad/clear`);
    expect(view.bad).toEqual({ count: 0, last: null });
  });

  it("an unknown node is a 404", async () => {
    expect((await h.api("GET", "/api/nodes/rz-unit-eeeeee")).statusCode).toBe(404);
  });
});

describe("without a broker", () => {
  it("says so, reads work and changes answer 503", async () => {
    const b = careApi(() => bare);
    expect(await b.ok("GET", "/api/nodes/broker")).toEqual({ configured: false, host: null, port: 1883, tz: "UTC0" });
    expect(await b.ok("GET", "/api/nodes")).toEqual([]);
    const res = await b.api("POST", "/api/nodes", { id: "rz-unit-aaaaaa" });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.message).toBe("The broker isn't set up");
  });
});
