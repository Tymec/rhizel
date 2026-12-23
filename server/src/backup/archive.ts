import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { BackupManifest } from "@rhizel/shared";
import * as tar from "tar-stream";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { currentMigration } from "../db/migrate.js";
import { collectData } from "./data.js";

export const MANIFEST_ENTRY = "rhizel-backup.json";
export const DATA_ENTRY = "data.json";
export const PHOTOS_PREFIX = "photos/";

const addEntry = (pack: tar.Pack, name: string, body: string) =>
  new Promise<void>((resolve, reject) => pack.entry({ name }, body, (err) => (err ? reject(err) : resolve())));

const addFile = (pack: tar.Pack, name: string, path: string, size: number) =>
  new Promise<void>((resolve, reject) => {
    const entry = pack.entry({ name, size }, (err) => (err ? reject(err) : resolve()));
    const src = createReadStream(path);
    src.on("error", (err) => entry.destroy(err));
    // A torn-down pack (cancelled download) errors the entry; pipe() doesn't listen for that.
    entry.on("error", (err) => {
      src.destroy();
      reject(err);
    });
    src.pipe(entry);
  });

/**
 * Streams a backup to `out` (gzipped tar): the manifest, the data, then every photo file. A photo file missing from
 * disk is listed in the manifest and skipped. Resolves with the manifest once `out` has everything.
 */
export async function writeBackup(db: Db, config: Config, out: Writable, now = clockNow()): Promise<BackupManifest> {
  const migration = await currentMigration(db);
  const tables = await collectData(db);

  const files = [
    ...(tables.photos ?? []).flatMap((r) => [r.file as string, r.thumb as string]),
    ...(tables.feedback ?? []).flatMap((r) => [r.image, r.thumb].filter((f): f is string => typeof f === "string")),
    ...(tables.camera_stills ?? []).map((r) => r.file as string),
  ];
  const present: { file: string; size: number }[] = [];
  const missing: string[] = [];
  for (const file of files) {
    const st = await stat(join(config.photoDir, file)).catch(() => null);
    if (st?.isFile()) present.push({ file, size: st.size });
    else missing.push(file);
  }

  const counts: Record<string, number> = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  counts.photo_files = present.length;
  const manifest: BackupManifest = {
    app: "rhizel",
    format: 1,
    version: config.build.version,
    commit: config.build.commit,
    migration,
    created_at: now.toISOString(),
    counts,
    missing_photos: missing,
  };

  const pack = tar.pack();
  const done = pipeline(pack, createGzip(), out);
  // Awaited below; until then a failed `out` (a cancelled download) must not count as unhandled.
  done.catch(() => {});
  try {
    await addEntry(pack, MANIFEST_ENTRY, JSON.stringify(manifest));
    await addEntry(pack, DATA_ENTRY, JSON.stringify({ tables }));
    for (const { file, size } of present) await addFile(pack, PHOTOS_PREFIX + file, join(config.photoDir, file), size);
    pack.finalize();
  } catch (err) {
    pack.destroy(err as Error);
  }
  await done;
  return manifest;
}
