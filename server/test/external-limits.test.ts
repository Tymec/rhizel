import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExtLimits } from "../src/external/limits.js";
import { careApi } from "./careHelpers.js";
import { addDevice, addMapping } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let limits: ExtLimits;
const notified: string[] = [];
const { ok, room } = careApi(() => t);
let areaId: string;

const MIN = 60_000;
const T0 = new Date("2026-12-18T08:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * MIN);

beforeAll(async () => {
  t = await makeTestApp();
  const roomId = await room();
  areaId = (await ok("POST", "/api/areas", { location_id: roomId, name: "Shelf" }, 201)).id;
  limits = new ExtLimits({
    db: t.db,
    bus: t.app.bus,
    log: { warn: () => {} },
    notify: async (a, change) => {
      notified.push(`${a.severity}:${change}`);
    },
  });
});
afterAll(async () => {
  await t?.close();
});

let n = 0;
/** A placed air temperature reading with limits 18 to 28 (margin 0.5). */
async function reading(opts: { staleAfterS?: number; metric?: string; min?: number; max?: number } = {}) {
  const dev = await addDevice(t.db, { topic: `limits/test-${n++}`, staleAfterS: opts.staleAfterS });
  const m = await addMapping(t.db, {
    deviceId: dev,
    metric: opts.metric ?? "air_c",
    target: { type: "area", id: areaId },
    alertMin: opts.min ?? 18,
    alertMax: opts.max ?? 28,
  });
  return { dev, m };
}
/** A value as the writer would announce it, with the reading's last value kept as the writer keeps it. */
async function value(r: { dev: string; m: string }, v: number, when: Date, metric = "air_c") {
  await t.db.execute(sql`update ext_mapping set last_value = ${v}, last_at = ${when.toISOString()} where id = ${r.m}`);
  await limits.onValue({
    type: "ext_value",
    mappingId: r.m,
    deviceId: r.dev,
    target: { type: "area", id: areaId },
    metric,
    value: v,
    at: when,
  });
}
const alerts = (mappingId: string) =>
  t.db.execute<{ severity: string; closed_at: string | null; value: number; limit: number | null; kind: string }>(
    sql`select severity, closed_at, value, "limit", kind from alert where scope_type = 'external' and scope_id = ${mappingId} order by opened_at`,
  );

describe("limits on external readings", () => {
  it("warns once a value has been out for 10 minutes, never sooner and never as critical", async () => {
    const r = await reading();
    await value(r, 31, at(0));
    await value(r, 35, at(9));
    expect(await alerts(r.m)).toHaveLength(0);
    await value(r, 60, at(10));
    const [a, ...more] = await alerts(r.m);
    expect(more).toEqual([]);
    expect(a).toMatchObject({ kind: "out_of_range", severity: "warning", closed_at: null, value: 60, limit: 28 });
    await value(r, 70, at(40));
    expect(await alerts(r.m)).toHaveLength(1);
    expect((await alerts(r.m))[0]?.severity).toBe("warning");
  });

  it("names the lower limit for a value below it, and waits 30 minutes for humidity", async () => {
    const low = await reading();
    await value(low, 10, at(0));
    await value(low, 10, at(10));
    expect((await alerts(low.m))[0]?.limit).toBe(18);
    const rh = await reading({ metric: "rh", min: 40, max: 70 });
    await value(rh, 90, at(0), "rh");
    await value(rh, 90, at(29), "rh");
    expect(await alerts(rh.m)).toHaveLength(0);
    await value(rh, 90, at(30), "rh");
    expect(await alerts(rh.m)).toHaveLength(1);
  });

  it("starts again when a value comes back in before the 10 minutes", async () => {
    const r = await reading();
    await value(r, 30, at(0));
    await value(r, 25, at(5));
    await value(r, 30, at(6));
    await value(r, 30, at(15));
    expect(await alerts(r.m)).toHaveLength(0);
    await value(r, 30, at(16));
    expect(await alerts(r.m)).toHaveLength(1);
  });

  it("closes only once the value is back inside by the margin", async () => {
    const r = await reading();
    await value(r, 30, at(0));
    await value(r, 30, at(10));
    await value(r, 27.8, at(11));
    expect((await alerts(r.m))[0]?.closed_at).toBeNull();
    await value(r, 27.4, at(12));
    expect((await alerts(r.m))[0]?.closed_at).not.toBeNull();
  });

  it("opens on the minute sweep for a value that stays out without a new message, while the device is fresh", async () => {
    const r = await reading();
    await value(r, 30, new Date(Date.now() - 11 * MIN));
    expect(await alerts(r.m)).toHaveLength(0);
    await limits.sweep(new Date());
    expect(await alerts(r.m)).toHaveLength(1);
  });

  it("opens nothing for a device gone quiet, and keeps what is open", async () => {
    const quiet = await reading({ staleAfterS: 300 });
    await value(quiet, 30, new Date(Date.now() - 20 * MIN));
    await limits.sweep(new Date());
    expect(await alerts(quiet.m)).toHaveLength(0);

    const open = await reading({ staleAfterS: 300 });
    await value(open, 30, at(0));
    await value(open, 30, at(10));
    await limits.sweep(at(60 * 24));
    expect((await alerts(open.m))[0]?.closed_at).toBeNull();
  });

  it("closes a reading's warning when its device is turned off, it is unplaced, loses its limits or is deleted", async () => {
    const closes = [
      (r: { dev: string; m: string }) => sql`update ext_device set enabled = false where id = ${r.dev}`,
      (r: { dev: string; m: string }) =>
        sql`update ext_mapping set target_type = null, target_id = null where id = ${r.m}`,
      (r: { dev: string; m: string }) =>
        sql`update ext_mapping set alert_min = null, alert_max = null where id = ${r.m}`,
      (r: { dev: string; m: string }) => sql`delete from ext_device where id = ${r.dev}`,
    ];
    for (const change of closes) {
      const r = await reading();
      await value(r, 30, at(0));
      await value(r, 30, at(10));
      expect((await alerts(r.m))[0]?.closed_at).toBeNull();
      await t.db.execute(change(r));
      await limits.sweep(at(11));
      expect((await alerts(r.m))[0]?.closed_at).not.toBeNull();
    }
  });

  it("notifies like any other warning", async () => {
    notified.length = 0;
    const r = await reading();
    await value(r, 30, at(0));
    await value(r, 30, at(10));
    await value(r, 20, at(11));
    expect(notified).toEqual(["warning:opened", "warning:closed"]);
  });

  it("listens to stored values on the bus", async () => {
    const r = await reading();
    const now = Date.now();
    t.app.external.limits.listen();
    for (const mins of [10, 0]) {
      await t.db.execute(
        sql`update ext_mapping set last_value = 30, last_at = ${new Date(now - mins * MIN).toISOString()} where id = ${r.m}`,
      );
      t.app.bus.emit({
        type: "ext_value",
        mappingId: r.m,
        deviceId: r.dev,
        target: { type: "area", id: areaId },
        metric: "air_c",
        value: 30,
        at: new Date(now - mins * MIN),
      });
    }
    await t.app.external.limits.settled();
    expect(await alerts(r.m)).toHaveLength(1);
  });
});
