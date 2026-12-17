import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { restoreBackup } from "../src/backup/restore.js";
import { energyDays } from "../src/costs/engine.js";
import {
  applyMigrations,
  currentMigration,
  dropAppSchema,
  migrationJournal,
  runMigrations,
} from "../src/db/migrate.js";

const LATEST = migrationJournal().length - 1;

import { seedSecrets, writeTarGz } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let a: TestApp;
let b: TestApp;
const hb = careApi(() => b);
beforeAll(async () => {
  a = await makeTestApp({ species: true });
  b = await makeTestApp({ species: true });
});
afterAll(async () => {
  await a?.close();
  await b?.close();
});

const shape = async (t: TestApp) =>
  t.db.execute(sql`
    SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = 'public' ORDER BY table_name, column_name`);
const checks = async (t: TestApp) =>
  t.db.execute(sql`
    SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`);

describe("replaying migrations", () => {
  it("drop + replay inside a transaction gives the schema the migrator makes", async () => {
    const before = { cols: await shape(a), cons: await checks(a) };
    await a.db.transaction(async (tx) => {
      await dropAppSchema(tx);
      await applyMigrations(tx, 0, LATEST);
    });
    expect({ cols: await shape(a), cons: await checks(a) }).toEqual(before);
    expect(await currentMigration(a.db)).toBe(LATEST);
    await runMigrations(a.db); // nothing left to apply
    expect(await currentMigration(a.db)).toBe(LATEST);
  });
});

describe("restoring an older backup", () => {
  it("goes in at its own migration and comes out at the latest", async () => {
    const loc = "11111111-1111-4111-8111-111111111111";
    const ves = "22222222-2222-4222-8222-222222222222";
    const bat = "33333333-3333-4333-8333-333333333333";
    // A real backup carries every species, built-in ones included.
    const [pepper] = (await b.db.execute(
      sql`SELECT id, source, data, file_hash, edited_at, created_at FROM species WHERE id = 'capsicum-annuum'`,
    )) as unknown as Record<string, unknown>[];
    // Older backups know nothing of seed life: the restore fills it in from the built-in files.
    const { seed_life_years: _life, ...oldData } = pepper!.data as Record<string, unknown>;
    pepper!.data = oldData;
    // Rows as a migration-10 Rhizel has them: seed_batch has no first_sprout_on yet.
    const tables = {
      rooms: [{ id: loc, name: "Old room", sort: 0, notes: null, created_at: "2026-11-01T10:00:00.000Z" }],
      vessels: [
        {
          id: ves,
          location_id: loc,
          kind: "cube_tray",
          medium: "rockwool",
          name: "Old tray",
          status: "active",
          created_at: "2026-11-01T10:00:00.000Z",
        },
      ],
      seed_batches: [
        {
          id: bat,
          vessel_id: ves,
          species_id: "capsicum-annuum",
          sown_at: "2026-11-02",
          sown_count: 10,
          pretreatment: {},
          status: "active",
          given_away: 0,
          composted: 0,
          created_at: "2026-11-02T10:00:00.000Z",
        },
      ],
      species: [pepper],
      settings: [{ key: "digest_time", value: "06:45" }],
    };
    const manifest = {
      app: "rhizel",
      format: 1,
      version: "0.0.9",
      commit: null,
      migration: 10,
      created_at: "2026-11-03T10:00:00.000Z",
      counts: { rooms: 1, vessels: 1, seed_batches: 1, settings: 1, photo_files: 0 },
      missing_photos: [],
    };
    const dir = await mkdtemp(join(tmpdir(), "rhizel-older-"));
    const file = join(dir, "old.tar.gz");
    await writeFile(
      file,
      await writeTarGz([
        { name: "rhizel-backup.json", data: JSON.stringify(manifest) },
        { name: "data.json", data: JSON.stringify({ tables }) },
      ]),
    );
    await seedSecrets(b, hb);

    const report = await withActor(USER, () => restoreBackup(b.db, b.app.config, b.app.backupLock, file));
    expect(report.counts).toMatchObject({ rooms: 1, vessels: 1, seed_batches: 1 });
    expect(await currentMigration(b.db)).toBe(LATEST);
    const [batch] = (await b.db.execute(sql`SELECT first_sprout_on, sown_count FROM seed_batch`)) as unknown as {
      first_sprout_on: string | null;
      sown_count: number;
    }[];
    expect(batch).toEqual({ first_sprout_on: null, sown_count: 10 });
    expect((await hb.ok("GET", "/api/settings")).digest_time).toBe("06:45");
    expect((await hb.ok("GET", "/api/notify")).targets).toHaveLength(1); // local channel kept
    expect((await hb.ok("GET", "/api/keys")).length).toBe(1); // local key kept
    const builtin = (await b.db.execute(
      sql`SELECT count(*)::int AS n FROM species WHERE source = 'builtin'`,
    )) as unknown as {
      n: number;
    }[];
    expect(builtin[0]!.n).toBeGreaterThan(1); // the other built-in species survive (the backup had one)
    const [restored] = (await b.db.execute(
      sql`SELECT data->'seed_life_years' AS life FROM species WHERE id = 'capsicum-annuum'`,
    )) as unknown as { life: number | null }[];
    expect(restored!.life).toBe(3);
    // Backups from before other names have no list: each restored row gets the empty default.
    for (const table of ["location", "vessel", "seed_batch", "species"]) {
      const rows = (await b.db.execute(sql.raw(`SELECT aliases FROM ${table}`))) as unknown as { aliases: string[] }[];
      expect(rows.length, table).toBeGreaterThan(0);
      for (const r of rows) expect([table, r.aliases]).toEqual([table, []]);
    }
  });
});

describe("restoring a backup from before areas (migration 0026)", () => {
  it("the replayed 0027 makes its room fan a whole-room fan and leaves other empty equipment unset", async () => {
    const t = await makeTestApp({ species: true });
    try {
      const ht = careApi(() => t);
      const loc = "44444444-4444-4444-8444-444444444444";
      const row = (id: string, kind: string, name: string) => ({
        id,
        location_id: loc,
        rack_id: null,
        kind,
        name,
        power: "fixed",
        watts: 10,
        hours_per_day: 12,
        in_use_since: "2026-11-01",
        notes: null,
        status: "active",
        retired_at: null,
        created_at: "2026-11-01T10:00:00.000Z",
      });
      const fan = "55555555-5555-4555-8555-555555555555";
      const light = "66666666-6666-4666-8666-666666666666";
      const tables = {
        rooms: [{ id: loc, name: "Old room", sort: 0, notes: null, created_at: "2026-11-01T10:00:00.000Z" }],
        equipment: [row(fan, "fan", "Room fan"), row(light, "light", "Unset light")],
        purchases: [
          {
            id: "77777777-7777-4777-8777-777777777777",
            bought_on: "2026-11-02",
            shop: null,
            note: null,
            created_at: "2026-11-02T10:00:00.000Z",
          },
        ],
        settings: [],
      };
      const manifest = {
        app: "rhizel",
        format: 1,
        version: "0.5.0",
        commit: null,
        migration: 26,
        created_at: "2026-12-05T10:00:00.000Z",
        counts: { rooms: 1, equipment: 2, purchases: 1, photo_files: 0 },
        missing_photos: [],
      };
      const dir = await mkdtemp(join(tmpdir(), "rhizel-older-"));
      const file = join(dir, "old.tar.gz");
      await writeFile(
        file,
        await writeTarGz([
          { name: "rhizel-backup.json", data: JSON.stringify(manifest) },
          { name: "data.json", data: JSON.stringify({ tables }) },
        ]),
      );
      await seedSecrets(t, ht);
      await withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));
      const rows = (await t.db.execute(sql`SELECT id, whole_room FROM equipment ORDER BY name`)) as unknown as {
        id: string;
        whole_room: boolean;
      }[];
      expect(rows).toEqual([
        { id: fan, whole_room: true },
        { id: light, whole_room: false },
      ]);
      // The replayed 0028 works the start switches out of the restored data, not from the fresh install's own
      // all-off rows; the install's local key still turns Assistants on.
      const settings = await ht.ok("GET", "/api/settings");
      expect(settings.extras.costs).toBe(true);
      expect(settings.extras.assistants).toBe(true);
      const [done] = (await t.db.execute(sql`SELECT value FROM setting WHERE key = 'welcome_done'`)) as unknown as {
        value: boolean;
      }[];
      expect(done!.value).toBe(true);
    } finally {
      await t.close();
    }
  });
});

describe("migration 0013", () => {
  it("adds the idempotency table on a database with data", async () => {
    const t = await makeTestApp({ species: true });
    try {
      await careApi(() => t).room();
      const rows = (await t.db.execute(
        sql`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'idempotency_key'`,
      )) as unknown as { n: number }[];
      expect(rows[0]!.n).toBe(1);
      expect(await currentMigration(t.db)).toBeGreaterThanOrEqual(13);
    } finally {
      await t.close();
    }
  });
});

describe("restoring a backup from before gear data (migration 0028)", () => {
  it("every new column comes back null and the costs are the same", async () => {
    const t = await makeTestApp({ species: true });
    try {
      const ht = careApi(() => t);
      const loc = "88888888-8888-4888-8888-888888888888";
      const eq = "99999999-9999-4999-8999-999999999999";
      const tables = {
        rooms: [{ id: loc, name: "Old room", sort: 0, notes: null, created_at: "2026-09-01T10:00:00.000Z" }],
        equipment: [
          {
            id: eq,
            location_id: loc,
            rack_id: null,
            kind: "light",
            name: "Old lamp",
            power: "fixed",
            watts: 40,
            hours_per_day: 16,
            in_use_since: "2026-09-01",
            notes: null,
            status: "active",
            retired_at: null,
            whole_room: true,
            created_at: "2026-09-01T10:00:00.000Z",
          },
        ],
        equipment_periods: [
          {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            equipment_id: eq,
            starts_at: "2026-09-01T10:00:00.000Z",
            active: true,
            power: "fixed",
            watts: 40,
            hours_per_day: 16,
            serves: [],
          },
        ],
        settings: [],
      };
      const manifest = {
        app: "rhizel",
        format: 1,
        version: "0.5.0",
        commit: null,
        migration: 28,
        created_at: "2026-12-10T10:00:00.000Z",
        counts: { rooms: 1, equipment: 1, equipment_periods: 1, photo_files: 0 },
        missing_photos: [],
      };
      const dir = await mkdtemp(join(tmpdir(), "rhizel-older-"));
      const file = join(dir, "old.tar.gz");
      await writeFile(
        file,
        await writeTarGz([
          { name: "rhizel-backup.json", data: JSON.stringify(manifest) },
          { name: "data.json", data: JSON.stringify({ tables }) },
        ]),
      );
      await seedSecrets(t, ht);
      await withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));
      const [e] = (await t.db.execute(
        sql`SELECT level, level_max, measured_level, on_at, off_at, setpoint_c, measured_watts FROM equipment`,
      )) as unknown as Record<string, unknown>[];
      expect(Object.values(e!)).toEqual([null, null, null, null, null, null, null]);
      const [p] = (await t.db.execute(sql`SELECT used_watts, watts FROM equipment_period`)) as unknown as {
        used_watts: number | null;
        watts: number;
      }[];
      expect(p).toEqual({ used_watts: null, watts: 40 });
      const days = await energyDays(
        t.db,
        "UTC",
        { from: "2026-12-01", to: "2026-12-10" },
        new Date("2026-12-10T12:00:00Z"),
      );
      expect(days).toHaveLength(10);
      for (const d of days) expect(d.kwh).toBeCloseTo(0.64, 6);
    } finally {
      await t.close();
    }
  });
});

describe("restoring a backup from before tool upkeep (migration 0029)", () => {
  it("equipment, rooms and rules come back with empty other names and still pass the wider checks", async () => {
    const t = await makeTestApp({ species: true });
    try {
      const ht = careApi(() => t);
      const loc = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      const lamp = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
      const tables = {
        rooms: [{ id: loc, name: "Old room", sort: 0, notes: null, created_at: "2026-12-01T10:00:00.000Z" }],
        equipment: [
          {
            id: lamp,
            location_id: loc,
            rack_id: null,
            kind: "light",
            name: "Old lamp",
            power: "fixed",
            watts: 40,
            hours_per_day: 16,
            in_use_since: "2026-12-01",
            notes: null,
            status: "active",
            retired_at: null,
            whole_room: true,
            created_at: "2026-12-01T10:00:00.000Z",
          },
        ],
        settings: [],
      };
      const manifest = {
        app: "rhizel",
        format: 1,
        version: "0.6.0",
        commit: null,
        migration: 29,
        created_at: "2026-12-14T10:00:00.000Z",
        counts: { rooms: 1, equipment: 1, photo_files: 0 },
        missing_photos: [],
      };
      const dir = await mkdtemp(join(tmpdir(), "rhizel-older-"));
      const file = join(dir, "old.tar.gz");
      await writeFile(
        file,
        await writeTarGz([
          { name: "rhizel-backup.json", data: JSON.stringify(manifest) },
          { name: "data.json", data: JSON.stringify({ tables }) },
        ]),
      );
      await seedSecrets(t, ht);
      await withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));
      expect(await currentMigration(t.db)).toBe(LATEST);
      for (const table of ["location", "equipment"]) {
        const rows = (await t.db.execute(sql.raw(`SELECT aliases FROM ${table}`))) as unknown as {
          aliases: string[];
        }[];
        expect(rows, table).toEqual([{ aliases: [] }]);
      }
      // The restored tool-less Rhizel takes a tool, its rule and its photo owner right away.
      const pen = await ht.tool(loc);
      await ht.ok(
        "POST",
        "/api/care/rules",
        { scope_type: "equipment", scope_id: pen.id, kind: "clean", every_days: 7 },
        201,
      );
    } finally {
      await t.close();
    }
  });
});
