import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { completeTask, createOneOffTask, listTasks, logReadingWithChecks } from "../src/care/tasks.js";
import { activity, system } from "../src/db/schema.js";
import { findEntities } from "../src/mcp/find.js";
import { recordLeakTest } from "../src/places/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, room, tote, plant, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const as = <T>(fn: () => Promise<T>) => withActor(USER, fn);
const actions = async (targetId: string) =>
  (await t.db.select().from(activity).where(eq(activity.targetId, targetId))).map((r) => r.action);

describe("createOneOffTask", () => {
  it("opens a task that lists, completes and is logged", async () => {
    const sys = await tote(await room());
    const made = await as(() =>
      createOneOffTask(t.db, {
        scope_type: "system",
        scope_id: sys.id,
        kind: "check",
        due: "2026-01-01",
        text: "Look at the towels",
      }),
    );
    const listed = (await listTasks(t.db, t.app.config, { days: 0 })).find((x) => x.id === made.id);
    expect(listed).toMatchObject({ source: "one_off", kind: "check", text: "Look at the towels", due: "2026-01-01" });
    const [row] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.targetId, sys.id), eq(activity.action, "task.open")));
    expect(row!.data).toMatchObject({ kind: "check", due: "2026-01-01", text: "Look at the towels" });
    await as(() => completeTask(t.db, t.app.config, made.id, {}));
    expect((await listTasks(t.db, t.app.config, { days: 0 })).some((x) => x.id === made.id)).toBe(false);
  });

  it("refuses an unknown scope", async () => {
    await expect(
      as(() =>
        createOneOffTask(t.db, {
          scope_type: "plant",
          scope_id: randomUUID(),
          kind: "custom",
          due: "2026-01-01",
          text: "x",
        }),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("logReadingWithChecks", () => {
  it("a reading out of range opens an adjust task in the same group", async () => {
    const sys = await tote(await room());
    await plant({ type: "site", id: sys.sites[0]!.id });
    await as(() => logReadingWithChecks(t.db, t.app.config, { scope_type: "system", scope_id: sys.id, ph: 8.4 }));
    const rows = await t.db.select().from(activity).where(eq(activity.targetId, sys.id));
    const reading = rows.find((r) => r.action === "reading.add")!;
    const opened = rows.find((r) => r.action === "task.open")!;
    expect(opened.actorType).toBe("automation");
    expect(reading.groupId).not.toBeNull();
    expect(opened.groupId).toBe(reading.groupId);
  });
});

describe("recordLeakTest bounds and confirmation", () => {
  it("refuses a pass time in the future or before the system existed", async () => {
    const sys = await tote(await room());
    const future = new Date(Date.now() + 10 * 60_000).toISOString();
    await expect(recordLeakTest(t.db, sys.id, { own_alarm: true, passed_at: future })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      recordLeakTest(t.db, sys.id, { own_alarm: true, passed_at: "2020-01-01T00:00:00Z" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(await actions(sys.id)).not.toContain("system.leak_test");
  });

  it("keeps how the grower confirmed in the activity entry", async () => {
    const sys = await tote(await room());
    const [row] = await t.db.select({ createdAt: system.createdAt }).from(system).where(eq(system.id, sys.id));
    const passedAt = new Date(row!.createdAt.getTime() + 1000).toISOString();
    await as(() =>
      recordLeakTest(
        t.db,
        sys.id,
        { own_alarm: true, passed_at: passedAt },
        { confirmation: { method: "quote", owner_confirmation: "yes, dry towels" }, confirmed: "“yes, dry towels”" },
      ),
    );
    const [entry] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.targetId, sys.id), eq(activity.action, "system.leak_test")));
    expect(entry!.data).toMatchObject({
      confirmation: { method: "quote", owner_confirmation: "yes, dry towels" },
      confirmed: "“yes, dry towels”",
    });
  });
});

describe("findEntities", () => {
  let ids: Record<string, string>;
  beforeAll(async () => {
    const a = await room("Bedroom");
    // Two rooms with one name happen in old data (before names had to be unique).
    const b = await room("Spare");
    await t.db.execute(`update location set name = 'Bedroom' where id = '${b}'`);
    const sys = await tote(a, { name: "Pepper tote" });
    const p = await plant(
      { type: "site", id: sys.sites[0]!.id },
      { name: "Habanero", species_id: "capsicum-chinense" },
    );
    const v = await vessel(a, { name: "Seed tray" });
    const r = await ok("POST", "/api/racks", { location_id: a, name: "Wire shelf" }, 201);
    ids = { a, b, sys: sys.id, p: p.id, v: v.id, r: r.id };
  });

  it("finds each kind by name", async () => {
    const one = async (q: string) => (await findEntities(t.db, q))[0];
    expect(await one("pepper tote")).toMatchObject({ id: ids.sys, kind: "system", name: "Pepper tote" });
    expect(await one("habanero")).toMatchObject({
      id: ids.p,
      kind: "plant",
      where: expect.stringContaining("Bedroom"),
    });
    expect(await one("seed tray")).toMatchObject({ id: ids.v, kind: "vessel" });
    expect(await one("wire")).toMatchObject({ id: ids.r, kind: "rack" });
    expect(await findEntities(t.db, "tomato", { kinds: ["species"] })).toEqual([
      expect.objectContaining({ id: "solanum-lycopersicum", kind: "species" }),
    ]);
  });

  it("tolerates a one-letter typo and accents", async () => {
    expect((await findEntities(t.db, "habanro"))[0]).toMatchObject({ id: ids.p });
    expect((await findEntities(t.db, "hábanero"))[0]).toMatchObject({ id: ids.p });
  });

  it("returns every tie so the assistant can ask", async () => {
    const rooms = await findEntities(t.db, "bedroom", { kinds: ["room"] });
    expect(rooms.map((r) => r.id).sort()).toEqual([ids.a, ids.b].sort());
  });

  it("nothing for nonsense", async () => {
    expect(await findEntities(t.db, "zzzzqqq")).toEqual([]);
  });
});
