import { type ActivityEntry, type BatchView, HEAT_TASK_TEXT, type TaskView, todayIn } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activity, species, task } from "../src/db/schema.js";
import { runDigest } from "../src/notify/digest.js";
import { fillMissingKeys, syncBuiltinSpecies } from "../src/species/sync.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { heatApi } from "./heatHelpers.js";
import { makeTestApp, SPECIES_DATA_DIR, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { packetFor } from "./packetHelpers.js";

const TOMATO = "solanum-lycopersicum";
const PEPPER = "capsicum-annuum";

let t: TestApp;
let fake: Fake;
const c = careApi(() => t);
const { heater, tray, warms, heatOf, takeOff } = heatApi(c);
beforeAll(async () => {
  fake = await startFake();
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
  await fake?.close();
});

let room: string;
let v: string;
let mat: string;
beforeEach(async () => {
  room = await c.room();
  v = (await c.vessel(room)).id;
  mat = (await heater(room, [tray(v)])).id;
});

const sow = async (vessel_id: string, species_id = TOMATO, sown_count = 12) =>
  (await c.ok(
    "POST",
    "/api/seed-batches",
    { vessel_id, packet_id: await packetFor(t, species_id), sown_at: todayIn("UTC"), sown_count },
    201,
  )) as BatchView;
const count = (id: string, sprouted: number) =>
  c.ok("POST", `/api/seed-batches/${id}/counts`, { sprouted, alive: sprouted });
/** The open "Take off heat" tasks on a tray, as the app lists them. */
const due = async (vesselId = v) =>
  ((await c.ok("GET", "/api/tasks?days=0")) as TaskView[]).filter(
    (x) => x.source === "heat" && x.scope.id === vesselId,
  );
const rows = (vesselId = v) =>
  t.db
    .select()
    .from(task)
    .where(and(eq(task.source, "heat"), eq(task.scopeId, vesselId)));
const did = async (action: string, entryId: string) =>
  (await t.db.select().from(activity).where(eq(activity.action, action))).filter((a) => a.entryId === entryId);
/** A sown batch past half, so its tray has the task. */
const ready = async (vesselId = v) => {
  const b = await sow(vesselId);
  await count(b.id, 10);
  const [x] = await due(vesselId);
  return { batch: b, task: x! };
};

describe("take off heat: when it opens", () => {
  it("opens once more than half of the seeds are up, and says how many", async () => {
    const b = await sow(v);
    await count(b.id, 6);
    expect(await due()).toEqual([]);
    await count(b.id, 7);
    const [x] = await due();
    expect(x).toMatchObject({ kind: "custom", text: HEAT_TASK_TEXT, hint: "7 of 12 tomato seeds are up" });
    await count(b.id, 10);
    expect(await due()).toMatchObject([{ id: x!.id, hint: "10 of 12 tomato seeds are up" }]);
    const [opened] = await did("task.open", x!.id);
    expect(opened).toMatchObject({ actorType: "automation", actorLabel: "Heat check" });
    expect(opened!.reason).toMatchObject({ sprouted: 7, sown: 12 });
  });

  it("needs a heater picked for the tray: none, or one for the whole room, opens nothing", async () => {
    const other = await c.room();
    const cold = (await c.vessel(other)).id;
    await count((await sow(cold)).id, 12);
    await heater(other, [], { whole_room: true });
    await count((await sow(cold)).id, 12);
    expect(await due(cold)).toEqual([]);
  });

  it("not for a kind that likes to stay warm, nor for a tray one shares", async () => {
    const pepper = await sow(v, PEPPER);
    await count(pepper.id, 12);
    const tomato = await sow(v);
    await count(tomato.id, 12);
    expect(await due()).toEqual([]);
    // The peppers are gone: the next count asks.
    await c.ok("PATCH", `/api/seed-batches/${pepper.id}`, { status: "done" });
    await count(tomato.id, 12);
    expect(await due()).toHaveLength(1);
  });

  it("closes when a keep-warm batch is sown into the tray", async () => {
    await ready();
    await sow(v, PEPPER);
    expect(await due()).toEqual([]);
  });

  it("a shared tray has one task, for as long as one of its batches is ready", async () => {
    const { batch, task: x } = await ready();
    const second = await sow(v);
    await count(second.id, 12);
    expect(await due()).toHaveLength(1);
    await c.ok("PATCH", `/api/seed-batches/${batch.id}`, { status: "done" });
    expect(await due()).toMatchObject([{ id: x.id, hint: "12 of 12 tomato seeds are up" }]);
    await c.ok("PATCH", `/api/seed-batches/${second.id}`, { status: "done" });
    expect(await due()).toEqual([]);
  });
});

describe("take off heat: when it closes by itself", () => {
  it("moving the mat away closes it, and the next count after it is back opens a new one", async () => {
    const { batch, task: x } = await ready();
    const next = (await c.vessel(room)).id;
    await warms(mat, [tray(next)]);
    expect(await due()).toEqual([]);
    expect((await rows())[0]).toMatchObject({ state: "done", closedBy: null });
    expect(await did("task.close", x.id)).toHaveLength(1);
    await warms(mat, [tray(v)]);
    expect(await due()).toEqual([]);
    await count(batch.id, 11);
    expect(await due()).toHaveLength(1);
  });

  it("taking the tray off, deleting or retiring the mat, or moving the tray to another room closes it", async () => {
    await ready();
    await takeOff(v);
    expect(await due()).toEqual([]);

    const w = (await c.vessel(room)).id;
    const second = (await heater(room, [tray(w)])).id;
    await ready(w);
    await c.ok("DELETE", `/api/equipment/${second}`);
    expect(await due(w)).toEqual([]);

    const u = (await c.vessel(room)).id;
    const third = (await heater(room, [tray(u)])).id;
    await ready(u);
    await c.ok("POST", `/api/equipment/${third}/retire`);
    expect(await due(u)).toEqual([]);

    const x = (await c.vessel(room)).id;
    await heater(room, [tray(x)]);
    await ready(x);
    await c.ok("PATCH", `/api/vessels/${x}`, { location_id: await c.room() });
    expect(await due(x)).toEqual([]);
  });

  it("undoing the count that opened it closes it", async () => {
    const { task: x } = await ready();
    const all = (await c.ok("GET", "/api/activity?limit=20")).entries as ActivityEntry[];
    const e = all.find((a) => a.action === "batch.count")!;
    const res = await c.api("POST", `/api/activity/${e.id}/undo`, {});
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect(await due()).toEqual([]);
    expect(await did("task.close", x.id)).toHaveLength(1);
  });

  it("answering keep warm for the kind closes it", async () => {
    const mine = await c.ok(
      "POST",
      "/api/species",
      {
        id: "my-basil",
        names: { common: "Basil" },
        kind: "both",
        stages: ["seedling"],
        profiles: { default: {} },
      },
      201,
    );
    const b = await sow(v, "my-basil");
    await count(b.id, 12);
    // A kind without an answer gets the reminder.
    expect(await due()).toHaveLength(1);
    const { source: _s, edited: _e, ...body } = mine;
    await c.ok("PUT", "/api/species/my-basil", { ...body, after_sprouting: "keep_warm" });
    expect(await due()).toEqual([]);
  });
});

describe("take off heat: answering it", () => {
  it("done takes the tray off the mat, undo puts both back", async () => {
    const next = (await c.vessel(room)).id;
    await warms(mat, [tray(v), tray(next)]);
    const { batch, task: x } = await ready();
    const done = await c.ok("POST", `/api/tasks/${x.id}/done`, {}, 201);
    // The answer says what the mat warms now, so the app needs no second request.
    expect(done.warms).toMatchObject([{ equipment_id: mat, places: [{ type: "vessel", id: next }] }]);
    expect((await heatOf(v)).on).toEqual([]);
    expect((await heatOf(next)).on).toHaveLength(1);
    expect(await due()).toEqual([]);

    await c.ok("DELETE", `/api/maintenance/${done.maintenance_id}`, undefined, 204);
    expect((await heatOf(v)).on.map((h) => h.equipment_id)).toEqual([mat]);
    expect((await heatOf(next)).on).toHaveLength(1);
    expect(await due()).toMatchObject([{ id: x.id }]);
    // And it can be done again.
    await c.ok("POST", `/api/tasks/${x.id}/done`, {}, 201);
    expect((await heatOf(v)).on).toEqual([]);
    // Done is an answer: back on the mat, the same batch isn't asked about again.
    await warms(mat, [tray(v)]);
    await count(batch.id, 12);
    expect(await due()).toEqual([]);
  });

  it("undo after the mat went to another tray keeps that tray warm too", async () => {
    const { task: x } = await ready();
    const done = await c.ok("POST", `/api/tasks/${x.id}/done`, {}, 201);
    const next = (await c.vessel(room)).id;
    await warms(mat, [tray(next)]);
    await c.ok("DELETE", `/api/maintenance/${done.maintenance_id}`, undefined, 204);
    expect((await heatOf(v)).on).toHaveLength(1);
    expect((await heatOf(next)).on).toHaveLength(1);
  });

  it("undo with the batch closed since puts the heat back but opens nothing", async () => {
    const { batch, task: x } = await ready();
    const done = await c.ok("POST", `/api/tasks/${x.id}/done`, {}, 201);
    await c.ok("PATCH", `/api/seed-batches/${batch.id}`, { status: "done" });
    await c.ok("DELETE", `/api/maintenance/${done.maintenance_id}`, undefined, 204);
    expect((await heatOf(v)).on).toHaveLength(1);
    expect(await due()).toEqual([]);
  });

  it("undo with its batch closed since asks about the batch that is still ready", async () => {
    const { batch, task: x } = await ready();
    const other = await sow(v);
    await count(other.id, 12);
    const done = await c.ok("POST", `/api/tasks/${x.id}/done`, {}, 201);
    await c.ok("PATCH", `/api/seed-batches/${batch.id}`, { status: "done" });
    await c.ok("DELETE", `/api/maintenance/${done.maintenance_id}`, undefined, 204);
    expect(await due()).toMatchObject([{ id: x.id, hint: "12 of 12 tomato seeds are up" }]);
  });

  it("an answer to a count that is undone doesn't silence the batch", async () => {
    const { batch, task: x } = await ready();
    await c.ok("POST", `/api/tasks/${x.id}/done`, {}, 201);
    const all = (await c.ok("GET", "/api/activity?limit=20")).entries as ActivityEntry[];
    await c.ok("POST", `/api/activity/${all.find((a) => a.action === "batch.count")!.id}/undo`, {});
    await warms(mat, [tray(v)]);
    expect(await due()).toEqual([]);
    await count(batch.id, 12);
    expect(await due()).toHaveLength(1);
  });

  it("a count saved while the mat moves away leaves no task behind", async () => {
    const next = (await c.vessel(room)).id;
    for (let i = 0; i < 12; i++) {
      await warms(mat, [tray(v)]);
      const b = await sow(v);
      await Promise.all([count(b.id, 12), warms(mat, [tray(next)])]);
      expect(await due(), `round ${i}`).toEqual([]);
    }
  });

  it("skip silences it for that batch only", async () => {
    const { batch, task: x } = await ready();
    await c.ok("POST", `/api/tasks/${x.id}/skip`, {}, 204);
    await count(batch.id, 12);
    expect(await due()).toEqual([]);
    expect((await heatOf(v)).on).toHaveLength(1);
    await count((await sow(v)).id, 12);
    expect(await due()).toHaveLength(1);
  });

  it("snoozed it waits, and still closes when the mat goes", async () => {
    const { batch, task: x } = await ready();
    await c.ok("POST", `/api/tasks/${x.id}/snooze`, { days: 2 }, 204);
    await count(batch.id, 12);
    expect(await due()).toEqual([]);
    expect(await rows()).toHaveLength(1);
    await takeOff(v);
    expect((await rows())[0]!.state).toBe("done");
  });

  it("catch up skips it, and its undo brings it back", async () => {
    const { task: x } = await ready();
    const res = await c.ok("POST", "/api/tasks/catch-up", { skip: [x.id] });
    expect(res.skipped).toEqual([x.id]);
    expect(await due()).toEqual([]);
    expect((await c.ok("POST", `/api/tasks/catch-up/${res.group_id}/undo`)).restored).toEqual([x.id]);
    expect(await due()).toMatchObject([{ id: x.id }]);
    // Open again, so no longer an answer: a skip after it counts anew.
    expect((await rows())[0]!.state).toBe("open");
  });
});

describe("take off heat: elsewhere", () => {
  it("is in the assistant's whats_due and can be done there", async () => {
    const { task: x } = await ready();
    const mcp = await mcpClient(t, (await makeKey(t)).token);
    const list = JSON.stringify(await mcp.callTool({ name: "whats_due", arguments: {} }));
    expect(list).toContain(x.id);
    expect(list).toContain("10 of 12 tomato seeds are up");
    await mcp.callTool({ name: "complete_task", arguments: { task_id: x.id, reason: "The seeds are up" } });
    expect((await heatOf(v)).on).toEqual([]);
    await mcp.close();
  });

  it("counts in the digest, and opening it sends nothing of its own", async () => {
    const own = await makeTestApp({ species: true });
    const shared = t;
    t = own;
    try {
      own.app.config.appriseUrl = `${fake.url}/apprise`;
      fake.requests.length = 0;
      fake.reply(200);
      await c.ok(
        "POST",
        "/api/notify/targets",
        { name: "Phone", url: "ntfy://phone", topics: ["*"], enabled: true },
        201,
      );
      const r = await c.room();
      const w = (await c.vessel(r)).id;
      await heater(r, [tray(w)]);
      await ready(w);
      expect(fake.requests).toHaveLength(0);
      const now = new Date(`${todayIn("UTC")}T12:00:00Z`);
      await runDigest(own.db, own.app.config, now);
      expect(fake.requests.map((q) => q.body).join()).toContain(HEAT_TASK_TEXT);
    } finally {
      t = shared;
      await own.close();
    }
  });
});

describe("after sprouting on a kind", () => {
  const stored = async (id: string) =>
    ((await t.db.select().from(species).where(eq(species.id, id)))[0]!.data as Record<string, unknown>).after_sprouting;
  const body = async (id: string) => {
    const { source: _s, edited: _e, ...rest } = await c.ok("GET", `/api/species/${id}`);
    return rest as Record<string, unknown>;
  };

  it("comes from the built-in files", async () => {
    expect((await body(TOMATO)).after_sprouting).toBe("off_heat");
    expect((await body(PEPPER)).after_sprouting).toBe("keep_warm");
  });

  it("is filled in on an edited built-in that never had it, and never overwrites the grower's answer", async () => {
    const { after_sprouting: _drop, ...rest } = await body("capsicum-chinense");
    await t.db
      .update(species)
      .set({ data: { ...rest, names: { common: "Mine" } }, editedAt: new Date() })
      .where(eq(species.id, "capsicum-chinense"));
    await syncBuiltinSpecies(t.db, SPECIES_DATA_DIR);
    expect(await stored("capsicum-chinense")).toBe("keep_warm");

    await c.ok("PUT", "/api/species/capsicum-chinense", {
      ...(await body("capsicum-chinense")),
      after_sprouting: "off_heat",
    });
    await syncBuiltinSpecies(t.db, SPECIES_DATA_DIR);
    expect(await stored("capsicum-chinense")).toBe("off_heat");

    await c.ok("PUT", "/api/species/capsicum-chinense", {
      ...(await body("capsicum-chinense")),
      after_sprouting: null,
    });
    await fillMissingKeys(t.db, SPECIES_DATA_DIR);
    expect(await stored("capsicum-chinense")).toBeNull();
  });

  it("update_species sets it and leaving it out keeps it", async () => {
    const mcp = await mcpClient(t, (await makeKey(t)).token);
    const { after_sprouting: _drop, ...rest } = await body("capsicum-baccatum");
    await mcp.callTool({ name: "update_species", arguments: { ...rest, reason: "Same as before" } });
    expect(await stored("capsicum-baccatum")).toBe("keep_warm");
    await mcp.callTool({
      name: "update_species",
      arguments: { ...rest, after_sprouting: "off_heat", reason: "Asked to" },
    });
    expect(await stored("capsicum-baccatum")).toBe("off_heat");
    await mcp.close();
  });
});
