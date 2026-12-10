import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { activity, node } from "../src/db/schema.js";
import { type Ingest, startIngest } from "../src/ingest/client.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let ingest: Ingest;
let devKey: string;
let mcpKey: string;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  ingest = await startIngest(t.db, t.app.nodes!, { warn() {}, debug() {} });
  devKey = (await h.ok("POST", "/api/keys", { name: "laptop", scopes: ["dev"] }, 201)).token;
  mcpKey = (await h.ok("POST", "/api/keys", { name: "claude", scopes: ["mcp"] }, 201)).token;
});
afterAll(async () => {
  await ingest?.stop();
  await t?.close();
});

const dev = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, token = devKey) =>
  t.app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload && { payload }) });
const until = async (check: () => Promise<boolean>, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100)))
    if (await check()) return true;
  return false;
};
const latest = async (id: string, entity: string) => {
  const [r] = (await t.db.execute(sql`SELECT value FROM sample WHERE node_id = ${id} AND entity_id = ${entity}
    ORDER BY time DESC LIMIT 1`)) as unknown as { value: number }[];
  return r?.value;
};

describe("developer mode", () => {
  it("is off: the developer API isn't there", async () => {
    expect((await dev("GET", "/api/dev/sims")).statusCode).toBe(404);
  });

  it("on: a dev key or a session works; a key without the dev scope doesn't", async () => {
    await h.ok("PATCH", "/api/settings", { developer_mode: true });
    expect((await dev("GET", "/api/dev/sims")).statusCode).toBe(200);
    expect((await dev("GET", "/api/dev/sims", undefined, mcpKey)).statusCode).toBe(401);
    expect((await t.app.inject({ method: "GET", url: "/api/dev/sims" })).statusCode).toBe(401);
    expect((await h.api("GET", "/api/dev/sims")).statusCode).toBe(200);
  });
});

describe("a simulated unit node", () => {
  let id: string;
  let savedSim: Record<string, unknown> | null = null;
  it("is made with its own login and goes online through the broker", async () => {
    const res = await dev("POST", "/api/dev/sims", { kind: "unit" });
    expect(res.statusCode).toBe(201);
    id = res.json().id;
    expect(id).toMatch(/^rz-unit-[0-9a-f]{6}$/);
    expect(await until(async () => (await h.ok("GET", `/api/nodes/${id}`)).liveness === "online")).toBe(true);
    expect(await until(async () => (await latest(id, "ph")) !== undefined)).toBe(true);
    const view = await h.ok("GET", `/api/nodes/${id}`);
    expect(view).toMatchObject({ simulated: true, role: "unit" });
    expect(view.entities.map((e: { id: string }) => e.id)).toContain("water_temp");
    savedSim = (await t.db.select().from(node).where(eq(node.id, id)))[0]!.sim;
  });

  it("set: water temperature 50 °C shows up at once, and the change is in Activity under the key's name", async () => {
    const res = await dev("POST", `/api/dev/sims/${id}/set`, { entity: "water_temp", value: 50, for_s: 600 });
    expect(res.statusCode).toBe(200);
    expect(await until(async () => (await latest(id, "water_temp")) === 50)).toBe(true);
    const [row] = await t.db.select().from(activity).where(eq(activity.action, "sim.inject"));
    expect(row).toMatchObject({ actorType: "assistant", actorLabel: "laptop", targetId: id });
  });

  it("set twice in the same second: the later value still shows up (readings never share a timestamp)", async () => {
    for (const value of [41, 42])
      expect(
        (await dev("POST", `/api/dev/sims/${id}/set`, { entity: "water_temp", value, for_s: 600 })).statusCode,
      ).toBe(200);
    expect(await until(async () => (await latest(id, "water_temp")) === 42)).toBe(true);
  });

  it("raw: a broken message counts as a bad message on the node", async () => {
    await dev("POST", `/api/dev/sims/${id}/raw`, { suffix: "e/ph/state", payload: "{bad" });
    expect(await until(async () => (await h.ok("GET", `/api/nodes/${id}`)).bad.count === 1)).toBe(true);
  });

  it("offline: its LWT fires; online brings it back", async () => {
    // Until reset is 30 days: past the longest timer Node takes, which would fire at once, again and again.
    const overflows: string[] = [];
    const onWarning = (w: Error) => {
      if (w.name === "TimeoutOverflowWarning") overflows.push(w.message);
    };
    process.on("warning", onWarning);
    try {
      await dev("POST", `/api/dev/sims/${id}/offline`, {});
      expect(await until(async () => (await h.ok("GET", `/api/nodes/${id}`)).liveness === "offline")).toBe(true);
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      process.off("warning", onWarning);
    }
    expect(overflows).toEqual([]);
    await dev("POST", `/api/dev/sims/${id}/online`, {});
    expect(await until(async () => (await h.ok("GET", `/api/nodes/${id}`)).liveness === "online")).toBe(true);
  });

  it("care logged on its test system nudges it: a pH adjust moves pH toward the logged value", async () => {
    const sys = await h.tote(await h.room());
    await h.ok("PATCH", `/api/systems/${sys.id}`, { is_test: true });
    await h.ok("POST", `/api/nodes/${id}/attach`, { system_id: sys.id });
    await h.ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: sys.id, kind: "ph_adjust", data: { ph_after: 5.5 } },
      201,
    );
    const ramp = async () => {
      const [r] = await t.db.select().from(node).where(eq(node.id, id));
      return (r!.sim as { ramps: Record<string, { to: number }> }).ramps.ph?.to;
    };
    expect(await until(async () => (await ramp()) === 5.5)).toBe(true);
    await h.ok("POST", `/api/nodes/${id}/detach`);
  });

  it("a simulated node keeps its own login: no new password", async () => {
    const res = await h.api("POST", `/api/nodes/${id}/password`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("A simulated node keeps its own login");
  });

  it("the simulator never writes its state onto a node that isn't simulated", async () => {
    await t.db.update(node).set({ simulated: false, sim: null }).where(eq(node.id, id));
    await dev("POST", `/api/dev/sims/${id}/wake`, {});
    await new Promise((r) => setTimeout(r, 300));
    await t.app.sims.stop(id);
    const [r] = await t.db.select().from(node).where(eq(node.id, id));
    expect(r!.sim).toBeNull();
    const [orig] = await t.db.select().from(node).where(eq(node.id, id));
    void orig;
    await t.db.update(node).set({ simulated: true, sim: savedSim }).where(eq(node.id, id));
    await t.app.sims.start(id);
  });

  it("refuses an entity it doesn't have and a node that isn't simulated", async () => {
    expect((await dev("POST", `/api/dev/sims/${id}/set`, { entity: "nope", value: 1 })).statusCode).toBe(400);
    await t.db.insert(node).values({ id: "rz-unit-0e0e0e", role: "unit" });
    expect((await dev("POST", "/api/dev/sims/rz-unit-0e0e0e/reset", {})).statusCode).toBe(404);
  });

  it("removing it deletes its login, rows and retained messages", async () => {
    const pw = (await t.db.select().from(node).where(eq(node.id, id)))[0]!.sim!.password as string;
    expect((await dev("DELETE", `/api/dev/sims/${id}`)).statusCode).toBe(204);
    expect(await t.db.select().from(node).where(eq(node.id, id))).toHaveLength(0);
    expect(await latest(id, "ph")).toBeUndefined();
    await expect(connectMqtt(inject("mqttUrl"), { clientId: id, username: id, password: pw })).rejects.toThrow();
    // Nothing retained is left to bring it back after a restart.
    const retained: string[] = [];
    const c = t.app.nodes!.client;
    const on = (tp: string, p: Buffer, pk: { retain?: boolean }) =>
      pk.retain && p.length && tp.includes(id) && retained.push(tp);
    c.on("message", on);
    await c.subscribeAsync(`rhizel/${id}/#`, { qos: 1 });
    await new Promise((r) => setTimeout(r, 500));
    c.off("message", on);
    expect(retained).toEqual([]);
  });
});

describe("guards", () => {
  it("without a login the dev API says so, even with developer mode off (it doesn't tell which)", async () => {
    await h.ok("PATCH", "/api/settings", { developer_mode: false });
    expect((await t.app.inject({ method: "GET", url: "/api/dev/sims" })).statusCode).toBe(401);
    expect((await dev("GET", "/api/dev/sims")).statusCode).toBe(404);
    await h.ok("PATCH", "/api/settings", { developer_mode: true });
  });
});

describe("a simulated pot node", () => {
  it("wakes, reports with its battery, then sleeps until its next wake", async () => {
    const res = await dev("POST", "/api/dev/sims", { kind: "pot" });
    const id = res.json().id as string;
    expect(await until(async () => (await h.ok("GET", `/api/nodes/${id}`)).liveness === "asleep")).toBe(true);
    // Readings are written in batches (up to a second).
    expect(await until(async () => (await h.ok("GET", `/api/nodes/${id}`)).battery_pct !== null)).toBe(true);
    const view = await h.ok("GET", `/api/nodes/${id}`);
    expect(view.battery_pct).toBeGreaterThan(90);
    expect(new Date(view.next_wake_at).getTime()).toBeGreaterThan(Date.now() + 3 * 3600_000 - 60_000);
    // wake: it reads its config (a new wake interval) and echoes it.
    await h.ok("PATCH", `/api/nodes/${id}`, { report_s: 3600 });
    await dev("POST", `/api/dev/sims/${id}/wake`, {});
    expect(await until(async () => (await h.ok("GET", `/api/nodes/${id}`)).config?.pending === false)).toBe(true);
  });
});
