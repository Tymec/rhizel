import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTick } from "../src/notify/scheduler.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => t?.close());

const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
const at = (m: number) => new Date(Date.UTC(2026, 10, 25, 10, 0) + m * 60_000);

describe("scheduler: node jobs", () => {
  it("rolls values up every 5 minutes and checks node logins every hour, only with a broker", async () => {
    const rollups: string[] = [];
    const checks: string[] = [];
    let rt: object | null = null;
    const tick = makeTick({
      db: t.db,
      config: t.app.config,
      log,
      lock: t.app.backupLock,
      nodes: () => rt as never,
      rollUpImpl: async (_db, now) => {
        rollups.push(now.toISOString().slice(11, 16));
        return { m5: 0, h1: 0 };
      },
      reconcileImpl: async (_db, _rt) => {
        checks.push("x");
        return { recreated: [], deleted: [], missing: [] };
      },
    });
    for (let m = 0; m < 12; m++) await tick(at(m));
    expect(rollups).toEqual(["10:00", "10:05", "10:10"]);
    expect(checks).toEqual([]); // no broker yet
    rt = {};
    for (let m = 12; m <= 75; m++) await tick(at(m));
    expect(checks).toHaveLength(2); // at 10:12 and 11:12
  });

  it("runs the sensor check sweep every tick, and a failing one doesn't stop the digest", async () => {
    const sweeps: string[] = [];
    const tick = makeTick({
      db: t.db,
      config: t.app.config,
      log,
      lock: t.app.backupLock,
      rules: () => ({
        sweep: async (now: Date) => {
          sweeps.push(now.toISOString().slice(11, 16));
          if (sweeps.length === 2) throw new Error("db down");
        },
      }),
    });
    for (let m = 0; m < 3; m++) await tick(at(m));
    expect(sweeps).toEqual(["10:00", "10:01", "10:02"]);
  });
});
