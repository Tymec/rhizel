import type { PotButton } from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { addMaintenance } from "../src/care/logs.js";
import { potHooks } from "../src/care/potTasks.js";
import { completeTask } from "../src/care/tasks.js";
import { careEvents } from "../src/care/timeline.js";
import { maintenance, node, nodeEvent, system, task } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { handleMessage, type IngestContext } from "../src/ingest/handle.js";
import { SampleWriter } from "../src/ingest/writer.js";
import { handleButtonPress } from "../src/nodes/button.js";
import { RulesEngine } from "../src/rules/engine.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, potNode, seedMeta } from "./nodeHelpers.js";

// MG design, Button: the server decides what a press means; deduped, backdated, never reopened by its own wake.

let t: TestApp;
let bus: EventBus;
let engine: RulesEngine;
let ctx: IngestContext;
let now = new Date();

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  bus = new EventBus();
  engine = new RulesEngine({
    db: t.db,
    config: t.app.config,
    bus,
    log: { warn() {}, debug() {} },
    notify: async () => {},
    now: () => now,
    ...potHooks(t.db, t.app.config),
  });
  engine.start();
  ctx = {
    db: t.db,
    writer: new SampleWriter(t.db, {
      flushMs: 60_000,
      onWritten: (rows) => {
        for (const row of rows) bus.emit({ type: "sample", row });
      },
    }),
    now: () => now,
    log: { warn() {}, debug() {} },
  };
});
afterAll(async () => {
  await ctx?.writer.close();
  engine?.stop();
  await t?.close();
});

const s = (d: Date) => Math.floor(d.getTime() / 1000);
/** From one moment per file, so a time written and the same time expected never fall either side of a second. */
const BASE = Math.floor(Date.now() / 1000) * 1000;
const ago = (min: number) => new Date(BASE - min * 60_000);
const msg = (topic: string, payload: unknown) => handleMessage(ctx, topic, Buffer.from(JSON.stringify(payload)), false);
const settle = async () => {
  await ctx.writer.flush();
  await engine.idle();
};

async function pot(potType: Parameters<typeof potNode>[1]["potType"], button: PotButton = "watered") {
  const p = await potNode(t, { potType });
  await t.db.update(node).set({ potButton: button }).where(eq(node.id, p.nodeId));
  return p;
}
const press = (nid: string, at: Date) => handleButtonPress(t.db, { nodeId: nid, pressAt: at });
const logsOn = (systemId: string) =>
  t.db
    .select()
    .from(maintenance)
    .where(and(eq(maintenance.scopeType, "system"), eq(maintenance.scopeId, systemId)))
    .orderBy(maintenance.kind);
const readingTasks = (systemId: string) =>
  t.db
    .select()
    .from(task)
    .where(and(eq(task.scopeType, "system"), eq(task.scopeId, systemId), eq(task.source, "reading")));
const buttonActivity = async (systemId: string) =>
  (await t.db.execute(sql`SELECT actor_type, actor_id, actor_label, data FROM activity
    WHERE action = 'node.button' AND target_id = ${systemId} ORDER BY time`)) as unknown as {
    actor_type: string;
    actor_id: string | null;
    actor_label: string;
    data: Record<string, unknown>;
  }[];
const pressEvents = (nid: string) =>
  t.db
    .select()
    .from(nodeEvent)
    .where(and(eq(nodeEvent.nodeId, nid), eq(nodeEvent.type, "button_press")));

/** A dry soil reading through ingest and the engine: opens Water. */
async function dry(nid: string, at: Date, value = 20) {
  await msg(`rhizel/${nid}/e/soil_moisture/state`, { val: value, ts: s(at) });
  await settle();
}
const appLog = (systemId: string, kind: "water", at: Date) =>
  t.db.transaction((tx) =>
    withActor(USER, () => addMaintenance(tx, { scope_type: "system", scope_id: systemId, kind, at: at.toISOString() })),
  );

describe("button press", () => {
  it("soil, Watered: logs water at the press ts on the pot and completes the open Water task", async () => {
    const p = await pot("soil_pot");
    await dry(p.nodeId, ago(30));
    expect((await readingTasks(p.systemId)).filter((x) => x.state === "open")).toHaveLength(1);
    const at = ago(1);
    expect(await press(p.nodeId, at)).toBe("logged");
    const logs = await logsOn(p.systemId);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ kind: "water", source: "node" });
    expect(logs[0]!.time.getTime()).toBe(at.getTime());
    expect(logs[0]!.data).toMatchObject({ via: "button", node_id: p.nodeId });
    const [tk] = await readingTasks(p.systemId);
    expect(tk).toMatchObject({ state: "done", closedBy: "grower", maintenanceId: logs[0]!.id });
    expect(tk!.doneAt!.getTime()).toBe(at.getTime());
  });

  it("soil, Fed: logs fertilize and water", async () => {
    const p = await pot("soil_pot", "fed");
    expect(await press(p.nodeId, ago(1))).toBe("logged");
    expect((await logsOn(p.systemId)).map((l) => l.kind)).toEqual(["fertilize", "water"]);
  });

  it("kratky, Watered: logs top_up", async () => {
    const p = await pot("kratky");
    expect(await press(p.nodeId, ago(1))).toBe("logged");
    expect((await logsOn(p.systemId)).map((l) => l.kind)).toEqual(["top_up"]);
  });

  it("Misted logs mist; Checked logs check; Nothing logs nothing but keeps the event", async () => {
    const a = await pot("soil_pot", "misted");
    const b = await pot("soil_pot", "checked");
    const c = await pot("soil_pot", "nothing");
    expect(await press(a.nodeId, ago(1))).toBe("logged");
    expect(await press(b.nodeId, ago(1))).toBe("logged");
    expect(await press(c.nodeId, ago(1))).toBe("nothing");
    expect((await logsOn(a.systemId)).map((l) => l.kind)).toEqual(["mist"]);
    const [check] = await logsOn(b.systemId);
    expect(check).toMatchObject({ kind: "check" });
    expect(check!.data).toMatchObject({ what: "pests_health" });
    expect(await logsOn(c.systemId)).toHaveLength(0);
    expect(await pressEvents(c.nodeId)).toHaveLength(1);
  });

  it("with no task open the press still logs", async () => {
    const p = await pot("soil_pot");
    expect(await press(p.nodeId, ago(1))).toBe("logged");
    expect(await logsOn(p.systemId)).toHaveLength(1);
    expect(await readingTasks(p.systemId)).toHaveLength(0);
  });

  it("a second delivery of the same press (same ts) does nothing", async () => {
    const p = await pot("soil_pot");
    const at = ago(1);
    expect(await press(p.nodeId, at)).toBe("logged");
    expect(await press(p.nodeId, at)).toBe("duplicate");
    expect(await logsOn(p.systemId)).toHaveLength(1);
    expect(await pressEvents(p.nodeId)).toHaveLength(1);
  });

  it("a water log from the app 3 min before makes the press do nothing and Activity shows it with reason recent_log", async () => {
    const p = await pot("soil_pot");
    await appLog(p.systemId, "water", ago(4));
    expect(await press(p.nodeId, ago(1))).toBe("ignored");
    expect(await logsOn(p.systemId)).toHaveLength(1);
    const [a] = await buttonActivity(p.systemId);
    expect(a!.data).toMatchObject({ result: "ignored", reason: "recent_log", minutes_ago: 3, kinds: ["water"] });
  });

  it("Fed 3 min after an app water log logs only the feed; Activity names the kind it skipped", async () => {
    const p = await pot("soil_pot", "fed");
    await appLog(p.systemId, "water", ago(4));
    expect(await press(p.nodeId, ago(1))).toBe("logged");
    expect((await logsOn(p.systemId)).map((l) => l.kind)).toEqual(["fertilize", "water"]);
    const [a] = await buttonActivity(p.systemId);
    expect(a!.data).toMatchObject({ result: "logged", kinds: ["fertilize"], skipped: ["water"] });
  });

  it("a buffered press 5 h old when a newer water log exists does nothing (newer_log)", async () => {
    const p = await pot("soil_pot");
    await appLog(p.systemId, "water", ago(60));
    expect(await press(p.nodeId, ago(300))).toBe("ignored");
    expect(await logsOn(p.systemId)).toHaveLength(1);
    expect((await buttonActivity(p.systemId))[0]!.data).toMatchObject({ result: "ignored", reason: "newer_log" });
  });

  it("a buffered press completes only a task created before it, with done = press time", async () => {
    // Task opened 4 h ago, press from 3 h ago: completed at the press time.
    const a = await pot("soil_pot");
    await dry(a.nodeId, ago(250));
    await t.db
      .update(task)
      .set({ createdAt: ago(240) })
      .where(eq(task.scopeId, a.systemId));
    const at = ago(180);
    expect(await press(a.nodeId, at)).toBe("logged");
    const [done] = await readingTasks(a.systemId);
    expect(done).toMatchObject({ state: "done", closedBy: "grower" });
    expect(done!.doneAt!.getTime()).toBe(at.getTime());
    // Task opened now, press from 3 h ago: logged, the newer task stays open.
    const b = await pot("soil_pot");
    await dry(b.nodeId, ago(5));
    expect(await press(b.nodeId, ago(180))).toBe("logged");
    expect(await logsOn(b.systemId)).toHaveLength(1);
    expect((await readingTasks(b.systemId))[0]).toMatchObject({ state: "open" });
  });

  it("a press whose care fails keeps the event, logs the error and still gets its wake reply", async () => {
    const p = await pot("soil_pot");
    await t.db.execute(
      sql.raw(`CREATE OR REPLACE FUNCTION test_refuse_care() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'care store down'; END $$ LANGUAGE plpgsql`),
    );
    await t.db.execute(
      sql.raw(`CREATE TRIGGER test_refuse_care BEFORE INSERT ON maintenance FOR EACH ROW
        WHEN (NEW.scope_id::text = '${p.systemId}') EXECUTE FUNCTION test_refuse_care()`),
    );
    const warned: object[] = [];
    const touched: string[] = [];
    const c: IngestContext = {
      ...ctx,
      log: { warn: (o) => warned.push(o), debug() {} },
      wake: { touch: (id: string) => touched.push(id) } as unknown as IngestContext["wake"],
    };
    try {
      now = new Date();
      await handleMessage(
        c,
        `rhizel/${p.nodeId}/event`,
        Buffer.from(JSON.stringify({ type: "button_press", ts: s(ago(1)), data: {} })),
        false,
      );
    } finally {
      await t.db.execute(sql.raw("DROP TRIGGER test_refuse_care ON maintenance"));
    }
    expect(await logsOn(p.systemId)).toHaveLength(0);
    expect(await pressEvents(p.nodeId)).toHaveLength(1);
    expect(await buttonActivity(p.systemId)).toHaveLength(0);
    expect(warned).toEqual([
      expect.objectContaining({ node: p.nodeId, err: expect.stringContaining("care store down") }),
    ]);
    expect(touched).toEqual([p.nodeId]);
  });

  it("a redelivered press whose care failed tries again and logs once; a further redelivery does nothing", async () => {
    const p = await pot("soil_pot");
    const at = ago(1);
    await t.db.execute(
      sql.raw(`CREATE OR REPLACE FUNCTION test_refuse_care_once() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'care store down'; END $$ LANGUAGE plpgsql`),
    );
    await t.db.execute(
      sql.raw(`CREATE TRIGGER test_refuse_care_once BEFORE INSERT ON maintenance FOR EACH ROW
        WHEN (NEW.scope_id::text = '${p.systemId}') EXECUTE FUNCTION test_refuse_care_once()`),
    );
    try {
      expect(await press(p.nodeId, at)).toBe("failed");
      // Still failing: the redelivery tries again and fails again, keeping the one event.
      expect(await press(p.nodeId, at)).toBe("failed");
    } finally {
      await t.db.execute(sql.raw("DROP TRIGGER test_refuse_care_once ON maintenance"));
    }
    expect(await logsOn(p.systemId)).toHaveLength(0);
    expect(await press(p.nodeId, at)).toBe("logged");
    expect(await press(p.nodeId, at)).toBe("duplicate");
    expect(await logsOn(p.systemId)).toHaveLength(1);
    expect(await buttonActivity(p.systemId)).toHaveLength(1);
    const events = await pressEvents(p.nodeId);
    expect(events).toHaveLength(1);
    expect(events[0]!.data).toEqual({});
  });

  it("a press whose ts is unbelievable (year 2020) logs at arrival time", async () => {
    const p = await pot("soil_pot");
    now = new Date();
    await msg(`rhizel/${p.nodeId}/event`, { type: "button_press", ts: s(new Date("2020-06-01T00:00:00Z")), data: {} });
    const [l] = await logsOn(p.systemId);
    expect(l!.time.getTime()).toBe(now.getTime());
  });

  it("a press from a usb node, a waiting node or a node on a dwc system logs nothing", async () => {
    const usb = await pot("soil_pot");
    await t.db.update(node).set({ power: "usb" }).where(eq(node.id, usb.nodeId));
    const dwc = await pot("soil_pot");
    await t.db.update(system).set({ type: "dwc" }).where(eq(system.id, dwc.systemId));
    const waiting = nodeId("pot", 0xf50000);
    await seedMeta(t, potMeta(waiting));
    for (const nid of [usb.nodeId, dwc.nodeId, waiting]) expect(await press(nid, ago(1))).toBe("refused");
    expect(await logsOn(usb.systemId)).toHaveLength(0);
    expect(await logsOn(dwc.systemId)).toHaveLength(0);
    expect(await pressEvents(waiting)).toHaveLength(1);
  });

  it("the press then the same wake's dry reading (taken 1 s before the press) do not reopen Water", async () => {
    const p = await pot("soil_pot");
    now = new Date();
    const at = ago(0);
    await msg(`rhizel/${p.nodeId}/event`, { type: "button_press", ts: s(at), data: {} });
    await msg(`rhizel/${p.nodeId}/e/soil_moisture/state`, { val: 15, ts: s(at) - 1 });
    await settle();
    expect(await logsOn(p.systemId)).toHaveLength(1);
    expect(await readingTasks(p.systemId)).toHaveLength(0);
  });

  it("a dry reading processed before the press (reordered) is closed by the press", async () => {
    const p = await pot("soil_pot");
    const at = ago(0);
    await dry(p.nodeId, new Date(at.getTime() - 1000));
    expect((await readingTasks(p.systemId))[0]).toMatchObject({ state: "open" });
    expect(await press(p.nodeId, at)).toBe("logged");
    expect((await readingTasks(p.systemId))[0]).toMatchObject({ state: "done", closedBy: "grower" });
  });

  it("Activity names the kinds a press closed, not only the kinds it logged", async () => {
    const p = await pot("soil_pot", "fed");
    const at = ago(0);
    await dry(p.nodeId, new Date(at.getTime() - 1000));
    expect(await press(p.nodeId, at)).toBe("logged");
    const [a] = await buttonActivity(p.systemId);
    const d = a!.data as { kinds: string[]; closed_kinds: string[]; task_ids: string[] };
    expect(d.kinds).toHaveLength(2);
    expect(d.task_ids).toHaveLength(1);
    expect(d.closed_kinds).toEqual(["water"]);
  });

  it("Activity shows the node as the actor", async () => {
    const p = await pot("soil_pot");
    await t.db.update(node).set({ name: "Basil pot node" }).where(eq(node.id, p.nodeId));
    await press(p.nodeId, ago(1));
    const [a] = await buttonActivity(p.systemId);
    expect(a).toMatchObject({ actor_type: "automation", actor_label: "Basil pot node" });
    expect(a!.data).toMatchObject({ result: "logged", kinds: ["water"], node_id: p.nodeId });
  });

  it("concurrent: an app water log in flight makes a press at the same moment wait for it, then do nothing", async () => {
    const p = await pot("soil_pot");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let logged!: () => void;
    const inFlight = new Promise<void>((r) => (logged = r));
    const app = t.db.transaction((tx) =>
      withActor(USER, async () => {
        await addMaintenance(tx, {
          scope_type: "system",
          scope_id: p.systemId,
          kind: "water",
          at: ago(0).toISOString(),
        });
        logged();
        await held;
      }),
    );
    await inFlight;
    const pressing = press(p.nodeId, ago(0));
    await new Promise((r) => setTimeout(r, 300));
    release();
    await app;
    expect(await pressing).toBe("ignored");
    expect(await logsOn(p.systemId)).toHaveLength(1);
  });

  it("concurrent: a press and the app's Done on the same Water task log once, the later is refused", async () => {
    const p = await pot("soil_pot");
    await dry(p.nodeId, ago(30));
    const [open] = (await readingTasks(p.systemId)).filter((x) => x.state === "open");
    // Hold the pot so both queue on it: the press first, then the app's Done (which has read the task as open).
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const holding = new Promise<void>((r) => (locked = r));
    const holder = t.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM system WHERE id = ${p.systemId} FOR UPDATE`);
      locked();
      await held;
    });
    await holding;
    const pressing = press(p.nodeId, ago(0));
    await new Promise((r) => setTimeout(r, 200));
    const done = withActor(USER, () => completeTask(t.db, t.app.config, open!.id, {})).then(
      () => "done",
      (e: Error) => e.message,
    );
    await new Promise((r) => setTimeout(r, 200));
    release();
    await holder;
    expect(await pressing).toBe("logged");
    expect(await done).toBe("That task is already done");
    const logs = await logsOn(p.systemId);
    expect(logs).toHaveLength(1);
    const [tk] = await readingTasks(p.systemId);
    expect(tk).toMatchObject({ state: "done", maintenanceId: logs[0]!.id });
  });

  it("a button log from an unnamed node says null, never the raw id", async () => {
    const p = await pot("soil_pot");
    await t.db.update(node).set({ name: null }).where(eq(node.id, p.nodeId));
    expect(await press(p.nodeId, ago(1))).toBe("logged");
    const events = await careEvents(t.db, [{ type: "system", id: p.systemId }]);
    const data = events.find((e) => e.kind === "maintenance")?.data;
    expect(data).toMatchObject({ via: "button", via_button: null });
  });

  it("the pot's history names the node a button log came from", async () => {
    const p = await pot("soil_pot");
    await t.db.update(node).set({ name: "Fig pot node" }).where(eq(node.id, p.nodeId));
    expect(await press(p.nodeId, ago(1))).toBe("logged");
    const events = await careEvents(t.db, [{ type: "system", id: p.systemId }]);
    expect(events.find((e) => e.kind === "maintenance")?.data).toMatchObject({
      via: "button",
      via_button: "Fig pot node",
    });
  });
});
