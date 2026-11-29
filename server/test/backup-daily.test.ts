import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type LastBackup, type Message, SETTINGS_DEFAULTS, type Settings } from "@rhizel/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDailyBackup, dailyBackupDue } from "../src/backup/daily.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

const prefs = (over: Partial<Settings> = {}): Settings => ({ timezone: "UTC", ...SETTINGS_DEFAULTS, ...over });
const last = (at: string, ok = true): LastBackup => ({ at, ok });
const d = (iso: string) => new Date(iso);

describe("dailyBackupDue", () => {
  it("waits for the time, then runs once that day", () => {
    expect(dailyBackupDue(prefs(), null, d("2026-11-25T03:29:00Z"))).toBe(false);
    expect(dailyBackupDue(prefs(), null, d("2026-11-25T03:30:00Z"))).toBe(true);
    expect(dailyBackupDue(prefs(), last("2026-11-25T03:30:10Z"), d("2026-11-25T03:31:00Z"))).toBe(false);
    expect(dailyBackupDue(prefs(), last("2026-11-24T03:30:10Z"), d("2026-11-25T03:31:00Z"))).toBe(true);
  });
  it("a restart after the time still runs it", () => {
    expect(dailyBackupDue(prefs(), last("2026-11-24T03:30:00Z"), d("2026-11-25T05:00:00Z"))).toBe(true);
  });
  it("a backup made by hand before the time doesn't count", () => {
    expect(dailyBackupDue(prefs(), last("2026-11-25T01:00:00Z"), d("2026-11-25T03:30:00Z"))).toBe(true);
  });
  it("a failed try after the time isn't repeated that day", () => {
    expect(dailyBackupDue(prefs(), last("2026-11-25T03:30:00Z", false), d("2026-11-25T04:00:00Z"))).toBe(false);
  });
  it("off is off", () => {
    expect(dailyBackupDue(prefs({ backup_time: null }), null, d("2026-11-25T12:00:00Z"))).toBe(false);
  });
  it("runs once on the day 02:30 happens twice", () => {
    const p = prefs({ timezone: "Europe/Warsaw", backup_time: "02:30" });
    // 2026-10-25: 02:30 CEST = 00:30Z, then 02:30 CET = 01:30Z.
    expect(dailyBackupDue(p, last("2026-10-24T00:30:00Z"), d("2026-10-25T00:30:00Z"))).toBe(true);
    expect(dailyBackupDue(p, last("2026-10-25T00:30:05Z"), d("2026-10-25T01:30:00Z"))).toBe(false);
  });
});

let t: TestApp;
const h = careApi(() => t);
let dir: string;
let sent: Message[];
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rhizel-daily-"));
  t.app.config.backupDir = dir;
  sent = [];
  await h.ok("PATCH", "/api/settings", {
    timezone: "UTC",
    backup_time: "03:30",
    quiet_hours: { from: "22:00", to: "07:00" },
  });
});

const daily = () =>
  createDailyBackup({
    db: t.db,
    config: t.app.config,
    lock: t.app.backupLock,
    notify: async (m) => {
      sent.push(m);
    },
  });

describe("daily backup", () => {
  it("makes one file at the time, not one per tick", async () => {
    const run = daily();
    expect(await run(d("2026-12-01T03:29:00Z"))).toBe("skipped");
    expect(await run(d("2026-12-01T03:30:00Z"))).toBe("ok");
    expect(await run(d("2026-12-01T03:31:00Z"))).toBe("skipped");
    expect(await readdir(dir)).toEqual(["rhizel-20261201-0330.tar.gz"]);
    expect(sent).toEqual([]);
  });

  it("waits while a restore runs", async () => {
    const run = daily();
    let release!: () => void;
    const holding = t.app.backupLock.run("restore", () => new Promise<void>((r) => (release = r)));
    expect(await run(d("2026-12-02T03:30:00Z"))).toBe("skipped");
    release();
    await holding;
    expect(await run(d("2026-12-02T03:31:00Z"))).toBe("ok");
  });

  it("a failure notifies once, after quiet hours", async () => {
    await rm(dir, { recursive: true });
    const run = daily();
    expect(await run(d("2026-12-03T03:30:00Z"))).toBe("failed");
    expect(sent).toEqual([]); // 03:30 is inside quiet hours (22:00–07:00)
    await run(d("2026-12-03T06:59:00Z"));
    expect(sent).toEqual([]);
    await run(d("2026-12-03T07:00:00Z"));
    await run(d("2026-12-03T07:01:00Z"));
    expect(sent).toEqual([
      {
        title: "Backup failed",
        body: `The backup folder ${dir} doesn't exist. Mount a volume there.`,
        url: "/settings/data",
        level: "warning",
        tag: "backup",
        topic: "warnings",
      },
    ]);
  });

  it("outside quiet hours the notice goes at once", async () => {
    await h.ok("PATCH", "/api/settings", { backup_time: "12:00" });
    await rm(dir, { recursive: true });
    const run = daily();
    expect(await run(d("2026-12-04T12:00:00Z"))).toBe("failed");
    expect(sent).toHaveLength(1);
  });
});

describe("scheduler", () => {
  it("the tick starts the daily backup and sits out a restore", async () => {
    const { makeTick } = await import("../src/notify/scheduler.js");
    const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
    const tick = makeTick({ db: t.db, config: t.app.config, log, lock: t.app.backupLock });
    let release!: () => void;
    const holding = t.app.backupLock.run("restore", () => new Promise<void>((r) => (release = r)));
    await tick(d("2026-12-05T03:30:00Z"));
    expect(await readdir(dir)).toEqual([]);
    release();
    await holding;
    await tick(d("2026-12-05T03:31:00Z"));
    await expect.poll(() => readdir(dir), { timeout: 5000 }).toEqual(["rhizel-20261205-0331.tar.gz"]);
  });
});
