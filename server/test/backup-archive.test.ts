import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { BackupManifestSchema } from "@rhizel/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeBackup } from "../src/backup/archive.js";
import { BACKUP_TABLES } from "../src/backup/data.js";
import { currentMigration, migrationJournal } from "../src/db/migrate.js";
import { addPhoto, readTarGz, seedSecrets, sink } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const h = careApi(() => t);
let plantId: string;
let secrets: string[];
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  const sys = await h.tote(await h.room());
  plantId = (await h.plant({ type: "site", id: sys.sites[0]!.id }, { name: "Habanero" })).id;
  const entry = await h.ok("POST", `/api/plants/${plantId}/journal`, { text: "Gone soon" }, 201);
  await h.ok("DELETE", `/api/plants/${plantId}/journal/${entry.id}`, undefined, 204);
  await addPhoto(t, plantId, "a");
  ({ secrets } = await seedSecrets(t, h));
});
afterAll(() => t?.close());

const backup = async () => {
  const out = sink();
  const manifest = await writeBackup(t.db, t.app.config, out.stream);
  return { manifest, entries: await readTarGz(out.bytes()), raw: gunzipSync(out.bytes()).toString("latin1") };
};

describe("backup archive", () => {
  it("knows the newest applied migration", async () => {
    expect(await currentMigration(t.db)).toBe(migrationJournal().length - 1);
  });

  it("holds the manifest, the data and the photos, in that order", async () => {
    const { manifest, entries } = await backup();
    expect(entries.map((e) => e.name)).toEqual([
      "rhizel-backup.json",
      "data.json",
      "photos/2026/11/a.jpg",
      "photos/2026/11/a.thumb.jpg",
    ]);
    const parsed = BackupManifestSchema.parse(JSON.parse(entries[0]!.data.toString()));
    expect(parsed).toEqual(manifest);
    expect(manifest).toMatchObject({
      app: "rhizel",
      format: 1,
      version: "dev",
      migration: migrationJournal().length - 1,
      missing_photos: [],
    });
    expect(manifest.counts).toMatchObject({ plants: 1, photos: 1, photo_files: 2 });
    expect(entries[2]!.data.toString()).toBe("full a");
  });

  it("keeps soft-deleted journal entries and every backed-up table", async () => {
    const { entries } = await backup();
    const data = JSON.parse(entries[1]!.data.toString());
    expect(Object.keys(data.tables)).toEqual(Object.keys(BACKUP_TABLES));
    expect(data.tables.journal.some((r: { deleted_at: string | null }) => r.deleted_at !== null)).toBe(true);
  });

  it("carries the grower's settings and nothing secret", async () => {
    const { entries, raw } = await backup();
    const data = JSON.parse(entries[1]!.data.toString());
    expect(data.tables.settings.map((r: { key: string }) => r.key)).not.toContain("vapid");
    for (const s of secrets) expect(raw).not.toContain(s);
    expect(Object.keys(data.tables)).not.toContain("access_key");
  });

  it("a photo file gone from disk is listed, not fatal", async () => {
    const p = await addPhoto(t, plantId, "b");
    await unlink(join(t.photoDir, p.file));
    const { manifest, entries } = await backup();
    expect(manifest.missing_photos).toEqual(["2026/11/b.jpg"]);
    expect(entries.map((e) => e.name)).toContain("photos/2026/11/b.thumb.jpg");
  });
});
