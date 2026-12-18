import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtDeviceView, ExternalView, ExtLoginMadeView } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { collectData } from "../src/backup/data.js";
import { restoreBackup } from "../src/backup/restore.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { readTarGz, sink, writeTarGz } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { dynsec } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/** External devices (MQ) in the export, the backup and a restore: devices, readings, values and broker logins. */

let src: TestApp;
let dst: TestApp;
const a = careApi(() => src);
const b = careApi(() => dst);
let work: string;
let archive: string;
let made: ExtLoginMadeView;
let device: ExtDeviceView;
// Names unique to this run: the broker is shared by every test file.
const run = randomUUID().slice(0, 6);
const prefix = `bktest-${run}`;

const restore = (t: TestApp, file: string) =>
  withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));

/** Rewrites the full archive's data. */
async function variant(name: string, edit: (tables: Record<string, Record<string, unknown>[]>) => void) {
  const entries = await readTarGz(await readFile(archive));
  const data = JSON.parse(entries[1]!.data.toString());
  edit(data.tables);
  entries[1]!.data = Buffer.from(JSON.stringify(data));
  const file = join(work, name);
  await writeFile(file, await writeTarGz(entries.map((e) => ({ name: e.name, data: e.data }))));
  return file;
}

beforeAll(async () => {
  [src, dst] = await Promise.all([
    makeTestApp({ nodes: true, species: true }),
    makeTestApp({ nodes: true, species: true }),
  ]);
  work = await mkdtemp(join(tmpdir(), "rhizel-ext-backup-"));
  const room = await a.room();
  const sys = await a.tote(room);
  const plant = await a.plant({ type: "site", id: sys.sites[0]!.id }, { name: "Basil" });
  const lamp = await a.ok("POST", "/api/equipment", { location_id: room, kind: "light", name: "Lamp", watts: 30 }, 201);
  made = await a.ok("POST", "/api/external/logins", { name: "Bridge", prefixes: [prefix] }, 201);
  device = await a.ok(
    "POST",
    "/api/external/devices",
    {
      name: "Plug",
      aliases: ["Socket"],
      topic: `${prefix}/plug`,
      stale_after_s: 600,
      readings: [
        { path: "illuminance", metric: "lux", target_type: "plant", target_id: plant.id },
        { path: "power", metric: "watts", target_type: "equipment", target_id: lamp.id, alert_max: 2000 },
      ],
    },
    201,
  );
  const [lux, watts] = device.readings;
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  await src.db.execute(sql`
    INSERT INTO ext_sample (time, mapping_id, target_type, target_id, metric, value) VALUES
      (${ago(90)}, ${lux!.id}, 'plant', ${plant.id}, 'lux', 9000),
      (${ago(30)}, ${lux!.id}, 'plant', ${plant.id}, 'lux', 11000),
      (${ago(30)}, ${watts!.id}, 'equipment', ${lamp.id}, 'watts', 28.5)`);
  await src.db.execute(sql`
    INSERT INTO ext_sample_1h (bucket, mapping_id, target_type, target_id, metric, avg, min, max, n) VALUES
      ('2026-10-01T10:00:00Z', ${lux!.id}, 'plant', ${plant.id}, 'lux', 10000, 8000, 12000, 60)`);
  const out = sink();
  await writeBackup(src.db, src.app.config, out.stream);
  archive = join(work, "full.tar.gz");
  await writeFile(archive, out.bytes());
}, 60_000);
afterAll(async () => {
  await Promise.all([src?.close(), dst?.close()]);
});

describe("export", () => {
  it("has devices, readings, logins and values; values in the JSON only", async () => {
    const { tables } = await a.ok("GET", "/api/export.json");
    expect(tables.ext_devices).toMatchObject([{ id: device.id, topic: `${prefix}/plug`, aliases: ["Socket"] }]);
    expect(tables.ext_mappings).toHaveLength(2);
    expect(tables.ext_logins).toMatchObject([{ username: made.login.username, prefixes: [prefix] }]);
    expect(tables.ext_samples).toHaveLength(3);
    expect(tables.ext_samples_hourly).toHaveLength(1);
    for (const name of ["ext_devices", "ext_mappings", "ext_logins"])
      expect([name, (await a.api("GET", `/api/export/${name}.csv`)).statusCode]).toEqual([name, 200]);
    for (const name of ["ext_samples", "ext_samples_hourly"])
      expect([name, (await a.api("GET", `/api/export/${name}.csv`)).statusCode]).toEqual([name, 404]);
  });
});

describe("backup", () => {
  it("never holds a login's password", async () => {
    expect(made.password).toHaveLength(24);
    for (const e of await readTarGz(await readFile(archive)))
      expect([e.name, e.data.includes(made.password)]).toEqual([e.name, false]);
    const entries = await readTarGz(await readFile(archive));
    const { tables } = JSON.parse(entries[1]!.data.toString());
    expect(Object.keys(tables.ext_logins[0]).some((k) => /pass(word)?$|hash|secret/i.test(k))).toBe(false);
  });

  it("refuses a device under rhizel/ (any case) or a login prefix the app wouldn't take", async () => {
    const bad = [
      variant("rhizel.tar.gz", (t) => {
        t.ext_devices![0]!.topic = "Rhizel/rz-1/state";
      }),
      variant("wild.tar.gz", (t) => {
        t.ext_devices![0]!.topic = `${prefix}/+`;
      }),
      variant("prefix.tar.gz", (t) => {
        t.ext_logins![0]!.prefixes = ["rhizel"];
      }),
      variant("prefix-hash.tar.gz", (t) => {
        t.ext_logins![0]!.prefixes = ["#"];
      }),
    ];
    for (const file of await Promise.all(bad))
      await expect(restore(dst, file)).rejects.toThrow("The backup has a row this Rhizel can't take (ext_devices).");
    expect(await b.ok("GET", "/api/external")).toMatchObject({ devices: [], logins: [] });
  });
});

describe("restore", () => {
  it("brings back devices, readings, logins and values, and rolls the raw values up again", async () => {
    await restore(dst, archive);
    const [want, got] = await Promise.all([collectData(src.db), collectData(dst.db)]);
    for (const name of ["ext_logins", "ext_devices", "ext_mappings", "ext_samples"])
      expect([name, got[name]]).toEqual([name, want[name]]);
    for (const row of want.ext_samples_hourly!) expect(got.ext_samples_hourly).toContainEqual(row);
    const m5 = (await dst.db.execute(sql`SELECT count(*)::int AS n FROM ext_sample_5m`)) as unknown as { n: number }[];
    expect(m5[0]!.n).toBeGreaterThan(0);
    const view: ExtDeviceView = await b.ok("GET", `/api/external/devices/${device.id}`);
    expect(view.readings.map((r) => [r.metric, r.target_id])).toEqual(
      device.readings.map((r) => [r.metric, r.target_id]),
    );
  });

  it("on a broker without the login, it needs a new password, which makes the login again", async () => {
    const restored: ExternalView = await b.ok("GET", "/api/external");
    expect(restored.logins).toMatchObject([{ id: made.login.id, needs_password: false }]);
    // A new broker: the login is gone from it (this test's broker is shared, so it is removed by hand).
    await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
      { command: "deleteClient", username: made.login.username },
    ]);
    await dst.app.external.reconcileLogins();
    const before: ExternalView = await b.ok("GET", "/api/external");
    expect(before.logins).toMatchObject([{ id: made.login.id, needs_password: true }]);
    const { password } = await b.ok("POST", `/api/external/logins/${made.login.id}/password`);
    expect(password).toHaveLength(24);
    const after: ExternalView = await b.ok("GET", "/api/external");
    expect(after.logins).toMatchObject([{ id: made.login.id, needs_password: false }]);
    const c = await connectMqtt(inject("mqttUrl"), {
      clientId: `bktest-${run}-dev`,
      username: made.login.username,
      password,
    });
    try {
      await c.publishAsync(`${prefix}/plug`, '{"power": 12}', { qos: 1 });
    } finally {
      c.end(true);
    }
  });

  it("an older backup without external devices restores with none", async () => {
    const file = await variant("older.tar.gz", (t) => {
      for (const name of Object.keys(t)) if (name.startsWith("ext_")) delete t[name];
    });
    const fresh = await makeTestApp({ species: true });
    try {
      await restore(fresh, file);
      const rows = (await fresh.db.execute(
        sql`SELECT (SELECT count(*) FROM ext_device)::int AS d, (SELECT count(*) FROM ext_login)::int AS l`,
      )) as unknown as { d: number; l: number }[];
      expect(rows[0]).toEqual({ d: 0, l: 0 });
    } finally {
      await fresh.close();
    }
  });
});
