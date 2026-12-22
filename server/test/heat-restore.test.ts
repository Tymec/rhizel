import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays, type BatchHeatView, HEAT_SINCE_KEY, todayIn } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { setting, species, task } from "../src/db/schema.js";
import { sink, writeTarGz } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { heatApi } from "./heatHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { oldBatch } from "./packetHelpers.js";

let src: TestApp;
let dst: TestApp;
let old: TestApp;
const a = careApi(() => src);
const { heater, tray } = heatApi(a);
beforeAll(async () => {
  src = await makeTestApp({ species: true });
  dst = await makeTestApp({ species: true });
  old = await makeTestApp({ species: true });
});
afterAll(async () => {
  await src?.close();
  await dst?.close();
  await old?.close();
});

const restore = async (t: TestApp, data: Buffer) => {
  const file = join(await mkdtemp(join(tmpdir(), "rhizel-heat-")), "backup.tar.gz");
  await writeFile(file, data);
  await withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));
};
const since = async (t: TestApp) =>
  (await t.db.select().from(setting).where(eq(setting.key, HEAT_SINCE_KEY)))[0]?.value as string;
const heatOf = async (t: TestApp, id: string) =>
  ((await careApi(() => t).ok("GET", `/api/seed-batches/${id}/heat`)) as BatchHeatView).heat;

describe("heat in export and backup", () => {
  it("the day heat is recorded since goes along, so a restored batch keeps its answer", async () => {
    const started = `${addDays(todayIn("UTC"), -40)}T00:00:00Z`;
    await src.db.update(setting).set({ value: started }).where(eq(setting.key, HEAT_SINCE_KEY));
    const room = await a.room();
    const v = await a.vessel(room);
    await heater(room, [tray(v.id)]);
    const cold = await a.vessel(room);
    const sown = { species_id: "solanum-lycopersicum", sown_count: 10, sown_at: todayIn("UTC") };
    const warm = await oldBatch(src, { vessel_id: v.id, ...sown });
    const plain = await oldBatch(src, { vessel_id: cold.id, ...sown, sown_at: addDays(todayIn("UTC"), -10) });

    // An open "Take off heat" on the tray, tied to its batch.
    await a.ok("POST", `/api/seed-batches/${warm}/counts`, { sprouted: 9, alive: 9 });
    const heatTasks = async (t: TestApp) => t.db.select().from(task).where(eq(task.source, "heat"));
    expect(await heatTasks(src)).toMatchObject([{ batchId: warm, state: "open" }]);

    const settings = (await a.ok("GET", "/api/export.json")).tables.settings;
    expect(settings).toContainEqual({ key: HEAT_SINCE_KEY, value: started });

    const out = sink();
    await writeBackup(src.db, src.app.config, out.stream);
    await restore(dst, out.bytes());
    expect(await since(dst)).toBe(started);
    expect((await heatOf(dst, warm)).class).toBe("on_heat");
    expect((await heatOf(dst, plain)).class).toBe("no_heat");
    expect(await heatTasks(dst)).toEqual(await heatTasks(src));
  });

  it("a backup from before heat was recorded reads not known, never no heat", async () => {
    const room = "11111111-1111-4111-8111-111111111111";
    const vessel = "22222222-2222-4222-8222-222222222222";
    const batch = "33333333-3333-4333-8333-333333333333";
    const created_at = "2026-10-01T10:00:00.000Z";
    // The app restored into has recorded heat for long: the older backup's batches still have no record.
    await old.db.update(setting).set({ value: "2026-01-01T00:00:00Z" }).where(eq(setting.key, HEAT_SINCE_KEY));
    const [tomato] = await old.db.select().from(species).where(eq(species.id, "solanum-lycopersicum"));
    const tables = {
      species: [{ id: tomato!.id, source: tomato!.source, data: tomato!.data, created_at }],
      rooms: [{ id: room, name: "Old room", sort: 0, notes: null, created_at }],
      vessels: [{ id: vessel, location_id: room, name: "Old tray", kind: "cube_tray", medium: "rockwool", created_at }],
      seed_batches: [
        {
          id: batch,
          vessel_id: vessel,
          species_id: "solanum-lycopersicum",
          sown_at: "2026-10-01",
          sown_count: 10,
          created_at,
        },
      ],
      settings: [],
    };
    const manifest = {
      app: "rhizel",
      format: 1,
      version: "0.7.0",
      commit: null,
      migration: 36,
      created_at: "2026-12-10T10:00:00.000Z",
      counts: { rooms: 1, vessels: 1, seed_batches: 1, photo_files: 0 },
      missing_photos: [],
    };
    await restore(
      old,
      await writeTarGz([
        { name: "rhizel-backup.json", data: JSON.stringify(manifest) },
        { name: "data.json", data: JSON.stringify({ tables }) },
      ]),
    );
    expect((await since(old)).slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    expect((await heatOf(old, batch)).class).toBe("not_known");
  });
});
