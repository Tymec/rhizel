import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envSeriesAny, latestDeviceFor, latestEnvAny, latestLuxForAny } from "../src/external/read.js";
import { rollUpExternal } from "../src/external/rollups.js";
import { careApi } from "./careHelpers.js";
import { addDevice, addMapping } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, room, vessel, plant } = careApi(() => t);
let roomId: string;

const MIN = 60_000;
const ago = (min: number) => new Date(Date.now() - min * MIN);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
});
afterAll(async () => {
  await t?.close();
});

let n = 0;
async function reading(
  target: { type: string; id: string },
  metric = "lux",
  opts: { staleAfterS?: number; name?: string } = {},
) {
  const dev = await addDevice(t.db, { topic: `read/test-${n++}`, staleAfterS: opts.staleAfterS, name: opts.name });
  const m = await addMapping(t.db, { deviceId: dev, metric, target });
  return { dev, m };
}
async function sample(r: { m: string }, target: { type: string; id: string }, value: number, at: Date, metric = "lux") {
  await t.db.execute(sql`
    insert into ext_sample (time, mapping_id, target_type, target_id, metric, value)
    values (${at.toISOString()}, ${r.m}, ${target.type}, ${target.id}, ${metric}, ${value})`);
}
const area = async (name: string) => (await ok("POST", "/api/areas", { location_id: roomId, name }, 201)).id as string;
const handLux = (target_type: string, target_id: string, value: number, at: Date) =>
  ok("POST", "/api/env-readings", { target_type, target_id, metric: "lux", value, time: at.toISOString() }, 201);

describe("reading device values", () => {
  it("answers with the newest of a hand reading and a device value, the hand reading on a tie", async () => {
    const a = { type: "area", id: await area("Newest") };
    const r = await reading(a, "lux", { name: "Shelf sensor" });
    expect(await latestEnvAny(t.db, { type: "area", id: a.id }, "lux")).toBeNull();
    await handLux("area", a.id, 8000, ago(60));
    await sample(r, a, 9000, ago(30));
    expect(await latestEnvAny(t.db, { type: "area", id: a.id }, "lux")).toMatchObject({
      value: 9000,
      source: "device",
      stale: false,
      device_name: "Shelf sensor",
    });
    const tie = ago(10);
    await handLux("area", a.id, 7000, tie);
    await sample(r, a, 7500, tie);
    expect(await latestEnvAny(t.db, { type: "area", id: a.id }, "lux")).toMatchObject({ value: 7000, source: "hand" });
    const list = await latestLuxForAny(t.db, [{ type: "area", id: a.id }]);
    expect(list.map((x) => [x.value, x.source])).toEqual([[7000, "hand"]]);
  });

  it("marks a value stale once its device is quiet past its own time, or turned off", async () => {
    const a = { type: "area", id: await area("Stale") };
    const r = await reading(a, "air_c", { staleAfterS: 300 });
    await sample(r, a, 21, ago(10), "air_c");
    expect((await latestEnvAny(t.db, { type: "area", id: a.id }, "air_c"))?.stale).toBe(true);
    await sample(r, a, 22, ago(2), "air_c");
    expect(await latestEnvAny(t.db, { type: "area", id: a.id }, "air_c")).toMatchObject({ value: 22, stale: false });
    await t.db.execute(sql`update ext_device set enabled = false where id = ${r.dev}`);
    expect((await latestEnvAny(t.db, { type: "area", id: a.id }, "air_c"))?.stale).toBe(true);
  });

  it("keeps a moved reading's old values with the place they were read at", async () => {
    const from = { type: "area", id: await area("Moved from") };
    const to = { type: "area", id: await area("Moved to") };
    const r = await reading(from, "rh");
    await sample(r, from, 50, ago(20), "rh");
    await t.db.execute(sql`update ext_mapping set target_id = ${to.id} where id = ${r.m}`);
    await sample(r, to, 60, ago(5), "rh");
    const both = await latestDeviceFor(t.db, [from, to] as { type: "area"; id: string }[], "rh");
    expect(Object.fromEntries(both.map((d) => [d.id, d.value]))).toEqual({ [from.id]: 50, [to.id]: 60 });
  });

  it("gives a plant its light from a device on its vessel or its area", async () => {
    const shelf = await area("Plant shelf");
    const v = await vessel(roomId, { area_id: shelf });
    const p = await plant({ type: "vessel", id: v.id });
    const onArea = await reading({ type: "area", id: shelf }, "lux", { name: "Area meter" });
    await sample(onArea, { type: "area", id: shelf }, 12000, ago(30));
    const light = async () => (await ok("GET", `/api/light?type=plant&id=${p.id}`)).light;
    expect(await light()).toMatchObject({
      lux: 12000,
      from: { type: "area", id: shelf },
      source: "device",
      device_name: "Area meter",
      stale: false,
    });
    const onVessel = await reading({ type: "vessel", id: v.id }, "lux", { name: "Tray meter" });
    await sample(onVessel, { type: "vessel", id: v.id }, 15000, ago(5));
    expect(await light()).toMatchObject({ lux: 15000, from: { type: "vessel", id: v.id }, device_name: "Tray meter" });
    expect((await ok("GET", `/api/light?type=vessel&id=${v.id}`)).lux).toMatchObject({
      value: 15000,
      source: "device",
    });
    // A hand reading newer than the device's wins.
    await handLux("plant", p.id, 20000, ago(1));
    expect(await light()).toMatchObject({ lux: 20000, from: { type: "plant" }, source: "hand" });
  });

  it("counts device values in a target's readings, and deleting it takes them and unplaces its readings", async () => {
    const id = await area("Doomed");
    const a = { type: "area", id };
    const r = await reading(a, "air_c");
    await sample(r, a, 20, ago(20), "air_c");
    await sample(r, a, 21, ago(10), "air_c");
    await handLux("area", id, 5000, ago(5));
    await rollUpExternal(t.db, new Date());
    const listed = (
      (await ok("GET", `/api/areas?location_id=${roomId}`)) as { id: string; reading_count: number }[]
    ).find((x) => x.id === id);
    expect(listed?.reading_count).toBe(3);
    await ok("DELETE", `/api/areas/${id}`, undefined, 204);
    const left = await t.db.execute<{ n: number }>(sql`
      select (select count(*) from ext_sample where target_id = ${id})
        + (select count(*) from ext_sample_5m where target_id = ${id})
        + (select count(*) from ext_sample_1h where target_id = ${id}) as n`);
    expect(Number(left[0]?.n)).toBe(0);
    const [m] = await t.db.execute<{ target_type: string | null; target_id: string | null }>(
      sql`select target_type, target_id from ext_mapping where id = ${r.m}`,
    );
    expect(m).toEqual({ target_type: null, target_id: null });
  });
});

describe("device values over time", () => {
  it("rolls them up into 5-minute and hourly averages, again without doubling", async () => {
    const a = { type: "area", id: await area("Rolled") };
    const r = await reading(a, "air_c");
    // Two hours back, on the hour: every bucket closed.
    const base = new Date(Math.floor(Date.now() / (60 * MIN)) * 60 * MIN - 120 * MIN);
    for (const [min, v] of [
      [0, 20],
      [1, 22],
      [2, 24],
      [6, 30],
    ] as const)
      await sample(r, a, v, new Date(base.getTime() + min * MIN), "air_c");
    await rollUpExternal(t.db, new Date());
    await rollUpExternal(t.db, new Date());
    const five = await t.db.execute<{ bucket: string; avg: number; min: number; max: number; n: number }>(
      sql`select bucket, avg, min, max, n from ext_sample_5m where mapping_id = ${r.m} order by bucket`,
    );
    expect(five.map((b) => [new Date(b.bucket).getTime() - base.getTime(), Number(b.avg), b.min, b.max, b.n])).toEqual([
      [0, 22, 20, 24, 3],
      [5 * MIN, 30, 30, 30, 1],
    ]);
    const hour = await t.db.execute<{ n: number; avg: number }>(
      sql`select sum(n)::int as n, sum(avg * n) / sum(n) as avg from ext_sample_1h where mapping_id = ${r.m}`,
    );
    expect(hour[0]?.n).toBe(4);
    expect(Number(hour[0]?.avg)).toBe(24);

    const raw = await envSeriesAny(t.db, { type: "area", id: a.id }, "air_c", { from: ago(24 * 60), to: new Date() });
    expect(raw.map((p) => p.value)).toEqual([20, 22, 24, 30]);
    const week = await envSeriesAny(t.db, { type: "area", id: a.id }, "air_c", {
      from: ago(7 * 24 * 60),
      to: new Date(),
    });
    expect(week.map((p) => [p.value, p.min, p.max, p.source])).toEqual([
      [22, 20, 24, "device"],
      [30, 30, 30, "device"],
    ]);
  });
});
