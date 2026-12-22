import { addDays, type BatchHeatView, HEAT_SINCE_KEY, type HeatComparison } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useClock } from "../src/clock.js";
import { batchCount, equipmentServes, seedBatch, setting } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { heatApi } from "./heatHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { oldBatch } from "./packetHelpers.js";

let t: TestApp;
const c = careApi(() => t);
const { ok, room, vessel } = c;
const { heater, tray, warms, takeOff, putOn } = heatApi(c);

const DAY0 = "2027-03-01";
let back = () => {};
/** Noon UTC on day n after DAY0: the test timezone has the same date then. */
const go = (n: number) => {
  back();
  const at = new Date(`${addDays(DAY0, n)}T12:00:00Z`);
  back = useClock({ now: () => at });
};
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await t.db
    .update(setting)
    .set({ value: `${DAY0}T00:00:00Z` })
    .where(eq(setting.key, HEAT_SINCE_KEY));
});
afterAll(async () => {
  back();
  await t?.close();
});

const sow = (vessel_id: string, day = 0, sown_count = 10, species_id = "solanum-lycopersicum") =>
  oldBatch(t, { vessel_id, species_id, sown_count, sown_at: addDays(DAY0, day) });
const heat = async (id: string) => (await ok("GET", `/api/seed-batches/${id}/heat`)) as BatchHeatView;
const firstSprout = (id: string, day: number) =>
  t.db
    .update(seedBatch)
    .set({ firstSproutOn: addDays(DAY0, day) })
    .where(eq(seedBatch.id, id));

/** A tray on a mat for the first `on` days, seen on day `seen`. */
async function warmed(on: number, seen: number, sprouted?: number) {
  go(0);
  const r = await room();
  const v = await vessel(r);
  const mat = await heater(r, [tray(v.id)], { setpoint_c: 26 });
  const id = await sow(v.id);
  go(on);
  await takeOff(v.id);
  go(seen);
  if (sprouted !== undefined) await firstSprout(id, sprouted);
  return { id, mat, v, r };
}

describe("a batch's heat record", () => {
  it("lists the days on and off heat, newest first, with the set temperature then", async () => {
    const { id, mat } = await warmed(9, 13);
    await ok("PATCH", `/api/equipment/${mat.id}`, { setpoint_c: 30 });
    const { heat: h } = await heat(id);
    expect(h).toMatchObject({ class: "on_heat", recorded_since: DAY0, days_on_heat: 9, days: 14 });
    expect(h.spans).toEqual([
      { equipment_id: null, name: null, from: addDays(DAY0, 9), to: null, days: 5, setpoint_c: null },
      { equipment_id: mat.id, name: mat.name, from: DAY0, to: addDays(DAY0, 8), days: 9, setpoint_c: 26 },
    ]);
  });

  it("is on heat only for more than half of the days up to the first sprout", async () => {
    expect((await heat((await warmed(3, 12, 6)).id)).heat).toMatchObject({
      class: "part",
      until_sprout: { days_on_heat: 3, days: 6, sprouted_on: addDays(DAY0, 6) },
    });
    expect((await heat((await warmed(4, 12, 6)).id)).heat.class).toBe("on_heat");
    // The same four days, but nothing up yet by day 12.
    expect((await heat((await warmed(4, 12)).id)).heat.class).toBe("part");
  });

  it("without a first sprout day, the first count above zero ends the days", async () => {
    const { id } = await warmed(4, 12);
    for (const [day, sprouted] of [
      [3, 0],
      [6, 2],
    ] as const)
      await t.db
        .insert(batchCount)
        .values({ batchId: id, time: new Date(`${addDays(DAY0, day)}T12:00:00Z`), sprouted, alive: 10 });
    expect((await heat(id)).heat).toMatchObject({ class: "on_heat", until_sprout: { days: 6, days_on_heat: 4 } });
  });

  it("no mat is no heat; sown before heat was recorded is not known, mat or not", async () => {
    go(0);
    const v = await vessel(await room());
    const cold = await sow(v.id);
    const old = await sow(v.id, -1);
    go(3);
    expect((await heat(cold)).heat).toMatchObject({ class: "no_heat", days_on_heat: 0, days: 4 });
    expect((await heat(old)).heat).toMatchObject({
      class: "not_known",
      days_on_heat: null,
      until_sprout: null,
      spans: [],
    });
    const [kept] = await t.db.delete(setting).where(eq(setting.key, HEAT_SINCE_KEY)).returning();
    expect((await heat(cold)).heat).toMatchObject({ class: "not_known", recorded_since: null });
    await t.db.insert(setting).values(kept!);
  });

  it("changes to the mat that don't move it keep one span; a second mat starts another", async () => {
    go(0);
    const r = await room();
    const v = await vessel(r);
    const a = await heater(r, [tray(v.id)]);
    const id = await sow(v.id);
    go(2);
    await ok("PATCH", `/api/equipment/${a.id}`, { watts: 30 });
    go(4);
    const b = await heater(r, []);
    await putOn(v.id, b.id);
    await warms(a.id, []);
    go(5);
    expect((await heat(id)).heat.spans).toMatchObject([
      { equipment_id: b.id, days: 2, to: null },
      { equipment_id: a.id, days: 4 },
    ]);
  });

  it("a stale pick doesn't count: the tray archived, or in another room", async () => {
    go(0);
    const r = await room();
    const v = await vessel(r);
    await heater(r, [tray(v.id)]);
    const id = await sow(v.id);
    go(2);
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    go(5);
    expect((await heat(id)).heat).toMatchObject({ days_on_heat: 2, days: 6 });
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "active" });
    expect((await heat(id)).heat).toMatchObject({ days_on_heat: 3, days: 6 });

    const elsewhere = await vessel(await room());
    const other = await sow(elsewhere.id, 5);
    const stray = await heater(r, []);
    await t.db.insert(equipmentServes).values({ equipmentId: stray.id, targetType: "vessel", targetId: elsewhere.id });
    await ok("PATCH", `/api/equipment/${stray.id}`, { watts: 31 });
    expect((await heat(other)).heat.class).toBe("no_heat");
  });

  it("moving the tray to another room ends its heat and keeps the days it had", async () => {
    go(0);
    const r = await room();
    const v = await vessel(r);
    await heater(r, [tray(v.id)]);
    const id = await sow(v.id);
    go(3);
    await ok("PATCH", `/api/vessels/${v.id}`, { location_id: await room() });
    go(4);
    expect((await heat(id)).heat).toMatchObject({ days_on_heat: 3, days: 5, class: "on_heat" });
  });

  it("a whole-room heater is no heat, but it is said to have been there", async () => {
    go(0);
    const r = await room();
    const v = await vessel(r);
    const radiator = await heater(r, [], { whole_room: true });
    const id = await sow(v.id);
    go(3);
    const { heat: h } = await heat(id);
    expect(h.class).toBe("no_heat");
    expect(h.whole_room).toEqual([{ equipment_id: radiator.id, name: radiator.name }]);
  });

  it("deleting the mat keeps the days it warmed", async () => {
    const { id, mat } = await warmed(4, 5);
    await ok("DELETE", `/api/equipment/${mat.id}`);
    const { heat: h } = await heat(id);
    expect(h).toMatchObject({ class: "on_heat", days_on_heat: 4 });
    expect(h.spans.at(-1)).toMatchObject({ equipment_id: null, name: mat.name, days: 4, setpoint_c: 26 });
  });

  it("stops at the day the batch was done", async () => {
    const { id } = await warmed(4, 5);
    await ok("PATCH", `/api/seed-batches/${id}`, { status: "done" });
    go(20);
    const { heat: h } = await heat(id);
    expect(h.days).toBe(6);
    expect(h.spans[0]!.to).toBe(addDays(DAY0, 5));
  });
});

describe("comparing a plant kind's batches", () => {
  const compare = async (species: string) => (await ok("GET", `/api/species/${species}/heat`)) as HeatComparison;
  async function counted(species: string, mat: boolean, sown: number, sprouted: number, day: number) {
    go(0);
    const r = await room();
    const v = await vessel(r);
    if (mat) await heater(r, [tray(v.id)]);
    const id = await sow(v.id, 0, sown, species);
    await t.db
      .insert(batchCount)
      .values({ batchId: id, time: new Date(`${addDays(DAY0, day)}T12:00:00Z`), sprouted, alive: sprouted });
    await firstSprout(id, day);
    go(12);
    return { id, v };
  }

  it("needs 2 batches and 20 seeds on each side; below that only counts", async () => {
    const s = "capsicum-annuum";
    await counted(s, true, 12, 9, 5);
    await counted(s, true, 7, 7, 7);
    await counted(s, false, 10, 4, 9);
    // 19 seeds on heat, one batch without.
    expect(await compare(s)).toMatchObject({ enough: false, on_heat: { batches: 2, sown: 19, sprouted: 16 } });
    await counted(s, false, 10, 5, 11);
    const few = await compare(s);
    expect(few.enough).toBe(false);
    for (const g of [few.on_heat, few.no_heat]) expect(g).toMatchObject({ rate: null, days_to_first_sprout: null });

    const last = await counted(s, true, 1, 0, 6);
    await ok("PATCH", `/api/seed-batches/${last.id}`, { status: "done" });
    const c = await compare(s);
    expect(c).toMatchObject({
      species_id: s,
      enough: true,
      on_heat: { batches: 3, sown: 20, sprouted: 16, rate: 0.8, days_to_first_sprout: 6 },
      no_heat: { batches: 2, sown: 20, sprouted: 9, rate: 0.45, days_to_first_sprout: 10 },
      left_out: { part: 0, not_known: 0, not_counted: 0 },
    });
  });

  it("one batch with plenty of seeds is still too few", async () => {
    const s = "capsicum-baccatum";
    await counted(s, true, 40, 30, 5);
    await counted(s, false, 15, 4, 9);
    await counted(s, false, 15, 4, 9);
    expect((await compare(s)).enough).toBe(false);
  });

  it("leaves out part of the time, not known and not counted, and says how many", async () => {
    const s = "capsicum-chinense";
    go(0);
    const r = await room();
    const v = await vessel(r);
    await heater(r, [tray(v.id)]);
    const part = await sow(v.id, 0, 10, s);
    const old = await sow(v.id, -3, 10, s);
    await sow(v.id, 0, 10, s);
    go(2);
    await takeOff(v.id);
    go(10);
    for (const id of [part, old])
      await t.db
        .insert(batchCount)
        .values({ batchId: id, time: new Date(`${addDays(DAY0, 10)}T12:00:00Z`), sprouted: 1, alive: 1 });
    expect(await compare(s)).toMatchObject({
      on_heat: { batches: 0 },
      no_heat: { batches: 0 },
      left_out: { part: 1, not_known: 1, not_counted: 1 },
    });
  });

  it("a batch still waiting for its first sprout is left out; one done with none up counts", async () => {
    const s = "citrullus-lanatus";
    await counted(s, true, 10, 9, 5);
    await counted(s, true, 10, 9, 5);
    await counted(s, false, 10, 5, 9);
    await counted(s, false, 10, 5, 9);
    go(0);
    const v = await vessel(await room());
    await heater((await ok("GET", `/api/vessels/${v.id}`)).location_id, [tray(v.id)]);
    const fresh = await sow(v.id, 0, 40, s);
    go(2);
    await ok("POST", `/api/seed-batches/${fresh}/counts`, { sprouted: 0, alive: 0 });
    expect(await compare(s)).toMatchObject({ on_heat: { batches: 2, rate: 0.9 }, left_out: { not_counted: 1 } });
    await ok("PATCH", `/api/seed-batches/${fresh}`, { status: "done" });
    expect(await compare(s)).toMatchObject({ on_heat: { batches: 3, rate: 0.3 }, left_out: { not_counted: 0 } });
  });

  it("an unknown kind is a 404", async () => {
    await ok("GET", "/api/species/no-such-kind/heat", undefined, 404);
  });
});

describe("assistants", () => {
  it("get_batch has the heat record, get_species the comparison", async () => {
    const { id } = await warmed(4, 5);
    const client = await mcpClient(t, (await makeKey(t)).token);
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
      return JSON.parse(res.content[0]!.text);
    };
    expect((await call("get_batch", { batch_id: id })).heat).toMatchObject({ class: "on_heat", days_on_heat: 4 });
    expect((await call("get_species", { id: "solanum-lycopersicum" })).heat).toMatchObject({ on_heat: {} });
    await client.close();
  });
});
