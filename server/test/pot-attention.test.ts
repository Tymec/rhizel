import { CmdSchema } from "@rhizel/protocol";
import { addDays, type NodeView, todayIn } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { potHooks } from "../src/care/potTasks.js";
import { useClock } from "../src/clock.js";
import { alert, careRule, node, setting, task } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { handleMessage, type IngestContext } from "../src/ingest/handle.js";
import { SampleWriter } from "../src/ingest/writer.js";
import type { NodesRuntime } from "../src/nodes/runtime.js";
import { WakeReply } from "../src/nodes/wakeReply.js";
import { RulesEngine } from "../src/rules/engine.js";
import { timezoneFor } from "../src/settings/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potNode, seedMeta, unitMeta } from "./nodeHelpers.js";

// MG design, contract change 3: every battery wake gets set_attention back, after its samples and the engine.

let t: TestApp;
const h = careApi(() => t);
let bus: EventBus;
let engine: RulesEngine;
let writer: SampleWriter;
let today = "";
const sent: { topic: string; at: number; body: { cmd: string; args: { state: string; color: string } } }[] = [];
const rt = {
  client: { connected: true },
  publish: async (topic: string, payload: string, opts?: { retain?: boolean }) => {
    if (opts?.retain) throw new Error("a wake reply is never retained");
    sent.push({ topic, at: Date.now(), body: JSON.parse(payload) });
  },
} as unknown as NodesRuntime;
const log = { warn() {}, debug() {} };

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  bus = new EventBus();
  engine = new RulesEngine({
    db: t.db,
    config: t.app.config,
    bus,
    log,
    notify: async () => {},
    ...potHooks(t.db, t.app.config),
  });
  engine.start();
  writer = new SampleWriter(t.db, {
    flushMs: 60_000,
    onWritten: (rows) => {
      for (const row of rows) bus.emit({ type: "sample", row });
    },
  });
  today = todayIn(await timezoneFor(t.db, t.app.config));
});
afterAll(async () => {
  await writer?.close();
  engine?.stop();
  await t?.close();
});

const wakeReply = (delayMs?: number) =>
  new WakeReply({
    db: t.db,
    config: t.app.config,
    writer,
    settle: () => engine.settled(),
    runtime: () => rt,
    log,
    delayMs,
  });
const ctxWith = (wake: WakeReply): IngestContext => ({ db: t.db, writer, now: () => new Date(), log, wake });
const s = () => Math.floor(Date.now() / 1000);
const msg = (c: IngestContext, topic: string, payload: unknown, retained = false) =>
  handleMessage(c, topic, Buffer.from(JSON.stringify(payload)), retained);
const repliesTo = (nid: string) => sent.filter((x) => x.topic === `rhizel/${nid}/cmd`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One wake through ingest; returns the node's replies after the reply had time to go. */
async function wake(nid: string, states: [string, number][], opts: { delayMs?: number; event?: boolean } = {}) {
  const w = wakeReply(opts.delayMs ?? 20);
  const c = ctxWith(w);
  if (opts.event) await msg(c, `rhizel/${nid}/event`, { type: "config_applied", ts: s(), data: {} });
  for (const [entity, val] of states) await msg(c, `rhizel/${nid}/e/${entity}/state`, { val, ts: s() });
  await sleep((opts.delayMs ?? 20) + 100);
  await w.idle();
  return repliesTo(nid);
}

describe("wake reply", () => {
  it("a battery pot wake gets set_attention about 300 ms after its last state", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const w = wakeReply();
    const c = ctxWith(w);
    const start = Date.now();
    await msg(c, `rhizel/${p.nodeId}/e/soil_moisture/state`, { val: 60, ts: s() });
    await sleep(150);
    expect(repliesTo(p.nodeId)).toHaveLength(0);
    await sleep(400);
    await w.idle();
    const r = repliesTo(p.nodeId);
    expect(r).toHaveLength(1);
    expect(r[0]!.at - start).toBeGreaterThanOrEqual(300);
    expect(r[0]!.body).toMatchObject({ cmd: "set_attention", args: { state: "ok" } });
    // The protocol's command shape: a short `req` the node answers under.
    expect(CmdSchema.safeParse(r[0]!.body).success).toBe(true);
    const [n] = await t.db.select().from(node).where(eq(node.id, p.nodeId));
    expect(n!.lastAttention).toBe("ok");
  });

  it("a busy engine never holds the reply past 1.2 s after the wake's last message", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const w = new WakeReply({
      db: t.db,
      config: t.app.config,
      writer,
      settle: () => new Promise<void>(() => {}),
      runtime: () => rt,
      log,
    });
    const start = Date.now();
    await msg(ctxWith(w), `rhizel/${p.nodeId}/e/soil_moisture/state`, { val: 60, ts: s() });
    await sleep(1500);
    await w.idle();
    const r = repliesTo(p.nodeId);
    expect(r).toHaveLength(1);
    expect(r[0]!.at - start).toBeLessThan(1500);
    w.stop();
  });

  it("a wake with three states and an event gets exactly one reply", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const r = await wake(
      p.nodeId,
      [
        ["soil_moisture", 60],
        ["air_temp", 21],
        ["battery", 80],
      ],
      { event: true },
    );
    expect(r).toHaveLength(1);
  });

  it("the reply flushes the samples first: a dry reading in the same wake makes the reply attention", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const r = await wake(p.nodeId, [["soil_moisture", 12]]);
    expect(r.at(-1)!.body.args.state).toBe("attention");
  });

  it("a hydroculture Top up due in 2 days answers ok; due today answers attention", async () => {
    const later = await potNode(t, { potType: "hydroculture", trigger: { mode: "after_days", days: 2 } });
    expect((await wake(later.nodeId, [["level_pot", 0]])).at(-1)!.body.args.state).toBe("ok");
    const [tk] = await t.db.select().from(task).where(eq(task.scopeId, later.systemId));
    expect(tk!.due).toBe(addDays(today, 2));
    const now = await potNode(t, { potType: "hydroculture", trigger: { mode: "now" } });
    expect((await wake(now.nodeId, [["level_pot", 0]])).at(-1)!.body.args.state).toBe("attention");
  });

  it("an offline soil pot with an overdue interval Water answers attention", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await t.db
      .update(careRule)
      .set({ anchorAt: new Date("2020-01-01T00:00:00Z") })
      .where(and(eq(careRule.scopeId, p.systemId), eq(careRule.kind, "water")));
    const ago = new Date(Date.now() - 24 * 3600_000);
    await t.db.update(node).set({ conn: "asleep", connAt: ago, lastSeenAt: ago }).where(eq(node.id, p.nodeId));
    // A battery reading only (no moisture): the node stays past 2 × report_s by its stored times.
    const w = wakeReply(10);
    w.touch(p.nodeId);
    await sleep(100);
    await w.idle();
    expect(repliesTo(p.nodeId).at(-1)!.body.args.state).toBe("attention");
    // The node page shows the same light as the reply (the care-rule fallback and the grower's timezone).
    const view = (await h.ok("GET", `/api/nodes/${p.nodeId}`)) as NodeView;
    expect(view.light_state).toBe("attention");
  });

  it("the node page and the wake reply use the grower's day, not UTC", async () => {
    // A reading task due "today" in a timezone already a day ahead of UTC counts on both.
    await t.db
      .insert(setting)
      .values({ key: "timezone", value: "Pacific/Kiritimati" })
      .onConflictDoUpdate({ target: setting.key, set: { value: "Pacific/Kiritimati" } });
    // 12:00 UTC: already the next day at UTC+14.
    const at = new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`);
    const restore = useClock({ now: () => at });
    try {
      const p = await potNode(t, { potType: "kratky" });
      const local = todayIn("Pacific/Kiritimati", at);
      expect(local).not.toBe(todayIn("UTC", at));
      await t.db.insert(task).values({
        scopeType: "system",
        scopeId: p.systemId,
        kind: "top_up",
        due: local,
        source: "reading",
        text: "x",
      });
      const view = (await h.ok("GET", `/api/nodes/${p.nodeId}`)) as NodeView;
      expect(view.light_state).toBe("attention");
      const w = wakeReply(10);
      w.touch(p.nodeId);
      await sleep(100);
      await w.idle();
      expect(repliesTo(p.nodeId).at(-1)!.body.args.state).toBe(view.light_state);
    } finally {
      restore();
      await t.db.delete(setting).where(eq(setting.key, "timezone"));
    }
  });

  it("a one-off reminder due today on the pot answers ok", async () => {
    const p = await potNode(t, { potType: "kratky" });
    await t.db
      .insert(task)
      .values({ scopeType: "system", scopeId: p.systemId, kind: "top_up", due: today, source: "one_off", text: "x" });
    expect((await wake(p.nodeId, [["level_pot", 1]])).at(-1)!.body.args.state).toBe("ok");
  });

  it("an open warning alert answers warn", async () => {
    const p = await potNode(t, { potType: "kratky" });
    await t.db.insert(alert).values({
      scopeType: "system",
      scopeId: p.systemId,
      kind: "out_of_range",
      severity: "warning",
      openedAt: new Date(),
    });
    expect((await wake(p.nodeId, [["level_pot", 1]])).at(-1)!.body.args.state).toBe("warn");
  });

  it("a usb node never gets a wake reply (LightSync still handles it)", async () => {
    const nid = nodeId("unit", 0xf60000);
    await seedMeta(t, unitMeta(nid));
    expect(await wake(nid, [["ph", 6]])).toHaveLength(0);
  });

  it("a retained replay at reconnect gets no reply", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const w = wakeReply(10);
    await msg(ctxWith(w), `rhizel/${p.nodeId}/e/soil_moisture/state`, { val: 50, ts: s() }, true);
    await sleep(100);
    await w.idle();
    expect(repliesTo(p.nodeId)).toHaveLength(0);
  });

  it("stop() before the timer fires sends nothing and throws nothing", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const w = wakeReply(50);
    await msg(ctxWith(w), `rhizel/${p.nodeId}/e/soil_moisture/state`, { val: 50, ts: s() });
    w.stop();
    await sleep(150);
    await w.idle();
    expect(repliesTo(p.nodeId)).toHaveLength(0);
    w.touch(p.nodeId);
    await sleep(100);
    expect(repliesTo(p.nodeId)).toHaveLength(0);
  });
});
