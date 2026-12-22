import { randomUUID } from "node:crypto";
import type { ActivityEntry, UndoPreview, UndoResult } from "@rhizel/shared";
import { UNDO_MESSAGES as M } from "@rhizel/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inGroup, USER, withActor } from "../src/activity/context.js";
import { PLANT_REFS, SYSTEM_REFS } from "../src/activity/undoParts.js";
import { clockMs, useClock } from "../src/clock.js";
import {
  activity,
  batchCount,
  careRule,
  equipmentServes,
  journalEntry,
  location,
  photo,
  placement,
  plantRecovery,
  plantStage,
  plant as plantTable,
  seedBatch,
  site,
  system,
  task,
  wish,
} from "../src/db/schema.js";
import { endPlant, movePlant, setStage } from "../src/plants/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { packetFor } from "./packetHelpers.js";

// Undo a change from Activity: the check, the undo, and every reason it says no.
let t: TestApp;
const { api, ok, room, tote, pot, plant, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
});
afterAll(() => t?.close());

const DAY = 86_400_000;
const list = async (qs = "limit=100") => (await ok("GET", `/api/activity?${qs}`)).entries as ActivityEntry[];
const get = (id: string) => ok("GET", `/api/activity/${id}`) as Promise<ActivityEntry>;
/** The newest entry of this kind about it. */
const entryOf = async (action: string, targetId: string) => {
  const [row] = await t.db
    .select()
    .from(activity)
    .where(and(eq(activity.action, action), eq(activity.targetId, targetId)))
    .orderBy(desc(activity.time), desc(activity.id))
    .limit(1);
  return row!;
};
const check = (id: string, all = false) =>
  ok("GET", `/api/activity/${id}/undo${all ? "?all=true" : ""}`) as Promise<UndoPreview>;
const undo = (id: string, body: object = {}) => ok("POST", `/api/activity/${id}/undo`, body) as Promise<UndoResult>;
/** The undo is refused in the words of the check, and nothing is logged. */
const refused = async (id: string, why: string, all = false) => {
  const seen = await check(id, all);
  expect(seen).toMatchObject({ can: 0, changes: [], refusal: { why } });
  const n = await t.db.$count(activity);
  const res = await api("POST", `/api/activity/${id}/undo`, { all });
  expect(res.statusCode, res.body).toBe(409);
  expect(res.json().error.message).toBe([why, seen.refusal!.next].filter(Boolean).join(" "));
  expect(await t.db.$count(activity)).toBe(n);
  return seen;
};
const row = async (id: string) => (await t.db.select().from(plantTable).where(eq(plantTable.id, id)))[0];
const placeOf = async (id: string) => (await ok("GET", `/api/plants/${id}`)).placement;
const texts = (lines: { text: string }[]) => lines.map((l) => l.text);
/** As if logged that long ago. The trigger keeps the log as it is, so the clock moves instead. */
const later = async <T>(ms: number, fn: () => Promise<T>): Promise<T> => {
  const back = useClock({ now: () => new Date(Date.now() + ms) });
  try {
    return await fn();
  } finally {
    back();
  }
};
/** An entry as an older version logged it: the same, without what undo needs. */
const oldEntry = async (id: string) => {
  const [e] = await t.db.select().from(activity).where(eq(activity.id, id));
  const { undo: _, resolved_issues: __, ...data } = e!.data as Record<string, unknown>;
  const [copy] = await t.db
    .insert(activity)
    .values({ ...e!, id: randomUUID(), data, time: new Date(e!.time.getTime() + 1), groupId: null })
    .returning();
  return copy!.id;
};

/** A plant in one pot, moved to another. */
async function moved(over: { from?: string | null } = {}) {
  const r = await room();
  const a = await vessel(r, { name: "Window pot 2", kind: "pot", medium: "soil" });
  const b = await vessel(r, { name: "Kitchen pot", kind: "pot", medium: "soil" });
  const p = await plant(over.from === null ? null : { type: "vessel", id: a.id }, { name: "Mint 1" });
  await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "vessel", id: b.id } });
  return { room: r, a: a.id, b: b.id, id: p.id, entry: (await entryOf("plant.move", p.id)).id };
}

describe("undo a move", () => {
  it("puts the plant back as if it never left, and links the two entries", async () => {
    const m = await moved();
    await ok("POST", `/api/plants/${m.id}/journal`, { text: "Looks happy" }, 201);
    expect((await get(m.entry)).undo).toEqual({ can: true, together: 1 });

    const seen = await check(m.entry);
    expect(seen).toMatchObject({ entry_id: m.entry, all: false, can: 1, refusal: null });
    expect(seen.changes[0]).toEqual({
      text: "Mint 1 goes back to Window pot 2",
      detail: "As if it never left: its days there keep counting.",
    });
    expect(seen.stays).toEqual([{ text: "1 note written since", detail: "It stays on Mint 1." }]);
    // The check changed nothing.
    expect((await placeOf(m.id)).vessel_id).toBe(m.b);
    expect((await get(m.entry)).undone).toBeNull();

    const done = await undo(m.entry, { check: seen.check });
    expect(done).toMatchObject({ can: 1, changes: seen.changes, stays: seen.stays });
    const placements = await t.db.select().from(placement).where(eq(placement.plantId, m.id));
    expect(placements).toHaveLength(1);
    expect(placements[0]).toMatchObject({ vesselId: m.a, validTo: null });

    const by = done.entries[0]!;
    expect(by.undoes).toBe(m.entry);
    expect(await get(m.entry)).toMatchObject({
      undo: { can: false, why: M.already },
      undone: { entry_id: by.id, actor: { type: "user", label: "You" } },
    });
    expect(await get(by.id)).toMatchObject({
      action: "change.undo",
      target: { type: "plant", id: m.id, label: "Mint 1" },
      data: { to: { label: "Window pot 2" }, from: { label: "Kitchen pot" } },
      undo: { can: false, why: M.isUndo },
      undoes: { id: m.entry, action: "plant.move" },
    });
    await refused(m.entry, M.already);
    await refused(by.id, M.isUndo);
  });

  it("names care logged on the place it leaves, which stays there", async () => {
    const m = await moved();
    await ok("POST", "/api/maintenance", { scope_type: "vessel", scope_id: m.b, kind: "water" }, 201);
    await ok("POST", "/api/maintenance", { scope_type: "vessel", scope_id: m.a, kind: "water" }, 201);
    expect((await undo(m.entry)).stays).toEqual([
      { text: "1 care log on Kitchen pot since", detail: "It stays there, not with Mint 1." },
    ]);
  });

  it("names a plant that stood in its spot in between, after a move and after an ending", async () => {
    const s = await tote(await room());
    const spot = { type: "site", id: s.sites[0]!.id };
    const p = await plant({ type: "site", id: spot.id });
    const guest = async (name: string) => {
      const g = await plant(null, { name });
      await ok("POST", `/api/plants/${g.id}/move`, { target: spot });
      await ok("POST", `/api/plants/${g.id}/move`, { target: null });
    };
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "site", id: s.sites[1]!.id } });
    await guest("Guest");
    expect(texts((await undo((await entryOf("plant.move", p.id)).id)).stays)).toEqual([
      expect.stringMatching(/^Guest was in Tote, .* in between$/),
    ]);
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    await guest("Visitor");
    expect(texts((await undo((await entryOf("plant.end", p.id)).id)).stays)).toEqual([
      expect.stringMatching(/^Visitor was in Tote, .* in between$/),
    ]);
  });

  it("serves the equipment it dropped again, and never shows the ids it keeps for that", async () => {
    const [r, other] = [await room(), await room()];
    const from = await vessel(r);
    const to = await vessel(other);
    const p = await plant({ type: "vessel", id: from.id });
    const lamp = await ok(
      "POST",
      "/api/equipment",
      {
        location_id: r,
        kind: "light",
        name: "Lamp",
        watts: 45,
        hours_per_day: 16,
        serves: [{ type: "plant", id: p.id }],
      },
      201,
    );
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "vessel", id: to.id } });
    const serves = () => t.db.select().from(equipmentServes).where(eq(equipmentServes.targetId, p.id));
    expect(await serves()).toHaveLength(0);
    const e = await entryOf("plant.move", p.id);
    expect((e.data as { undo: { dropped: string[] } }).undo.dropped).toEqual([lamp.id]);
    expect((await get(e.id)).data).not.toHaveProperty("undo");

    expect(texts((await undo(e.id)).changes)).toContain("Lamp serves it again");
    expect((await serves()).map((s) => s.equipmentId)).toEqual([lamp.id]);
  });

  it("says so when that equipment was retired since, and still moves back", async () => {
    const [r, other] = [await room(), await room()];
    const from = await vessel(r);
    const to = await vessel(other);
    const p = await plant({ type: "vessel", id: from.id });
    const lamp = await ok(
      "POST",
      "/api/equipment",
      {
        location_id: r,
        kind: "light",
        name: "Lamp",
        watts: 45,
        hours_per_day: 16,
        serves: [{ type: "plant", id: p.id }],
      },
      201,
    );
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "vessel", id: to.id } });
    await ok("POST", `/api/equipment/${lamp.id}/retire`, {});
    const done = await undo((await entryOf("plant.move", p.id)).id);
    expect(texts(done.stays)).toEqual(["Lamp doesn't serve it again"]);
    expect((await placeOf(p.id)).vessel_id).toBe(from.id);
  });

  it("frees the spot it went to, and undoes a move from nowhere", async () => {
    const s = await tote(await room());
    const p = await plant(null, { name: "Basil 1" });
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "site", id: s.sites[0]!.id } });
    const done = await undo((await entryOf("plant.move", p.id)).id);
    expect(done.changes[0]).toEqual({ text: "Basil 1 has no place again", detail: "As before the move." });
    expect(done.changes[1]!.text).toMatch(/ on Tote is free again$/);
    expect(await placeOf(p.id)).toBeNull();
  });

  it("takes back the settling in the move started", async () => {
    const r = await room();
    const v = await vessel(r);
    const s = await tote(r);
    const p = await plant({ type: "vessel", id: v.id });
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "site", id: s.sites[0]!.id } });
    const periods = () => t.db.select().from(plantRecovery).where(eq(plantRecovery.plantId, p.id));
    const started = (await periods()).length;
    const done = await undo((await entryOf("plant.move", p.id)).id);
    expect(await periods()).toHaveLength(0);
    expect(texts(done.changes).includes("Settling in, started by the move, is removed")).toBe(started > 0);
    expect(started).toBe(1);
  });

  it("refuses when it was moved again; undoing newest first works", async () => {
    const m = await moved();
    await ok("POST", `/api/plants/${m.id}/move`, { target: null });
    const second = (await entryOf("plant.move", m.id)).id;
    const seen = await refused(m.entry, M.movedLater("Mint 1"));
    expect(seen.parts[0]!.blocked).toEqual({
      why: "Mint 1 was moved again later.",
      next: M.undoLaterFirst,
      open: { type: "plant", id: m.id, label: "Mint 1" },
    });
    await undo(second);
    await undo(m.entry);
    expect((await placeOf(m.id)).vessel_id).toBe(m.a);
  });

  it("refuses when the old place is taken, retired or the plant has ended", async () => {
    const r = await room();
    const s = await tote(r);
    const p = await plant({ type: "site", id: s.sites[0]!.id }, { name: "Basil 2" });
    await ok("POST", `/api/plants/${p.id}/move`, { target: null });
    const e = (await entryOf("plant.move", p.id)).id;
    const guest = await plant({ type: "site", id: s.sites[0]!.id }, { name: "Basil 3" });
    const seen = await check(e);
    expect(seen.refusal!.why).toMatch(/^Tote, .* has Basil 3 now\.$/);
    expect(seen.refusal!.next).toBe(M.placeTakenNext("Basil 3"));
    expect((await api("POST", `/api/activity/${e}/undo`, {})).statusCode).toBe(409);
    await ok("POST", `/api/plants/${guest.id}/move`, { target: null });

    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    await refused(e, M.ended("Basil 2"));
  });

  it("refuses an entry from before undo was added", async () => {
    const m = await moved();
    const old = await oldEntry(m.entry);
    expect((await get(old)).undo).toEqual({ can: false, why: M.before });
    const seen = await refused(old, M.before);
    expect(seen.refusal!.next).toBe(M.instead("plant.move"));
  });
});

describe("undo a stage", () => {
  const staged = async () => {
    const p = await plant(null, { name: "Chili", stage: "vegetative" });
    await ok("POST", `/api/plants/${p.id}/stage`, { stage: "flowering" });
    return { id: p.id, entry: (await entryOf("plant.stage", p.id)).id };
  };

  it("goes back to the stage before", async () => {
    const s = await staged();
    expect((await check(s.entry)).changes).toEqual([{ text: "Chili is vegetative again, not flowering" }]);
    const done = await undo(s.entry);
    expect((await ok("GET", `/api/plants/${s.id}`)).stage.stage).toBe("vegetative");
    expect(await t.db.$count(plantStage, eq(plantStage.plantId, s.id))).toBe(1);
    expect((await get(done.entries[0]!.id)).data).toMatchObject({ stage: "vegetative" });
  });

  it("refuses when a later stage was set", async () => {
    const s = await staged();
    await ok("POST", `/api/plants/${s.id}/stage`, { stage: "fruiting" });
    const seen = await refused(s.entry, M.stageLater("Chili"));
    expect(seen.refusal!.next).toBe(M.undoLaterFirst);
  });
});

describe("undo an ending", () => {
  it("brings the plant back where it was, with the issues the ending closed", async () => {
    const v = await vessel(await room(), { name: "Shelf pot" });
    const p = await plant({ type: "vessel", id: v.id }, { name: "Sage" });
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low" },
      201,
    );
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    const e = (await entryOf("plant.end", p.id)).id;
    const seen = await check(e);
    expect(texts(seen.changes)).toEqual(["Sage is back in Shelf pot", "Its health issue is open again"]);
    expect((await row(p.id))!.status).toBe("composted");

    const done = await undo(e, { check: seen.check });
    expect((await row(p.id))!.status).toBe("alive");
    const issues = await ok("GET", `/api/plants/${p.id}/health-issues`);
    expect(issues.find((i: { id: string }) => i.id === issue.id).resolved_at).toBeNull();
    const entry = await get(done.entries[0]!.id);
    expect(entry).toMatchObject({ action: "plant.bring_back", undoes: { id: e }, undo: { can: false, why: M.isUndo } });
    expect((await get(e)).undone!.entry_id).toBe(entry.id);
  });

  it("the toast's own Undo marks the ending undone too", async () => {
    const p = await plant(null);
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    await ok("POST", `/api/plants/${p.id}/bring-back`, { undo: true });
    await refused((await entryOf("plant.end", p.id)).id, M.already);
  });

  it("refuses when it is back already, or its place is taken", async () => {
    const p = await plant(null, { name: "Sage" });
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    await ok("POST", `/api/plants/${p.id}/bring-back`, {});
    await refused((await entryOf("plant.end", p.id)).id, M.backAlready("Sage"));

    const s = await tote(await room());
    const q = await plant({ type: "site", id: s.sites[0]!.id });
    await ok("POST", `/api/plants/${q.id}/end`, { status: "composted" });
    await plant({ type: "site", id: s.sites[0]!.id }, { name: "Guest" });
    const seen = await check((await entryOf("plant.end", q.id)).id);
    expect(seen.refusal).toMatchObject({ next: M.bringBackNext });
    expect(seen.refusal!.why).toMatch(/has Guest now\.$/);
  });
});

/** A batch of 10 in a tray, with a pot in the same room. */
async function batch() {
  const r = await room();
  const tray = await vessel(r, { name: "Seed tray", kind: "cube_tray" });
  const home = await vessel(r, { name: "Pot", kind: "pot", medium: "soil" });
  const b = await ok(
    "POST",
    "/api/seed-batches",
    { vessel_id: tray.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_at: "2026-11-01", sown_count: 10 },
    201,
  );
  const count = async (sprouted: number, alive: number) => {
    await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted, alive });
    return (await entryOf("batch.count", b.id)).id;
  };
  const dbRow = async () => ({
    ...(await t.db.select().from(seedBatch).where(eq(seedBatch.id, b.id)))[0]!,
    graduated: await t.db.$count(plantTable, eq(plantTable.originBatchId, b.id)),
  });
  const graduate = async (names: string[], extra: object = {}) => {
    const g = await ok("POST", `/api/seed-batches/${b.id}/graduate`, {
      plants: names.map((name) => ({ name, target: { type: "vessel", id: home.id } })),
      ...extra,
    });
    return {
      plants: g.plants.map((p: { id: string }) => p.id) as string[],
      entry: (await entryOf("batch.graduate", b.id)).id,
    };
  };
  return { id: b.id as string, count, dbRow, graduate };
}

describe("undo a batch count", () => {
  it("goes back to the count before, and to none", async () => {
    const b = await batch();
    const first = await b.count(4, 4);
    const second = await b.count(7, 6);
    expect((await undo(second)).changes[0]).toMatchObject({
      detail: "The batch goes back to the count before: 4 sprouted, 4 alive.",
    });
    expect((await undo(first)).changes[0]!.detail).toBe("The batch has no count again.");
    expect(await t.db.$count(batchCount, eq(batchCount.batchId, b.id))).toBe(0);
  });

  it("an older count can go while the later one holds", async () => {
    const b = await batch();
    const first = await b.count(4, 4);
    await b.count(7, 6);
    expect((await undo(first)).changes[0]!.detail).toBe("The later count still holds: 7 sprouted, 6 alive.");
  });

  it("refuses when seedlings left since and the count before has too few", async () => {
    const b = await batch();
    await b.count(1, 1);
    const second = await b.count(5, 5);
    await b.graduate(["A", "B", "C"]);
    const seen = await refused(second, M.countTooFew);
    expect(seen.refusal!.next).toBe(M.countTooFewNext);
    await refused(await oldEntry(second), M.before);
  });
});

describe("undo a graduation", () => {
  it("puts every seedling back, with given away ones, and opens the batch", async () => {
    const b = await batch();
    await b.count(5, 5);
    const g = await b.graduate(["Pepper 1", "Pepper 2"], { given_away: 2, composted: 1, done: true });
    expect((await get(g.entry)).undo).toEqual({ can: true, together: 3 });
    const label = (await entryOf("batch.graduate", b.id)).targetLabel;
    const seen = await check(g.entry);
    expect(texts(seen.changes)).toEqual([
      `2 given away and 1 composted: those seedlings count in ${label} again`,
      `Pepper 1 and Pepper 2 go back into ${label}`,
      "The batch opens again.",
    ]);
    const done = await undo(g.entry, { check: seen.check });
    expect(done.entries).toHaveLength(3);
    expect(await b.dbRow()).toMatchObject({ status: "active", graduated: 0, givenAway: 0, composted: 0 });
    for (const id of g.plants) expect(await row(id)).toBeUndefined();
    expect((await get(g.entry)).undone).toBeTruthy();
    expect((await get(g.entry)).undone!.partly).toBeUndefined();
    await refused(g.entry, M.already);
  });

  it("puts back the parts that can go and names the one that can't", async () => {
    const b = await batch();
    await b.count(5, 5);
    const g = await b.graduate(["Basil 1", "Basil 2", "Basil 3"], { done: true });
    const picked = await ok("POST", `/api/plants/${g.plants[2]}/harvests`, { weight_g: 5 }, 201);
    const seen = await check(g.entry);
    expect(seen).toMatchObject({ can: 2, refusal: null });
    const blocked = seen.parts.filter((p) => !p.can);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({
      action: "plant.create",
      target: { label: "Basil 3" },
      blocked: {
        why: "Basil 3 has harvests. A seed batch can't hold that.",
        next: "Delete the harvests on Basil 3 first, or leave it a plant.",
        open: { type: "plant", id: g.plants[2], label: "Basil 3" },
      },
    });
    await undo(g.entry, { check: seen.check });
    expect(await b.dbRow()).toMatchObject({ graduated: 1, status: "active" });
    expect(await row(g.plants[2]!)).toBeTruthy();
    // The rest can still go back later, from the same entry.
    await ok("DELETE", `/api/plants/${g.plants[2]}/harvests/${picked.id}`, undefined, 204);
    expect((await undo(g.entry)).can).toBe(1);
    expect(await b.dbRow()).toMatchObject({ graduated: 0 });
    await refused(g.entry, M.already);
  });

  it("one seedling alone, from its own entry; the others stay", async () => {
    const b = await batch();
    await b.count(5, 5);
    const g = await b.graduate(["A", "B"]);
    const e = await entryOf("plant.create", g.plants[0]!);
    expect((await undo(e.id)).can).toBe(1);
    expect(await b.dbRow()).toMatchObject({ graduated: 1 });
    // Put back on the plant's page instead: marked the same.
    await ok("POST", `/api/plants/${g.plants[1]}/ungraduate`);
    await refused((await entryOf("plant.create", g.plants[1]!)).id, M.already);
    await refused(g.entry, M.already);
  });

  it("refuses given away numbers that were changed since", async () => {
    const b = await batch();
    await b.count(5, 5);
    const g = await b.graduate([], { given_away: 2 });
    await t.db.update(seedBatch).set({ givenAway: 1 }).where(eq(seedBatch.id, b.id));
    await refused(g.entry, M.totalsChanged);
  });
});

describe("undo adding a plant", () => {
  const added = async (extra: object = {}) => {
    const p = await plant(null, { name: "Rosemary", ...extra });
    return { id: p.id, entry: (await entryOf("plant.create", p.id)).id };
  };

  it("removes the plant with what the add made: pot, room, note; the wish is back", async () => {
    const w = await ok("POST", "/api/wishes", { species_id: "capsicum-annuum", form: "plant" }, 201);
    const roomName = `New room ${randomUUID().slice(0, 4)}`;
    const p = await added({
      target: undefined,
      new_home: { kind: "soil_pot", room_name: roomName },
      notes: "From the market",
      wish_id: w.id,
    });
    const home = (await placeOf(p.id)).system_id as string;
    const seen = await check(p.entry);
    expect(texts(seen.changes)).toEqual([
      "Rosemary is removed from your plants",
      "Its wish is back on the wishlist",
      "Rosemary pot, made for it, is removed",
      `${roomName}, the room made for it, is removed`,
    ]);
    const done = await undo(p.entry, { check: seen.check });
    expect(await row(p.id)).toBeUndefined();
    expect(await t.db.$count(system, eq(system.id, home))).toBe(0);
    expect(await t.db.$count(site, eq(site.systemId, home))).toBe(0);
    expect(await t.db.$count(location, eq(location.name, roomName))).toBe(0);
    expect((await t.db.select().from(wish).where(eq(wish.id, w.id)))[0]).toMatchObject({
      gotAt: null,
      gotPlantId: null,
    });
    for (const [table, where] of [
      [placement, eq(placement.plantId, p.id)],
      [plantStage, eq(plantStage.plantId, p.id)],
      [journalEntry, eq(journalEntry.plantId, p.id)],
      [careRule, eq(careRule.scopeId, p.id)],
      [task, eq(task.scopeId, p.id)],
      [careRule, eq(careRule.scopeId, home)],
      [task, eq(task.scopeId, home)],
    ] as const)
      expect(await t.db.$count(table, where)).toBe(0);
    // Its history is still told, and the note is kept there.
    expect((await get(done.entries[0]!.id)).data).toMatchObject({ notes: [{ text: "From the market" }] });
    expect((await get(p.entry)).undone).toBeTruthy();
  });

  it("says that edits made since go with it", async () => {
    const p = await added();
    const edits = "Edits made since go with it";
    expect(texts((await check(p.entry)).changes)).not.toContain(edits);
    await ok("PATCH", `/api/plants/${p.id}`, { cultivar: "Blue Lagoon" });
    expect(texts((await check(p.entry)).changes)).toContain(edits);
  });

  it("never removes a pot, room or photo the grower had before", async () => {
    const r = await room();
    const own = await pot(r, { name: "Old pot" });
    const [shot] = await t.db
      .insert(photo)
      .values({ ownerType: "system", ownerId: own.id, takenAt: new Date(), file: "a.jpg", thumb: "a.thumb.jpg" })
      .returning();
    const p = await added({ target: { type: "site", id: own.sites[0]!.id } });
    await undo(p.entry);
    expect(await t.db.$count(system, eq(system.id, own.id))).toBe(1);
    expect(await t.db.$count(location, eq(location.id, r))).toBe(1);
    expect(await t.db.$count(photo, eq(photo.id, shot!.id))).toBe(1);
  });

  it("keeps the room it made when something else came to it", async () => {
    const p = await added({ target: undefined, new_home: { kind: "soil_pot", room_name: "Balcony" } });
    const loc = (await placeOf(p.id)).location_id as string;
    await vessel(loc);
    const done = await undo(p.entry);
    expect(texts(done.stays)).toEqual(["Balcony"]);
    expect(await t.db.$count(location, eq(location.id, loc))).toBe(1);
  });

  it.each<[string, (id: string) => Promise<unknown>, string]>([
    [
      "care",
      (id) => ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: id, kind: "prune" }, 201),
      "care logs",
    ],
    ["a harvest", (id) => ok("POST", `/api/plants/${id}/harvests`, { weight_g: 5 }, 201), "harvests"],
    ["a note", (id) => ok("POST", `/api/plants/${id}/journal`, { text: "Hi" }, 201), "1 note"],
    ["a stage", (id) => ok("POST", `/api/plants/${id}/stage`, { stage: "flowering" }), "1 stage change"],
    [
      "a move",
      async (id) =>
        ok("POST", `/api/plants/${id}/move`, { target: { type: "vessel", id: (await vessel(await room())).id } }),
      "1 move",
    ],
    [
      "a photo",
      (id) =>
        t.db
          .insert(photo)
          .values({ ownerType: "plant", ownerId: id, takenAt: new Date(), file: "b.jpg", thumb: "b.thumb.jpg" }),
      "1 photo",
    ],
    [
      "a reminder",
      (id) =>
        t.db
          .insert(task)
          .values({ scopeType: "plant", scopeId: id, kind: "custom", due: "2026-12-24", source: "one_off", text: "x" }),
      "1 reminder",
    ],
    [
      "a health issue",
      (id) => ok("POST", `/api/plants/${id}/health-issues`, { kind: "pest", name: "Aphids", severity: "low" }, 201),
      "health issues",
    ],
  ])("refuses when it has %s", async (_, act, what) => {
    const p = await added();
    await act(p.id);
    const seen = await check(p.entry);
    expect(seen.can).toBe(0);
    expect(seen.refusal!.why).toContain(what);
    expect(seen.refusal!.why).toMatch(/^Rosemary has .* since it was added\.$/);
    expect(seen.refusal!.next).toBe(M.endInstead);
    expect((await api("POST", `/api/activity/${p.entry}/undo`, {})).statusCode).toBe(409);
    expect(await row(p.id)).toBeTruthy();
  });

  it("refuses when the pot made for it was used for something else", async () => {
    const p = await added({ target: undefined, new_home: { kind: "soil_pot", location_id: await room() } });
    const home = (await placeOf(p.id)).system_id as string;
    await t.db
      .insert(photo)
      .values({ ownerType: "system", ownerId: home, takenAt: new Date(), file: "c.jpg", thumb: "c.thumb.jpg" });
    await refused(p.entry, M.potUsed("Rosemary pot"));
    await refused(await oldEntry(p.entry), M.before);
  });
});

describe("the rules", () => {
  it("7 days: exactly 7 still can, a moment later can't", async () => {
    const m = await moved();
    const at = (await entryOf("plant.move", m.id)).time.getTime();
    const frozen = async <T>(ms: number, fn: () => Promise<T>) => {
      const back = useClock({ now: () => new Date(ms) });
      try {
        return await fn();
      } finally {
        back();
      }
    };
    expect(await frozen(at + 7 * DAY, async () => (await check(m.entry)).can)).toBe(1);
    await frozen(at + 7 * DAY + 1, async () => {
      expect((await get(m.entry)).undo).toEqual({ can: false, why: M.tooOld });
      const seen = await refused(m.entry, M.tooOld);
      expect(`${seen.refusal!.why} ${seen.refusal!.next}`).toBe(
        "Undo is for the last 7 days. To change this now, use Move on the plant's page.",
      );
    });
  });

  it("bringing back an ended plant has no limit", async () => {
    const p = await plant(null);
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    await later(30 * DAY, async () => {
      expect((await check((await entryOf("plant.end", p.id)).id)).refusal!.why).toBe(M.tooOld);
      await ok("POST", `/api/plants/${p.id}/bring-back`, {});
    });
    expect(clockMs()).toBeLessThan(Date.now() + DAY);
  });

  it("two undos at the same time make one", async () => {
    const m = await moved();
    const results = await Promise.all([1, 2, 3].map(() => api("POST", `/api/activity/${m.entry}/undo`, {})));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
    for (const r of results.filter((x) => x.statusCode === 409)) expect(r.json().error.message).toBe(M.already);
    const undos = (await list()).filter((e) => e.undoes?.id === m.entry);
    expect(undos).toHaveLength(1);

    const b = await batch();
    await b.count(5, 5);
    const g = await b.graduate(["A", "B"], { given_away: 1 });
    const both = await Promise.all([1, 2].map(() => api("POST", `/api/activity/${g.entry}/undo`, {})));
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await b.dbRow()).toMatchObject({ graduated: 0, givenAway: 0 });
  });

  it("undoes nothing when it would come out other than in the check seen", async () => {
    const m = await moved();
    const seen = await check(m.entry);
    await ok("POST", `/api/plants/${m.id}/journal`, { text: "New" }, 201);
    const res = await api("POST", `/api/activity/${m.entry}/undo`, { check: seen.check });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe(M.moved);
    expect((await placeOf(m.id)).vessel_id).toBe(m.b);
    await undo(m.entry, { check: (await check(m.entry)).check });
  });

  it("several changes done together: one alone, or all of them with the blocked one named", async () => {
    const r = await room();
    const [from, to] = [await vessel(r, { name: "From" }), await vessel(r, { name: "To" })];
    const a = await plant({ type: "vessel", id: from.id }, { name: "One", stage: "vegetative" });
    const b = await plant({ type: "vessel", id: from.id }, { name: "Two" });
    const c = await plant({ type: "vessel", id: from.id }, { name: "Three" });
    await withActor({ ...USER, type: "assistant", label: "Helper" }, () =>
      inGroup(randomUUID(), async () => {
        const target = { type: "vessel" as const, id: to.id };
        await movePlant(t.db, a.id, target);
        await setStage(t.db, a.id, "flowering");
        await endPlant(t.db, b.id, { status: "composted" });
        await movePlant(t.db, c.id, target);
      }),
    );
    await ok("POST", `/api/plants/${c.id}/move`, { target: null });
    const e = (await entryOf("plant.move", a.id)).id;
    expect((await get(e)).undo).toEqual({ can: true, together: 4 });
    expect((await check(e)).parts).toHaveLength(1);

    const seen = await check(e, true);
    expect(seen).toMatchObject({ all: true, can: 3 });
    // Newest first.
    expect(seen.parts.map((p) => [p.action, p.target!.label, p.can])).toEqual([
      ["plant.move", "Three", false],
      ["plant.end", "Two", true],
      ["plant.stage", "One", true],
      ["plant.move", "One", true],
    ]);
    const done = await undo(e, { all: true, check: seen.check });
    expect(done.entries.map((x) => x.undoes)).toEqual(seen.parts.filter((p) => p.can).map((p) => p.entry_id));
    // The undo's entries are one group of their own, by the grower.
    const groups = new Set(await Promise.all(done.entries.map(async (x) => (await get(x.id)).group_id)));
    expect(groups.size).toBe(1);
    expect((await get(done.entries[0]!.id)).actor.label).toBe("You");
    expect((await placeOf(a.id)).vessel_id).toBe(from.id);
    await refused(e, M.movedLater("Three"), true);
  });

  it("says no in plain words for everything else, and 404 for no entry", async () => {
    await room();
    const [e] = (await list()).filter((x) => x.action === "location.create");
    expect(e!.undo).toBeNull();
    await refused(e!.id, "This kind of change can't be undone.");
    await ok("POST", `/api/plants/${(await plant(null)).id}/journal`, { text: "x" }, 201);
    const [n] = (await list()).filter((x) => x.action === "journal.add");
    await refused(n!.id, "This can't be undone here. You can delete it where it was logged.");
    for (const url of [`/api/activity/${randomUUID()}`, `/api/activity/${randomUUID()}/undo`])
      expect((await api("GET", url)).statusCode).toBe(404);
    expect((await api("POST", `/api/activity/${randomUUID()}/undo`, {})).statusCode).toBe(404);
  });

  it("the log stays add-only but for the undone mark, set once", async () => {
    const e = (await moved()).entry;
    const addOnly = { cause: { message: expect.stringContaining("add-only") } };
    const set = (values: object) => t.db.update(activity).set(values).where(eq(activity.id, e));
    await expect(set({ actorLabel: "Someone" })).rejects.toMatchObject(addOnly);
    await expect(set({ undoneBy: randomUUID(), actorLabel: "Someone" })).rejects.toMatchObject(addOnly);
    await expect(t.db.delete(activity).where(eq(activity.id, e))).rejects.toMatchObject(addOnly);
    const { entries } = await undo(e);
    await expect(set({ undoneBy: randomUUID() })).rejects.toMatchObject(addOnly);
    await expect(set({ undoneBy: null })).rejects.toMatchObject(addOnly);
    expect((await get(e)).undone!.entry_id).toBe(entries[0]!.id);
  });

  it("knows every table that can point at a plant or a system", async () => {
    const refs = async (table: string) => {
      const rows = (await t.db.execute(sql`
        SELECT DISTINCT c.conrelid::regclass::text AS name FROM pg_constraint c
         WHERE c.contype = 'f' AND c.confrelid = ${table}::regclass
        UNION
        SELECT DISTINCT i.table_name FROM information_schema.columns i
          JOIN information_schema.columns ty ON ty.table_schema = i.table_schema AND ty.table_name = i.table_name
           AND ty.column_name = replace(i.column_name, '_id', '_type')
          JOIN information_schema.tables b ON b.table_schema = i.table_schema AND b.table_name = i.table_name
         WHERE i.table_schema = 'public' AND b.table_type = 'BASE TABLE'
           AND i.column_name IN ('scope_id', 'target_id', 'owner_id', 'entry_id')`)) as unknown as { name: string }[];
      return rows.map((r) => r.name).sort();
    };
    const known = (map: Record<string, string>) => Object.keys(map);
    const missing = async (table: string, map: Record<string, string>) =>
      (await refs(table)).filter((n) => !known(map).includes(n));
    expect(await missing("plant", PLANT_REFS)).toEqual([]);
    expect(await missing("system", SYSTEM_REFS)).toEqual([]);
  });
});
