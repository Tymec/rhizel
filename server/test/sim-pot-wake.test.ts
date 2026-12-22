import { topic } from "@rhizel/protocol";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useClock } from "../src/clock.js";
import { activity, maintenance, node, nodeEvent } from "../src/db/schema.js";
import { type Ingest, startIngest } from "../src/ingest/client.js";
import type { SimState } from "../src/sim/models.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

// MG design, Simulator and Button: a simulated pot node presses its button, waits for the server's answer and keeps
// what it couldn't send while it was off the network.

let t: TestApp;
let ingest: Ingest;
let devKey: string;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  ingest = await startIngest(t.db, t.app.nodes!, { warn() {}, debug() {} });
  await h.ok("PATCH", "/api/settings", { developer_mode: true });
  devKey = (await h.ok("POST", "/api/keys", { name: "laptop", scopes: ["dev"] }, 201)).token;
});
afterAll(async () => {
  await ingest?.stop();
  await t?.close();
});

const dev = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
  t.app.inject({ method, url, headers: { authorization: `Bearer ${devKey}` }, ...(payload && { payload }) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => Promise<boolean>, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await check()) return true;
  return false;
};
const simOf = async (id: string) => (await t.db.select().from(node).where(eq(node.id, id)))[0]!.sim as SimState;
const liveness = async (id: string) => (await h.ok("GET", `/api/nodes/${id}`)).liveness as string;

/** A simulated soil pot node, awake once (so the server knows it), attached to a new test pot with Watered on its button. */
async function soilPot() {
  const res = await dev("POST", "/api/dev/sims", { kind: "pot" });
  const id = res.json().id as string;
  expect(await until(async () => (await liveness(id)) === "asleep")).toBe(true);
  const sys = await h.pot(await h.room(), { name: `Pot ${id.slice(-4)}` });
  await h.ok("PATCH", `/api/systems/${sys.id}`, { is_test: true });
  await h.ok("POST", `/api/nodes/${id}/adopt`, {
    bindings: [{ entity_id: "soil_moisture", target_type: "system", target_id: sys.id, role: "soil_moisture" }],
  });
  await t.db.update(node).set({ potButton: "watered" }).where(eq(node.id, id));
  return { id, systemId: sys.id };
}
const waterLogs = (systemId: string) =>
  t.db
    .select()
    .from(maintenance)
    .where(and(eq(maintenance.scopeType, "system"), eq(maintenance.scopeId, systemId), eq(maintenance.kind, "water")));

describe("the button", () => {
  it("a press logs water on a simulated soil pot", async () => {
    const { id, systemId } = await soilPot();
    expect((await dev("POST", `/api/dev/sims/${id}/press`, {})).statusCode).toBe(200);
    expect(await until(async () => (await waterLogs(systemId)).length === 1)).toBe(true);
    const [log] = await waterLogs(systemId);
    expect(log).toMatchObject({ source: "node" });
    expect(Math.abs(log!.time.getTime() - Date.now())).toBeLessThan(15_000);
  });

  it("a press is stamped with the app's clock, so it follows the development clock", async () => {
    const { id } = await soilPot();
    await dev("POST", `/api/dev/sims/${id}/offline`, {});
    const ahead = Date.now() + 3 * 86_400_000;
    const restore = useClock({ now: () => new Date(ahead) });
    try {
      await dev("POST", `/api/dev/sims/${id}/press`, {});
    } finally {
      restore();
    }
    expect((await simOf(id)).buffer!.presses).toEqual([Math.floor(ahead / 1000)]);
  });

  it("only a pot node has a button", async () => {
    const unit = (await dev("POST", "/api/dev/sims", { kind: "unit" })).json().id as string;
    const res = await dev("POST", `/api/dev/sims/${unit}/press`, {});
    expect(res.statusCode).toBe(400);
  });
});

describe("the wait for the answer", () => {
  it("the sim waits for set_attention and stores it", async () => {
    const { id } = await soilPot();
    const rt = t.app.nodes!;
    const args = { state: "attention", color: "#3b82f6", since: 1_794_650_000 };
    const results: { req: string; ok: boolean }[] = [];
    const on = (tp: string, p: Buffer) => {
      if (tp === `rhizel/${id}/e/battery/state`)
        setTimeout(() => {
          void rt.publish(topic.cmd(id), JSON.stringify({ req: "att0001", cmd: "set_attention", args }), {
            retain: false,
          });
        }, 300);
      if (tp === topic.cmdResult(id)) results.push(JSON.parse(p.toString()));
    };
    rt.client.on("message", on);
    try {
      const started = Date.now();
      await t.app.sims.wake(id);
      // Answered at about 300 ms, so it doesn't sit out the whole 2 s.
      expect(Date.now() - started).toBeLessThan(1900);
      expect((await simOf(id)).attention).toEqual(args);
      expect(await until(async () => results.some((r) => r.req === "att0001" && r.ok))).toBe(true);
      expect(await until(async () => (await liveness(id)) === "asleep")).toBe(true);
    } finally {
      rt.client.off("message", on);
    }
  });

  it("the server's own wake reply reaches the sim, which stores it", async () => {
    const { id } = await soilPot();
    // The real WakeReply answers this wake (the other tests answer by hand or not at all).
    await ingest.stop();
    const live = await startIngest(t.db, t.app.nodes!, { warn() {}, debug() {} }, undefined, {
      config: t.app.config,
      settle: () => t.app.rules.settled(),
    });
    try {
      const started = Date.now();
      await t.app.sims.wake(id);
      expect(Date.now() - started).toBeLessThan(1900);
      const stored = (await simOf(id)).attention;
      expect(stored).toMatchObject({ state: expect.any(String), color: expect.stringMatching(/^#/) });
      expect(await until(async () => (await liveness(id)) === "asleep")).toBe(true);
    } finally {
      await live.stop();
      ingest = await startIngest(t.db, t.app.nodes!, { warn() {}, debug() {} });
    }
  });

  it("with no answer it sleeps after 2 s", async () => {
    const { id } = await soilPot();
    const started = Date.now();
    await t.app.sims.wake(id);
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(1900);
    expect(took).toBeLessThan(5000);
    expect((await simOf(id)).attention).toBeUndefined();
    expect(await until(async () => (await liveness(id)) === "asleep")).toBe(true);
  });
});

describe("offline buffering", () => {
  const samples = async (id: string) =>
    (await t.db.execute(sql`SELECT time FROM sample WHERE node_id = ${id} AND entity_id = 'soil_moisture'
      ORDER BY time`)) as unknown as { time: Date }[];

  it("an offline wake buffers its press and readings and sends them, with their own time, at the next wake", async () => {
    const { id, systemId } = await soilPot();
    await until(async () => (await samples(id)).length >= 1);
    const before = (await samples(id)).length;
    await dev("POST", `/api/dev/sims/${id}/offline`, {});
    const from = Math.floor(Date.now() / 1000);
    await dev("POST", `/api/dev/sims/${id}/press`, {});
    await t.app.sims.wake(id);
    const to = Math.floor(Date.now() / 1000);
    const kept = (await simOf(id)).buffer!;
    // The press and the reading may fall in different seconds, so each keeps its own.
    expect(kept.presses).toHaveLength(1);
    const pressedAt = kept.presses[0]!;
    const readAt = kept.readings.find((r) => r.entity === "soil_moisture")!.ts;
    for (const at of [pressedAt, readAt]) {
      expect(at).toBeGreaterThanOrEqual(from);
      expect(at).toBeLessThanOrEqual(to);
    }
    // Nothing reached the server while it was off the network.
    expect(await waterLogs(systemId)).toHaveLength(0);
    expect(await samples(id)).toHaveLength(before);

    await sleep(1200);
    await dev("POST", `/api/dev/sims/${id}/online`, {});
    await t.app.sims.wake(id);
    expect(await until(async () => (await waterLogs(systemId)).length === 1)).toBe(true);
    const [log] = await waterLogs(systemId);
    expect(Math.floor(log!.time.getTime() / 1000)).toBe(pressedAt);
    // The buffered reading lands under the time it was taken, not at this wake.
    expect(await until(async () => (await samples(id)).length >= before + 2)).toBe(true);
    expect((await samples(id)).some((r) => Math.floor(new Date(r.time).getTime() / 1000) === readAt)).toBe(true);
    expect((await simOf(id)).buffer).toBeUndefined();
  });

  it("keeps at most 200 readings, the newest", async () => {
    const { id } = await soilPot();
    await dev("POST", `/api/dev/sims/${id}/offline`, {});
    await t.app.sims.mutate(id, (s) => ({
      ...s,
      buffer: {
        presses: [],
        readings: Array.from({ length: 199 }, (_, i) => ({ entity: "battery", val: 90, q: "ok", ts: 1000 + i })),
      },
    }));
    await t.app.sims.wake(id);
    const kept = (await simOf(id)).buffer!.readings;
    expect(kept).toHaveLength(200);
    expect(kept.some((r) => r.ts === 1000)).toBe(false);
    expect(kept.at(-1)!.ts).toBeGreaterThan(1_700_000_000);
  });

  it("a buffered press older than a newer app log is ignored", async () => {
    const { id, systemId } = await soilPot();
    await dev("POST", `/api/dev/sims/${id}/offline`, {});
    await dev("POST", `/api/dev/sims/${id}/press`, {});
    await sleep(1200);
    await h.ok("POST", "/api/maintenance", { scope_type: "system", scope_id: systemId, kind: "water" }, 201);
    const logged = await waterLogs(systemId);
    expect(logged).toHaveLength(1);
    expect(logged[0]!.source).not.toBe("node");
    await dev("POST", `/api/dev/sims/${id}/online`, {});
    await t.app.sims.wake(id);
    expect(
      await until(async () =>
        (await t.db.select().from(nodeEvent).where(eq(nodeEvent.nodeId, id))).some((e) => e.type === "button_press"),
      ),
    ).toBe(true);
    await sleep(500);
    expect(await waterLogs(systemId)).toHaveLength(1);
    const rows = await t.db.select().from(activity).where(eq(activity.action, "node.button"));
    expect(rows.some((r) => (r.data as { reason?: string }).reason === "newer_log")).toBe(true);
  });
});
