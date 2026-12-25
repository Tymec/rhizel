import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays, todayIn } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { BACKUP_TABLES, collectData } from "../src/backup/data.js";
import { readBackup, restoreBackup } from "../src/backup/restore.js";
import { createOneOffTask } from "../src/care/tasks.js";
import { migrationJournal } from "../src/db/migrate.js";
import {
  activity,
  alert,
  camera,
  cameraStill,
  extLogin,
  extSample,
  extSample1h,
  feedback,
  setting,
} from "../src/db/schema.js";
import { addPhoto, readTarGz, seedSecrets, sink, writeTarGz } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { seedMeta, unitMeta } from "./nodeHelpers.js";

let src: TestApp;
let dst: TestApp;
const a = careApi(() => src);
const b = careApi(() => dst);
let work: string;
let archive: string;

/** POST that accepts any 2xx. */
const post = async (url: string, body: unknown) => {
  const r = await a.api("POST", url, body);
  if (r.statusCode >= 300) throw new Error(`${url}: ${r.statusCode} ${r.body}`);
  return r.json();
};

/** A Rhizel with a row in every backed-up table. */
async function seedEverything() {
  const loc = await a.room();
  await post("/api/racks", { location_id: loc, name: "Rack 1" });
  const sys = await a.tote(loc);
  // Sensors (M5a): a target of the grower's and an alert that cleared.
  await a.ok("PUT", `/api/systems/${sys.id}/targets`, { ph: { min: 5.6, max: 6.1 } });
  await src.db.insert(alert).values({
    scopeType: "system",
    scopeId: sys.id,
    kind: "out_of_range",
    metric: "air_c",
    severity: "warning",
    openedAt: new Date(Date.now() - 3600_000),
    closedAt: new Date(),
  });
  await post(`/api/systems/${sys.id}/leak-test`, { own_alarm: true });
  const vessel = await a.vessel(loc);
  const annuum = await post("/api/packets", { species_id: "capsicum-annuum", count_kind: "unknown" });
  const batch = await post("/api/seed-batches", { vessel_id: vessel.id, packet_id: annuum.id, sown_count: 6 });
  await post(`/api/seed-batches/${batch.id}/counts`, { sprouted: 4, alive: 4 });
  const batchNote = await post(`/api/seed-batches/${batch.id}/journal`, { text: "Lid off" });
  await addPhoto(src, batchNote.id, "lid", "journal");
  const packet = await post("/api/packets", {
    species_id: "capsicum-chinense",
    cultivar: "Habanada",
    packed_on: "2025-03-01",
    count_kind: "exact",
    count: 8,
  });
  await post("/api/seed-batches", { vessel_id: vessel.id, packet_id: packet.id, sown_count: 5 });
  await addPhoto(src, packet.id, "packet", "packet");
  const mother = await a.plant({ type: "site", id: sys.sites[0]!.id }, { name: "Mother" });
  const child = await a.plant(null, { name: "Cutting", origin: "cutting", parent_plant_id: mother.id });
  await post(`/api/plants/${mother.id}/stage`, { stage: "flowering" });
  // A stage set by mistake and undone: the entry carries its mark.
  await post(`/api/plants/${mother.id}/stage`, { stage: "fruiting" });
  const [fruiting] = (await a.ok("GET", "/api/activity?limit=1")).entries;
  await post(`/api/activity/${fruiting.id}/undo`, {});
  await post(`/api/plants/${mother.id}/recovery`, { action: "start" });
  await post(`/api/plants/${mother.id}/harvests`, { weight_g: 40 });
  const issue = await post(`/api/plants/${mother.id}/health-issues`, { kind: "pest", name: "Aphids", severity: "low" });
  await post(`/api/plants/${mother.id}/health-issues/${issue.id}/treatments`, { what: "Neem oil" });
  await post(`/api/plants/${mother.id}/health-scores`, { score: 4 });
  const note = await post(`/api/plants/${child.id}/journal`, { text: "Rooting" });
  // A note's photo: restored after its note (the plant reference guard checks the note is there).
  await addPhoto(src, note.id, "rooting", "journal");
  const gone = await post(`/api/plants/${child.id}/journal`, { text: "Oops" });
  await a.ok("DELETE", `/api/plants/${child.id}/journal/${gone.id}`, undefined, 204);
  await post("/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "top_up", data: { litres: 1.5 } });
  // A node template the node below uses.
  await a.ok(
    "POST",
    "/api/node-templates",
    {
      name: "Seed template",
      icon: "x",
      pot_type: "soil_pot",
      ports: { a: "moisture", b: "none" },
      trigger: { mode: "now" },
      button: "watered",
      report_s: 10_800,
      light: null,
    },
    201,
  );
  // A node attached to the system, with a config, an event, a raw value and an hourly average.
  await seedMeta(src, unitMeta("rz-unit-5eed01"));
  await src.db.execute(sql`INSERT INTO binding (node_id, entity_id, target_type, target_id, role)
    VALUES ('rz-unit-5eed01', 'ph', 'system', ${sys.id}, 'ph')`);
  await src.db.execute(sql`INSERT INTO calibration (node_id, entity_id, time, points, slope_pct, offset_mv)
    VALUES ('rz-unit-5eed01', 'ph', now() - interval '1 day', '[{"ref":4.01,"raw":175.2},{"ref":7,"raw":-1.8}]'::jsonb, 97.4, -1.8)`);
  await src.db.execute(sql`INSERT INTO safety_test (node_id, entity_id, time, result, note)
    VALUES ('rz-unit-5eed01', 'leak_tray_1', now() - interval '1 day', 'passed', 'monthly check')`);
  await src.db.execute(sql`INSERT INTO node_config (node_id, rev, desired, desired_at)
    VALUES ('rz-unit-5eed01', 1794650000, '{"rev":1794650000}', now())`);
  await src.db.execute(sql`INSERT INTO node_event (time, node_id, type) VALUES (now(), 'rz-unit-5eed01', 'boot')`);
  await src.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value)
    VALUES (now() - interval '1 hour', 'rz-unit-5eed01', 'ph', 6.1)`);
  await src.db.execute(sql`INSERT INTO sample_1h (bucket, node_id, entity_id, avg, min, max, n)
    VALUES (now() - interval '40 days', 'rz-unit-5eed01', 'ph', 6, 5.9, 6.1, 60)`);
  await post("/api/readings", { scope_type: "system", scope_id: sys.id, ph: 3 });
  await post("/api/care/rules", {
    scope_type: "system",
    scope_id: sys.id,
    kind: "custom",
    every_days: 3,
    text: "Check tubing",
  });
  const moved = await addPhoto(src, mother.id, "mother");
  // A photo moved back to its batch by undo graduation keeps the plant's name.
  await src.db.execute(sql`UPDATE photo SET moved_from = 'Pepper 1' WHERE id = ${moved.id}`);
  await src.db.execute(sql`
    INSERT INTO species SELECT (jsonb_populate_record(NULL::species,
      to_jsonb(s) || '{"id":"my-pepper","source":"user"}'::jsonb)).* FROM species s WHERE id = 'capsicum-annuum'`);
  // Not grown for food: the flag lives in the species document and must come back with it.
  await src.db.execute(sql`UPDATE species SET data = data || '{"harvest":false}' WHERE id = 'my-pepper'`);
  await src.db.execute(
    sql`UPDATE species SET edited_at = now(), data = data || '{"notes":"mine"}' WHERE id = 'lactuca-sativa'`,
  );
  await post("/api/wishes", { species_text: "Passion fruit", form: "seeds" });
  const wish = await post("/api/wishes", { species_id: "capsicum-annuum", cultivar: "Big Jim", form: "seeds" });
  await post(`/api/wishes/${wish.id}/got`, { packet_id: packet.id });
  const guideRow = await post("/api/guides", {
    title: "Big Jim basics",
    body: "If it wilts → water it",
    covers: { type: "species", id: "my-pepper" },
  });
  await addPhoto(src, guideRow.id, "guide", "guide");
  await src.db.insert(feedback).values({
    category: "broken",
    note: "A shortcut here",
    context: {
      route: "/plants",
      app_version: "0.9.0",
      viewport: { w: 390, h: 844 },
      dpr: 2,
      theme: { resolved: "light", appearance: "system" },
      user_agent: "test",
      console: [],
    },
  });
  // Gear: a product with a container, used on a care log; equipment serving the system.
  await addPhoto(src, "rz-unit-5eed01", "wiring", "node");
  const nutrient = await post("/api/products", {
    name: "Grow A",
    product_role: "nutrient",
    unit: "ml",
    size: 1000,
    dose_per_l: 2,
  });
  await addPhoto(src, nutrient.id, "label", "product");
  await post("/api/maintenance", {
    scope_type: "system",
    scope_id: sys.id,
    kind: "reservoir_change",
    data: { litres: 10 },
    uses: [{ product_id: nutrient.id, amount: 20 }],
  });
  await post(`/api/plants/${mother.id}/health-issues/${issue.id}/treatments`, {
    what: "Grow A foliar",
    uses: [{ product_id: nutrient.id, amount: 5 }],
  });
  await post("/api/equipment", {
    location_id: loc,
    kind: "light",
    name: "Grow light",
    watts: 100,
    hours_per_day: 16,
    serves: [{ type: "system", id: sys.id }],
  });
  // Areas (MZ): a shelf holding a system and a vessel; a whole-room fan; a light on the shelf with a beside tag.
  const shelf = await post("/api/areas", { location_id: loc, name: "Top shelf", kind: "shelf" });
  await a.tote(loc, { area_id: shelf.id, name: "Shelf tote" });
  const shelfTray = await a.vessel(loc, { area_id: shelf.id, name: "Shelf tray" });
  await post("/api/equipment", { location_id: loc, kind: "fan", name: "Room fan", whole_room: true });
  await post("/api/equipment", {
    location_id: loc,
    kind: "light",
    name: "Shelf light",
    watts: 40,
    hours_per_day: 12,
    serves: [{ type: "area", id: shelf.id }],
    beside: [{ type: "vessel", id: shelfTray.id }],
  });
  // Gear data (MZ): a dimmed light with times and measured watts, a fan speed, a heater with a probe reading, lux.
  const dimmed = await post("/api/equipment", {
    location_id: loc,
    kind: "light",
    name: "Dimmed light",
    watts: 200,
    level: 20,
    on_at: "06:00",
    off_at: "22:00",
    measured_watts: 41,
    serves: [{ type: "system", id: sys.id }],
  });
  await post("/api/equipment", { location_id: loc, kind: "fan", name: "Speed fan", watts: 20, level: 3, level_max: 4 });
  const heater = await post("/api/equipment", { location_id: loc, kind: "heater", name: "Heat mat", setpoint_c: 27 });
  await post("/api/env-readings", { target_type: "equipment", target_id: heater.id, metric: "probe_c", value: 25.5 });
  await post("/api/env-readings", { target_type: "plant", target_id: mother.id, metric: "lux", value: 23000 });
  await a.ok("PATCH", `/api/equipment/${dimmed.id}`, { level: 30 });
  // Upkeep (MZ slice 3): a hand tool with a rule, a log entry, a one-off reminder and a photo.
  // Its connection straight in the table: there is no camera to try it with here.
  const cam = await post("/api/equipment", {
    location_id: loc,
    kind: "camera",
    name: "Shelf camera",
    whole_room: true,
  });
  await src.db.insert(camera).values({
    equipmentId: cam.id,
    url: "http://192.0.2.20/snap.jpg",
    loginKind: "password",
    username: "viewer",
    secret: "cam-secret",
    timelapse: true,
    inBackups: true,
  });
  const still = "stills/2026/06/0b0e8a52-7a55-4c1c-9f0e-5a3c1d2e4f60.jpg";
  await mkdir(join(src.photoDir, "stills/2026/06"), { recursive: true });
  await writeFile(join(src.photoDir, still), "a still");
  await src.db.insert(cameraStill).values({
    id: "0b0e8a52-7a55-4c1c-9f0e-5a3c1d2e4f60",
    equipmentId: cam.id,
    hourAt: new Date("2026-06-01T10:00:00Z"),
    takenAt: new Date("2026-06-01T10:01:00Z"),
    file: still,
    width: 1280,
    height: 720,
    bytes: 7,
  });
  const pen = await a.tool(loc);
  await a.ok(
    "POST",
    "/api/care/rules",
    { scope_type: "equipment", scope_id: pen.id, kind: "clean", every_days: 30 },
    201,
  );
  await post("/api/maintenance", { scope_type: "equipment", scope_id: pen.id, kind: "calibrate", note: "Two point" });
  await withActor(USER, () =>
    createOneOffTask(src.db, { scope_type: "equipment", scope_id: pen.id, kind: "check", due: "2026-12-30" }),
  );
  await addPhoto(src, pen.id, "pen", "equipment");
  // External devices (MQ): a broker login (no password kept), a device with a light and a watts reading, and values.
  await src.db.insert(extLogin).values({ name: "Bridge", username: "ext-bridge", prefixes: ["zigbee2mqtt"] });
  const device = await post("/api/external/devices", {
    name: "Desk plug",
    topic: "zigbee2mqtt/desk_plug",
    readings: [
      { path: "illuminance", metric: "lux", target_type: "plant", target_id: mother.id },
      { path: "power", metric: "watts", target_type: "equipment", target_id: heater.id },
    ],
  });
  const lux = device.readings.find((r: { metric: string }) => r.metric === "lux");
  await src.db.insert(extSample).values({
    time: new Date(Date.now() - 3_600_000),
    mappingId: lux.id,
    targetType: "plant",
    targetId: mother.id,
    metric: "lux",
    value: 12000,
  });
  await src.db.insert(extSample1h).values({
    bucket: new Date("2026-11-01T10:00:00Z"),
    mappingId: lux.id,
    targetType: "plant",
    targetId: mother.id,
    metric: "lux",
    avg: 11000,
    min: 9000,
    max: 13000,
    n: 12,
  });
  // Other names: one list on every table that has them.
  await src.db.execute(sql`
    DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'aliases'
      LOOP EXECUTE format('UPDATE %I SET aliases = ARRAY[''alpha'', ''beta'']', r.table_name); END LOOP;
    END $$`);
  // Costs: a split line, a line linked to the product (and to a container), a receipt, prices, a harvest value, a done batch.
  const purchase = await post("/api/purchases", {
    bought_on: "2026-11-20",
    shop: "Garden centre",
    lines: [
      {
        what: "Pots",
        amount_minor: 5400,
        split: {
          mode: "even",
          targets: [
            { type: "plant", id: mother.id },
            { type: "plant", id: child.id },
          ],
        },
      },
      { what: "Grow A", amount_minor: 8900, link: { type: "product", id: nutrient.id } },
    ],
  });
  await post(`/api/products/${nutrient.id}/containers`, { purchase_line_id: purchase.lines[1].id });
  await addPhoto(src, purchase.id, "receipt", "purchase");
  await post("/api/energy-prices", { from_on: "2026-10-01", per_kwh: 1.1 });
  await post("/api/species/capsicum-annuum/prices", { from_on: "2026-10-01", per_kg: 40 });
  const harvested = await post(`/api/plants/${mother.id}/harvests`, { weight_g: 20 });
  await a.ok("PATCH", `/api/plants/${mother.id}/harvests/${harvested.id}`, { value_minor: 1200 });
  await a.ok("PATCH", `/api/seed-batches/${batch.id}`, { status: "done" });
  await a.ok("PATCH", "/api/settings", {
    timezone: "Europe/Warsaw",
    digest_time: "09:15",
    backup_keep: 7,
    light_display: "both",
    camera_storage_mb: 2048,
    camera_storage_full: "delete_oldest",
  });
  await a.ok("PATCH", "/api/settings", { extras: { costs: true, supplies: false } });
  await a.ok("PUT", "/api/away", { until: addDays(todayIn("Europe/Warsaw"), 5) });
  await src.db
    .insert(setting)
    .values({ key: "welcome_done", value: true })
    .onConflictDoUpdate({ target: setting.key, set: { value: true } });
}

beforeAll(async () => {
  src = await makeTestApp({ species: true });
  dst = await makeTestApp({ species: true });
  work = await mkdtemp(join(tmpdir(), "rhizel-restore-"));
  await seedEverything();
  await seedSecrets(src, a);
  archive = join(work, "full.tar.gz");
  const out = sink();
  await writeBackup(src.db, src.app.config, out.stream);
  await writeFile(archive, out.bytes());
}, 60_000);
afterAll(async () => {
  await src?.close();
  await dst?.close();
});

const restore = (t: TestApp, file: string) =>
  withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));

/** Rewrites one table of the full archive's data. */
async function variant(name: string, edit: (data: { tables: Record<string, Record<string, unknown>[]> }) => void) {
  const entries = await readTarGz(await readFile(archive));
  const data = JSON.parse(entries[1]!.data.toString());
  edit(data);
  entries[1]!.data = Buffer.from(JSON.stringify(data));
  const file = join(work, name);
  await writeFile(file, await writeTarGz(entries.map((e) => ({ name: e.name, data: e.data }))));
  return file;
}

const snapshot = async (t: TestApp) => {
  const data = await collectData(t.db);
  for (const rows of Object.values(data))
    rows.sort((x, y) => String(x.id ?? x.key).localeCompare(String(y.id ?? y.key)));
  return data;
};
const photoFiles = async (dir: string) =>
  (await readdir(dir, { recursive: true })).filter((f) => f.endsWith(".jpg")).sort();

describe("restore", () => {
  it("the seed fills every backed-up table", async () => {
    const data = await collectData(src.db);
    for (const name of Object.keys(BACKUP_TABLES)) expect([name, data[name]!.length > 0]).toEqual([name, true]);
  });

  it("the seed has a tool with a rule, a log, a task and a photo, and other names on thirteen tables", async () => {
    const data = await collectData(src.db);
    const pen = data.equipment!.find((r) => r.name === "pH pen")!;
    for (const [table, col] of [
      ["care_rules", "scope_id"],
      ["maintenance", "scope_id"],
      ["tasks", "scope_id"],
      ["photos", "owner_id"],
    ] as const)
      expect(
        data[table]!.some((r) => r[col] === pen.id),
        table,
      ).toBe(true);
    expect(data.photos!.find((r) => r.owner_id === pen.id)).toMatchObject({ owner_type: "equipment" });
    const cols = (await src.db.execute(
      sql`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'aliases'`,
    )) as unknown as { table_name: string }[];
    expect(cols).toHaveLength(13);
    // Every one of the thirteen is in the backup, with its list.
    const backed = Object.entries(data).filter(([, rows]) => rows.some((r) => "aliases" in r));
    expect(backed.length).toBe(13);
    for (const [name, rows] of backed)
      expect([name, rows.every((r) => r.aliases?.toString() === "alpha,beta")]).toEqual([name, true]);
  });

  it("refuses a file that isn't a backup, and a damaged one", async () => {
    const notTar = join(work, "nope.tar.gz");
    await writeFile(notTar, "hello");
    await expect(restore(dst, notTar)).rejects.toThrow("This isn't a Rhizel backup.");
    const half = join(work, "half.tar.gz");
    const full = await readFile(archive);
    await writeFile(half, full.subarray(0, Math.floor(full.length / 2)));
    await expect(restore(dst, half)).rejects.toThrow("The backup file is damaged or incomplete.");
  });

  it("refuses a backup from a newer Rhizel", async () => {
    const entries = await readTarGz(await readFile(archive));
    const m = JSON.parse(entries[0]!.data.toString());
    const file = join(work, "newer.tar.gz");
    await writeFile(
      file,
      await writeTarGz([
        { name: "rhizel-backup.json", data: JSON.stringify({ ...m, migration: 999, version: "0.4.0" }) },
        ...entries.slice(1).map((e) => ({ name: e.name, data: e.data })),
      ]),
    );
    await expect(restore(dst, file)).rejects.toThrow(
      "This backup was made by a newer Rhizel (0.4.0). Update this one first.",
    );
  });

  it("refuses paths that leave the photos folder and links", async () => {
    const entries = await readTarGz(await readFile(archive));
    for (const bad of [
      { name: "photos/../../escape.jpg", data: "x" },
      { name: "/etc/escape.jpg", data: "x" },
      { name: "photos/link.jpg", type: "symlink" as const, linkname: "/etc/passwd" },
    ]) {
      const file = join(work, "evil.tar.gz");
      await writeFile(file, await writeTarGz([...entries.map((e) => ({ name: e.name, data: e.data })), bad]));
      await expect(restore(dst, file)).rejects.toThrow("This isn't a Rhizel backup.");
    }
    expect(await photoFiles(dst.photoDir)).toEqual([]);
    expect((await readdir(join(work, ".."))).filter((f) => f === "escape.jpg")).toEqual([]);
  });

  it("a row that fails leaves the Rhizel as it was", async () => {
    const before = await snapshot(dst);
    const file = await variant("bad-row.tar.gz", (d) => {
      d.tables.tasks!.push({ ...d.tables.tasks![0], id: "00000000-0000-4000-8000-000000000001", source: "nonsense" });
    });
    await expect(restore(dst, file)).rejects.toThrow("The backup has a row this Rhizel can't take (tasks).");
    expect(await snapshot(dst)).toEqual(before);
    expect(await photoFiles(dst.photoDir)).toEqual([]);
    expect((await readdir(dst.photoDir)).filter((f) => f.startsWith(".restore"))).toEqual([]);
  });

  it("refuses photo rows whose files would leave the photos folder", async () => {
    const before = await snapshot(dst);
    for (const bad of ["../../escape.jpg", "/etc/passwd", "a/../../b.jpg"]) {
      const file = await variant("bad-photo.tar.gz", (d) => {
        d.tables.photos![0]!.file = bad;
      });
      await expect(restore(dst, file)).rejects.toThrow("This isn't a Rhizel backup.");
    }
    expect(await snapshot(dst)).toEqual(before);
  });

  it("refuses a product without a container and a use on another product's container", async () => {
    const before = await snapshot(dst);
    const noContainer = await variant("bad-product.tar.gz", (d) => {
      d.tables.product_containers = [];
      d.tables.product_uses = [];
    });
    await expect(restore(dst, noContainer)).rejects.toThrow("This isn't a Rhizel backup.");
    const crossed = await variant("bad-use.tar.gz", (d) => {
      const other = { ...d.tables.products![0]!, id: "44444444-4444-4444-8444-444444444444", name: "Other" };
      d.tables.products!.push(other);
      d.tables.product_containers!.push({
        ...d.tables.product_containers![0]!,
        id: "55555555-5555-4555-8555-555555555555",
        product_id: other.id,
      });
      d.tables.product_uses![0]!.container_id = "55555555-5555-4555-8555-555555555555";
    });
    await expect(restore(dst, crossed)).rejects.toThrow("This isn't a Rhizel backup.");
    expect(await snapshot(dst)).toEqual(before);
  });

  it("refuses data whose tables aren't lists", async () => {
    const file = await variant("not-a-list.tar.gz", (d) => {
      (d.tables as Record<string, unknown>).plants = "lots";
    });
    await expect(restore(dst, file)).rejects.toThrow("This isn't a Rhizel backup.");
  });

  it("brings back care guides and their photos", async () => {
    const fresh = await makeTestApp({ species: true });
    try {
      await restore(fresh, archive);
      const data = await collectData(fresh.db);
      expect(data.guides).toEqual((await collectData(src.db)).guides);
      expect(data.guides).toHaveLength(1);
      expect(data.photos!.filter((p) => p.owner_type === "guide")).toHaveLength(1);
    } finally {
      await fresh.close();
    }
  });

  it("a backup from before care guides restores with none", async () => {
    const old = await makeTestApp({ species: true });
    try {
      const file = await variant("no-guides.tar.gz", (d) => {
        delete (d.tables as Record<string, unknown>).guides;
        d.tables.photos = d.tables.photos!.filter((p) => p.owner_type !== "guide");
      });
      await restore(old, file);
      expect((await collectData(old.db)).guides).toEqual([]);
    } finally {
      await old.close();
    }
  });

  it("a backup without a wishes key restores with no wishes", async () => {
    const old = await makeTestApp({ species: true });
    try {
      const file = await variant("no-wishes.tar.gz", (d) => {
        delete (d.tables as Record<string, unknown>).wishes;
      });
      await restore(old, file);
      const data = await collectData(old.db);
      expect(data.wishes).toEqual([]);
      expect(data.plants!.length).toBeGreaterThan(0);
    } finally {
      await old.close();
    }
  });

  it("a data part too big to read at once is refused plainly", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "rhizel-cap-"));
    await expect(readBackup(archive, scratch, { maxDataBytes: 100 })).rejects.toThrow(
      "The backup's data is bigger than this Rhizel can read at once.",
    );
  });

  it("a disk problem while unpacking says so, instead of blaming the file", async () => {
    const locked = await mkdtemp(join(tmpdir(), "rhizel-locked-"));
    await chmod(locked, 0o500);
    try {
      await expect(readBackup(archive, locked)).rejects.toThrow(/couldn't be unpacked here/);
    } finally {
      await chmod(locked, 0o700);
    }
  });

  it("clears scratch folders a crashed restore left", async () => {
    await mkdir(join(dst.photoDir, ".restore-crashed"), { recursive: true });
    await writeFile(join(dst.photoDir, ".restore-crashed", "big.jpg"), "x");
    const notTar = join(work, "nope2.tar.gz");
    await writeFile(notTar, "hello");
    await expect(restore(dst, notTar)).rejects.toThrow();
    expect((await readdir(dst.photoDir)).filter((f) => f.startsWith(".restore"))).toEqual([]);
  });

  it("brings back every row and photo, keeps this Rhizel's own channels, keys and push keys", async () => {
    const { secrets: _ } = await seedSecrets(dst, b);
    const localVapid = (await dst.db.select().from(setting)).find((r) => r.key === "vapid")!.value;
    // This Rhizel once had the same data (deleted since): its add-only log still has some of the backup's entries.
    const [old] = await src.db.select().from(activity).limit(1);
    await dst.db.insert(activity).values(old!);
    // One of them was undone after this Rhizel's copy, one was undone here only.
    const undone = (await src.db.select().from(activity)).find((r) => r.undoneBy)!;
    const hereOnly = randomUUID();
    const [plain] = (await src.db.select().from(activity)).filter((r) => r.id !== old!.id && !r.undoneBy);
    await dst.db.insert(activity).values([
      { ...undone, undoneBy: null },
      { ...plain!, undoneBy: hereOnly },
    ]);
    // Node values in Timescale hypertables (with their policies) are dropped and made again by the restore.
    await dst.db.execute(sql`INSERT INTO node (id, role) VALUES ('rz-unit-a1b2c3', 'unit')`);
    await dst.db.execute(
      sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES (now(), 'rz-unit-a1b2c3', 'ph', 6.1)`,
    );
    const report = await restore(dst, archive);
    const hyper = (await dst.db.execute(
      sql`SELECT count(*)::int AS n FROM timescaledb_information.jobs WHERE hypertable_name = 'sample'`,
    )) as unknown as { n: number }[];
    expect(hyper[0]?.n).toBe(2); // retention + compression, once each

    const want = await snapshot(src);
    const got = await snapshot(dst);
    // The Extras switches and the welcome guide's flag travel with the backup.
    const kept = async (x: TestApp, key: string) =>
      (await x.db.select().from(setting).where(eq(setting.key, key)))[0]?.value;
    expect(await kept(dst, "extras")).toMatchObject({ costs: true, supplies: false });
    expect(await kept(dst, "welcome_done")).toBe(true);
    expect(await kept(dst, "light_display")).toBe("both");
    expect(await kept(dst, "camera_storage_mb")).toBe(2048);
    expect(await kept(dst, "camera_storage_full")).toBe("delete_oldest");
    // Gear data: levels, times, measured watts, set point, probe and lux readings (with their lights) and periods.
    const light = got.equipment!.find((r) => r.name === "Dimmed light")!;
    expect(light).toMatchObject({
      level: 30,
      level_max: 100,
      on_at: "06:00:00",
      off_at: "22:00:00",
      measured_watts: 41,
      measured_level: 20,
    });
    expect(got.equipment!.find((r) => r.name === "Heat mat")).toMatchObject({ setpoint_c: 27 });
    expect(got.env_readings!.map((r) => r.metric).sort()).toEqual(["lux", "probe_c"]);
    const lights = (got.env_readings!.find((r) => r.metric === "lux")!.data as { lights: { level: number | null }[] })
      .lights;
    expect(lights.some((l) => l.level === 20)).toBe(true);
    expect(got.equipment_periods!.some((r) => r.used_watts != null)).toBe(true);
    // The costs columns on older tables: seeded in the source, and kept by the restore.
    for (const [rows, col, value] of [
      [want, "seed_batch.done_at", undefined],
      [got, "seed_batch.done_at", undefined],
      [want, "harvest.value_minor", 1200],
      [got, "harvest.value_minor", 1200],
    ] as const) {
      const [table, column] = col.split(".") as [string, string];
      const set = rows[table === "seed_batch" ? "seed_batches" : "harvests"]!.filter((r) => r[column] != null);
      expect(set.length, col).toBeGreaterThan(0);
      if (value !== undefined) expect(set.map((r) => r[column])).toContain(value);
    }
    for (const name of Object.keys(BACKUP_TABLES)) {
      if (name === "activity") {
        const ids = new Set(got.activity!.map((r) => r.id));
        expect(want.activity!.filter((r) => !ids.has(r.id))).toEqual([]);
        const mark = (id: string) => got.activity!.find((r) => r.id === id)!.undone_by;
        expect(mark(undone.id)).toBe(undone.undoneBy);
        expect(mark(plain!.id)).toBe(hereOnly);
      } else if (name === "samples_hourly" || name === "ext_samples_hourly") {
        // The restore rolls the raw values up again, which can add hours the source hadn't rolled up yet.
        for (const row of want[name]!) expect(got[name]).toContainEqual(row);
      } else expect([name, got[name]]).toEqual([name, want[name]]);
    }
    const [pepper] = (await dst.db.execute(
      sql`SELECT data->'harvest' AS harvest FROM species WHERE id = 'my-pepper'`,
    )) as unknown as { harvest: unknown }[];
    expect(pepper?.harvest).toBe(false);
    expect(got.photos!.filter((r) => r.moved_from === "Pepper 1")).toHaveLength(1);
    // The tool's upkeep and its photo, and the other names, came back.
    const pen = got.equipment!.find((r) => r.name === "pH pen")!;
    expect(got.care_rules!.filter((r) => r.scope_id === pen.id).map((r) => r.kind)).toEqual(["clean"]);
    expect(got.maintenance!.filter((r) => r.scope_id === pen.id).map((r) => r.kind)).toEqual(["calibrate"]);
    expect(got.tasks!.filter((r) => r.scope_id === pen.id).map((r) => r.kind)).toEqual(["check"]);
    expect(got.photos!.filter((r) => r.owner_id === pen.id).map((r) => r.owner_type)).toEqual(["equipment"]);
    expect(pen.aliases).toEqual(["alpha", "beta"]);
    const grow = got.products!.find((r) => r.name === "Grow A")!;
    expect(got.photos!.filter((r) => r.owner_id === "rz-unit-5eed01").map((r) => r.owner_type)).toEqual(["node"]);
    expect(got.photos!.filter((r) => r.owner_id === grow.id).map((r) => r.owner_type)).toEqual(["product"]);
    expect(got.species!.every((r) => r.aliases?.toString() === "alpha,beta")).toBe(true);
    expect(await photoFiles(dst.photoDir)).toEqual(await photoFiles(src.photoDir));
    for (const f of await photoFiles(src.photoDir))
      expect(await readFile(join(dst.photoDir, f))).toEqual(await readFile(join(src.photoDir, f)));

    expect((await dst.db.select().from(setting)).find((r) => r.key === "vapid")!.value).toEqual(localVapid);
    expect((await b.ok("GET", "/api/notify")).targets).toHaveLength(1);
    expect(report.counts.plants).toBe(2);
    // This Rhizel already has its channel, push, heartbeat and key; the node needs a password on a new broker.
    expect(report.set_up_again).toEqual(["node_logins"]);
    expect(report.from.migration).toBe(migrationJournal().length - 1);
  });

  it("refuses a Rhizel that already has data", async () => {
    await expect(restore(dst, archive)).rejects.toThrow(
      "This Rhizel already has data. Restoring works on an empty Rhizel.",
    );
  });
});
