import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activity,
  careRule,
  journalEntry,
  lightBeside,
  maintenance,
  photo,
  placement,
  plant,
  plantStage,
  task,
  wish,
} from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { packetFor } from "./packetHelpers.js";

// Undo graduation: a plant made from a batch too early goes back into it as a seedling (counts, photos, notes),
// and the plant record is removed rather than ended as lost.
let t: TestApp;
let token: string;
const { api, ok, room } = careApi(() => t);
const opened: Client[] = [];
const asked: string[] = [];

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  token = (await makeKey(t, "Claude Code")).token;
});
afterAll(async () => {
  for (const x of opened) await x.close().catch(() => {});
  await t?.close();
});

/** A batch of 10 with 5 up, and `n` of them graduated into a pot. */
async function graduated(n = 1) {
  const loc = await room();
  const tray = await ok(
    "POST",
    "/api/vessels",
    { location_id: loc, name: "Seed tray", kind: "cube_tray", medium: "rockwool" },
    201,
  );
  const pot = await ok("POST", "/api/vessels", { location_id: loc, name: "Pot", kind: "pot", medium: "soil" }, 201);
  const b = await ok(
    "POST",
    "/api/seed-batches",
    { vessel_id: tray.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_at: "2026-11-01", sown_count: 10 },
    201,
  );
  await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 5, alive: 5 });
  const g = await ok("POST", `/api/seed-batches/${b.id}/graduate`, {
    plants: Array.from({ length: n }, (_, i) => ({ name: `Pepper ${i + 1}`, target: { type: "vessel", id: pot.id } })),
  });
  return {
    batch: b.id as string,
    plants: g.plants.map((p: { id: string }) => p.id) as string[],
    pot: pot.id as string,
  };
}

const addPhoto = async (ownerType: string, ownerId: string, caption: string | null = null) => {
  const [row] = await t.db
    .insert(photo)
    .values({ ownerType, ownerId, takenAt: new Date(), file: "x.jpg", thumb: "x.thumb.jpg", caption })
    .returning();
  return row!.id;
};
const photoOf = async (id: string) => (await t.db.select().from(photo).where(eq(photo.id, id)))[0];

describe("undo graduation (app)", () => {
  it("puts the plant back: graduated − 1, one more left, photos and notes to the batch, plant removed, logged", async () => {
    const { batch, plants } = await graduated(2);
    const [id, other] = plants as [string, string];
    expect(await ok("GET", `/api/seed-batches/${batch}`)).toMatchObject({ graduated: 2, remaining: 3 });
    const own = await addPhoto("plant", id);
    const already = await addPhoto("batch", batch);
    const note = await ok("POST", `/api/plants/${id}/journal`, { text: "First true leaves" }, 201);
    const notePhoto = await addPhoto("journal", note.id);
    const captioned = await addPhoto("journal", note.id, "Kept caption");
    const gone = await ok("POST", `/api/plants/${id}/journal`, { text: "Oops" }, 201);
    const gonePhoto = await addPhoto("journal", gone.id);
    await ok("DELETE", `/api/plants/${id}/journal/${gone.id}`, undefined, 204);

    const res = await ok("POST", `/api/plants/${id}/ungraduate`);
    expect(res.plant_id).toBe(id);
    expect(res.batch).toMatchObject({ id: batch, graduated: 1, remaining: 4, status: "active" });
    // Counts are untouched: the seedling is alive in the batch again because it's no longer graduated.
    expect(res.batch.counts).toHaveLength(1);

    expect(await t.db.select().from(plant).where(eq(plant.id, id))).toEqual([]);
    expect(await t.db.select().from(plantStage).where(eq(plantStage.plantId, id))).toEqual([]);
    expect(await t.db.select().from(placement).where(eq(placement.plantId, id))).toEqual([]);
    expect(await t.db.select().from(journalEntry).where(eq(journalEntry.plantId, id))).toEqual([]);
    expect(await photoOf(own)).toMatchObject({
      ownerType: "batch",
      ownerId: batch,
      caption: null,
      movedFrom: "Pepper 1",
    });
    expect(await photoOf(notePhoto)).toMatchObject({
      ownerType: "batch",
      ownerId: batch,
      caption: "First true leaves",
      movedFrom: "Pepper 1",
    });
    expect(await photoOf(captioned)).toMatchObject({
      ownerType: "batch",
      caption: "Kept caption",
      movedFrom: "Pepper 1",
    });
    // A photo that was already the batch's keeps no origin.
    expect(await photoOf(already)).toMatchObject({ ownerType: "batch", movedFrom: null });
    expect(await photoOf(gonePhoto)).toBeUndefined();
    // The other graduate is untouched.
    expect(await t.db.select().from(plant).where(eq(plant.id, other))).toHaveLength(1);

    const [e] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "batch.ungraduate"), eq(activity.targetId, batch)));
    expect(e).toMatchObject({ targetType: "batch", actorType: "user" });
    expect(e!.data).toMatchObject({
      plant: { id, name: "Pepper 1" },
      photos: 3,
      notes_moved: 1,
    });
    // The live note is the batch's now, with its own id; the deleted one is gone.
    const [kept] = await t.db.select().from(journalEntry).where(eq(journalEntry.id, note.id));
    expect(kept).toMatchObject({ plantId: null, batchId: batch, text: "First true leaves", deletedAt: null });
    expect(await t.db.select().from(journalEntry).where(eq(journalEntry.id, gone.id))).toEqual([]);
    expect(await ok("GET", `/api/seed-batches/${batch}/journal`)).toMatchObject([
      { id: `journal:${note.id}`, data: { text: "First true leaves" } },
    ]);
    expect(await api("GET", `/api/plants/${id}`).then((r) => r.statusCode)).toBe(404);
  });

  it("drops a light's beside tag on it (a tag is no history)", async () => {
    const { plants, pot } = await graduated();
    const id = plants[0]!;
    const { location_id } = await ok("GET", `/api/vessels/${pot}`);
    const lamp = await ok(
      "POST",
      "/api/equipment",
      { location_id, kind: "light", name: "Room lamp", whole_room: true, beside: [{ type: "plant", id }] },
      201,
    );
    expect(lamp.beside).toEqual([{ type: "plant", id }]);
    await ok("POST", `/api/plants/${id}/ungraduate`);
    expect(await t.db.select().from(lightBeside).where(eq(lightBeside.equipmentId, lamp.id))).toEqual([]);
  });

  it("unplaces a device's reading on it and removes its device values (MQ)", async () => {
    const { plants } = await graduated();
    const id = plants[0]!;
    const device = await ok(
      "POST",
      "/api/external/devices",
      {
        name: "Leaf sensor",
        topic: `undo/${id}`,
        readings: [{ path: "lux", metric: "lux", target_type: "plant", target_id: id }],
      },
      201,
    );
    const mapping = device.readings[0].id as string;
    await t.db.execute(sql`INSERT INTO ext_sample (time, mapping_id, target_type, target_id, metric, value)
      VALUES (now() - interval '5 minutes', ${mapping}::uuid, 'plant', ${id}::uuid, 'lux', 800)`);
    await t.db.execute(sql`INSERT INTO ext_sample_1h (bucket, mapping_id, target_type, target_id, metric, avg, min, max, n)
      VALUES ('2026-11-20T10:00:00Z', ${mapping}::uuid, 'plant', ${id}::uuid, 'lux', 800, 800, 800, 1)`);
    await ok("POST", `/api/plants/${id}/ungraduate`);
    const after = await ok("GET", `/api/external/devices/${device.id}`);
    expect(after.readings).toMatchObject([{ id: mapping, metric: "lux", target_type: null, target_id: null }]);
    const left = (await t.db.execute(sql`
      SELECT (SELECT count(*) FROM ext_sample WHERE target_id = ${id}::uuid)::int
        + (SELECT count(*) FROM ext_sample_1h WHERE target_id = ${id}::uuid)::int AS n`)) as unknown as { n: number }[];
    expect(left[0]!.n).toBe(0);
  });

  it("removes its care rules and tasks, and a wish it was got from keeps its got state without the link", async () => {
    const { batch, plants } = await graduated();
    const id = plants[0]!;
    await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "plant", scope_id: id, kind: "custom", every_days: 7, text: "Mist" },
      201,
    );
    await t.db.insert(task).values({
      scopeType: "plant",
      scopeId: id,
      kind: "custom",
      due: "2026-12-01",
      source: "one_off",
      text: "Pot up",
    });
    const [w] = await t.db
      .insert(wish)
      .values({ speciesId: "capsicum-annuum", form: "seeds", gotAt: new Date(), gotPlantId: id })
      .returning();

    expect((await ok("POST", `/api/plants/${id}/ungraduate`)).batch).toMatchObject({ id: batch, graduated: 0 });
    const mine = (tb: typeof careRule | typeof task) => and(eq(tb.scopeType, "plant"), eq(tb.scopeId, id));
    expect(await t.db.select().from(careRule).where(mine(careRule))).toEqual([]);
    expect(await t.db.select().from(task).where(mine(task))).toEqual([]);
    const [after] = await t.db.select().from(wish).where(eq(wish.id, w!.id));
    expect(after).toMatchObject({ gotPlantId: null });
    expect(after!.gotAt).not.toBeNull();
  });

  it("opens a done batch again", async () => {
    const { batch, plants } = await graduated();
    await ok("PATCH", `/api/seed-batches/${batch}`, { status: "done" });
    const res = await ok("POST", `/api/plants/${plants[0]}/ungraduate`);
    expect(res.batch).toMatchObject({ status: "active", graduated: 0, remaining: 5 });
    const [e] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "batch.ungraduate"), eq(activity.targetId, batch)));
    expect(e!.data).toMatchObject({ changes: { status: ["done", "active"] } });
  });

  it("refuses a plant not from a batch, an ended one, one with history, and an unknown one", async () => {
    const bought = await ok(
      "POST",
      "/api/plants",
      { name: "Bought", species_id: "capsicum-annuum", origin: "bought" },
      201,
    );
    const notFrom = await api("POST", `/api/plants/${bought.id}/ungraduate`);
    expect(notFrom.statusCode).toBe(400);
    expect(notFrom.json().error.message).toBe("Bought didn't come from a seed batch");

    const ended = await graduated();
    await ok("POST", `/api/plants/${ended.plants[0]}/end`, { status: "lost" });
    const endedRes = await api("POST", `/api/plants/${ended.plants[0]}/ungraduate`);
    expect(endedRes.statusCode).toBe(409);
    expect(endedRes.json().error.message).toBe("Pepper 1 has ended; only a living plant can go back to its batch");

    const busy = await graduated();
    const p = busy.plants[0]!;
    await ok("POST", `/api/plants/${p}/harvests`, { count: 2 }, 201);
    await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: p, kind: "water" }, 201);
    const busyRes = await api("POST", `/api/plants/${p}/ungraduate`);
    expect(busyRes.statusCode).toBe(409);
    expect(busyRes.json().error.message).toBe(
      "Pepper 1 has harvests, care logs. Only a plant with nothing but photos and notes can go back to its batch.",
    );
    expect(await t.db.select().from(plant).where(eq(plant.id, p))).toHaveLength(1);
    expect(await ok("GET", `/api/seed-batches/${busy.batch}`)).toMatchObject({ graduated: 1 });

    const unknown = await api("POST", "/api/plants/00000000-0000-4000-8000-000000000000/ungraduate");
    expect(unknown.statusCode).toBe(404);
  });
});

async function client(answer?: ElicitResult) {
  const c = await mcpClient(t, token, answer ? { capabilities: { capabilities: { elicitation: {} } } } : {});
  if (answer)
    c.setRequestHandler(ElicitRequestSchema, async (req) => {
      asked.push(req.params.message);
      return answer;
    });
  opened.push(c);
  return c;
}
const callOn = async (c: Client, args: Record<string, unknown>) => {
  const res = await c.callTool({ name: "undo_graduation", arguments: args });
  return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
};

describe("undo_graduation (MCP)", () => {
  it("asks the grower, and a yes puts the plant back", async () => {
    const { batch, plants } = await graduated();
    const r = await callOn(await client({ action: "accept", content: { confirm: true } }), { plant_id: plants[0] });
    expect(r.isError, r.text).toBe(false);
    expect(asked.at(-1)).toBe(
      "Put Pepper 1 back into its Pepper batch sown 1 Nov? The plant is removed; its photos and notes move to the batch; its own reminders stay in Activity.",
    );
    expect(JSON.parse(r.text).batch).toMatchObject({ id: batch, graduated: 0, remaining: 5 });
    expect(await t.db.select().from(plant).where(eq(plant.id, plants[0]!))).toEqual([]);
    const [e] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "batch.ungraduate"), eq(activity.targetId, batch)));
    expect(e).toMatchObject({ actorType: "assistant" });
  });

  it("decline, cancel, a no, or a client without forms changes nothing", async () => {
    const { batch, plants } = await graduated();
    for (const c of [
      await client({ action: "decline" }),
      await client({ action: "cancel" }),
      await client({ action: "accept", content: { confirm: false } }),
      await client(),
    ]) {
      const r = await callOn(c, { plant_id: plants[0] });
      expect(r.isError).toBe(true);
    }
    expect(await t.db.select().from(plant).where(eq(plant.id, plants[0]!))).toHaveLength(1);
    expect(await ok("GET", `/api/seed-batches/${batch}`)).toMatchObject({ graduated: 1 });
  });

  it("refuses before asking when the plant can't go back", async () => {
    const { plants } = await graduated();
    await ok("POST", `/api/plants/${plants[0]}/harvests`, { count: 1 }, 201);
    const before = asked.length;
    const r = await callOn(await client({ action: "accept", content: { confirm: true } }), { plant_id: plants[0] });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/has harvests/);
    expect(asked.length).toBe(before);
  });

  it("graduate_seedlings refuses a seedling left in the batch's tray", async () => {
    const loc = await room();
    const tray = await ok(
      "POST",
      "/api/vessels",
      { location_id: loc, name: "Tray", kind: "cube_tray", medium: "rockwool" },
      201,
    );
    const b = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: tray.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_count: 3 },
      201,
    );
    await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 2, alive: 2 });
    const c = await client();
    const res = await c.callTool({
      name: "graduate_seedlings",
      arguments: { batch_id: b.id, plants: [{ name: "Tiny" }] },
    });
    expect(res.isError).toBe(true);
    expect((res.content as { text: string }[])[0]!.text).toMatch(/^Tiny would stay in Tray, the batch's own vessel/);
  });
});

describe("undo graduation: what it leaves behind", () => {
  it("keeps the grower's own reminders and the finished tasks in the activity entry", async () => {
    const { batch, plants } = await graduated();
    const id = plants[0]!;
    await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "plant", scope_id: id, kind: "custom", every_days: 7, text: "Mist" },
      201,
    );
    const one = { scopeType: "plant", scopeId: id, kind: "custom", source: "one_off" } as const;
    await t.db.insert(task).values([
      { ...one, due: "2026-11-20", text: "Label it", state: "skipped" },
      { ...one, due: "2026-12-01", text: "Pot up" },
    ]);

    await ok("POST", `/api/plants/${id}/ungraduate`);
    const [entry] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "batch.ungraduate"), eq(activity.targetId, batch)));
    expect(entry!.data).toMatchObject({
      care_rules: [{ kind: "custom", every_days: 7, text: "Mist", enabled: true }],
      tasks: [{ kind: "custom", due: "2026-11-20", state: "skipped", text: "Label it", done_at: null }],
    });
  });

  it("old activity about the plant opens its batch instead; about something else removed, nothing", async () => {
    const { batch, plants } = await graduated();
    const id = plants[0]!;
    await ok("POST", `/api/plants/${id}/journal`, { text: "Leaves" }, 201);
    await ok("POST", `/api/plants/${id}/ungraduate`);
    const about = await ok("GET", `/api/activity?target_type=plant&target_id=${id}`);
    expect(about.entries.length).toBeGreaterThan(0);
    for (const e of about.entries) {
      expect(e.target).toMatchObject({ id, gone: true, moved_to: { type: "batch", id: batch } });
      expect(e.target.label).toMatch(/^Pepper/);
    }

    const loc = await ok("POST", "/api/locations", { name: "Shed" }, 201);
    await ok("DELETE", `/api/locations/${loc.id}`, undefined, 204);
    const shed = await ok("GET", `/api/activity?target_type=location&target_id=${loc.id}`);
    expect(shed.entries.length).toBeGreaterThan(0);
    for (const e of shed.entries) expect(e.target).toEqual({ type: "location", id: loc.id, label: "Shed", gone: true });

    const live = await ok("GET", `/api/activity?target_type=batch&target_id=${batch}`);
    for (const e of live.entries) expect(e.target.gone).toBeUndefined();
  });

  it("a care log saved for the plant while it's being put back is seen, so the undo is refused", async () => {
    const { plants } = await graduated();
    const id = plants[0]!;
    let undo: Promise<{ statusCode: number }> | undefined;
    await t.db.transaction(async (tx) => {
      await tx.insert(maintenance).values({ scopeType: "plant", scopeId: id, kind: "water", time: new Date() });
      undo = api("POST", `/api/plants/${id}/ungraduate`);
      await new Promise((r) => setTimeout(r, 300)); // the undo waits on this write's lock
    });
    expect((await undo!).statusCode).toBe(409);
    expect((await t.db.select().from(plant).where(eq(plant.id, id))).length).toBe(1);
  });

  it("a write for a plant or note that's gone fails as a foreign key violation, and the API says reload", async () => {
    const { plants } = await graduated();
    const id = plants[0]!;
    const note = await ok("POST", `/api/plants/${id}/journal`, { text: "Leaves" }, 201);
    await ok("POST", `/api/plants/${id}/ungraduate`);
    const fk = { cause: { code: "23503" } };
    await expect(
      t.db.insert(maintenance).values({ scopeType: "plant", scopeId: id, kind: "water", time: new Date() }),
    ).rejects.toMatchObject(fk);
    await expect(addPhoto("journal", crypto.randomUUID())).rejects.toMatchObject(fk);
    expect(await addPhoto("journal", note.id)).toBeTruthy(); // it moved to the batch
    await expect(
      t.db
        .insert(task)
        .values({ scopeType: "plant", scopeId: id, kind: "water", due: "2026-12-01", source: "one_off" }),
    ).rejects.toMatchObject(fk);
    // Rows for things that exist, and for other kinds of owner, are untouched by the guard.
    const { batch } = await graduated();
    expect(await addPhoto("batch", batch)).toBeTruthy();
  });
});
