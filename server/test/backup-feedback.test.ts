import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { isEmpty, restoreBackup } from "../src/backup/restore.js";
import { currentMigration, migrationJournal } from "../src/db/migrate.js";
import { feedback } from "../src/db/schema.js";
import { readTarGz, sink, writeTarGz } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/** Added to the migration this Rhizel reports, so a same-migration backup takes the replay path (an "older" one). */
const bump = vi.hoisted(() => ({ by: 0 }));
vi.mock("../src/db/migrate.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/db/migrate.js")>();
  const latest = real.migrationJournal().length - 1;
  return {
    ...real,
    currentMigration: async (db: Parameters<typeof real.currentMigration>[0]) =>
      (await real.currentMigration(db)) + bump.by,
    // Migrations past this build's last don't exist: nothing to apply.
    applyMigrations: (tx: Parameters<typeof real.applyMigrations>[0], from: number, to: number) =>
      real.applyMigrations(tx, from, Math.min(to, latest)),
  };
});

let src: TestApp;
let dst: TestApp;
let work: string;
beforeAll(async () => {
  src = await makeTestApp();
  dst = await makeTestApp();
  work = await mkdtemp(join(tmpdir(), "rhizel-backup-feedback-"));
  const res = await src.app.inject({
    method: "PATCH",
    url: "/api/settings",
    headers: { cookie: src.cookie },
    payload: { developer_mode: true },
  });
  expect(res.statusCode, res.body).toBe(200);
}, 60_000);
afterAll(async () => {
  await src?.close();
  await dst?.close();
  if (work) await rm(work, { recursive: true, force: true });
});

const context = {
  route: "/plants",
  app_version: "0.9.0",
  viewport: { w: 390, h: 844 },
  dpr: 2,
  theme: { resolved: "light", appearance: "system" },
  user_agent: "test",
  console: [],
};

async function create(withPicture: boolean) {
  const boundary = `----fb${Math.random().toString(16).slice(2)}`;
  const parts = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="data"\r\n\r\n${JSON.stringify({ category: "broken", note: "Nothing happens", context })}\r\n`,
    ),
  ];
  if (withPicture) {
    const png = await sharp({ create: { width: 390, height: 844, channels: 3, background: "#3a7" } })
      .png()
      .toBuffer();
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="s.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      png,
      Buffer.from("\r\n"),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const res = await src.app.inject({
    method: "POST",
    url: "/api/feedback",
    headers: { cookie: src.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(parts),
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

const backup = async (t: TestApp, name: string) => {
  const out = sink();
  const manifest = await writeBackup(t.db, t.app.config, out.stream);
  const file = join(work, name);
  await writeFile(file, out.bytes());
  return { file, manifest };
};
const restore = (t: TestApp, file: string) =>
  withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));

describe("feedback in backups", () => {
  let withPic: { id: string; image_url: string };
  let without: { id: string };
  let archive: string;

  it("round-trips feedback and its files", async () => {
    withPic = await create(true);
    without = await create(false);
    const original = await readFile(join(src.photoDir, "feedback", `${withPic.id}.png`));
    const made = await backup(src, "fb.tar.gz");
    archive = made.file;
    expect(made.manifest.counts.feedback).toBe(2);
    expect(made.manifest.counts.photo_files).toBe(2);
    expect(made.manifest.missing_photos).toEqual([]);

    await restore(dst, archive);
    const rows = await dst.db.select().from(feedback);
    expect(rows.map((r) => r.id).sort()).toEqual([withPic.id, without.id].sort());
    const res = await dst.app.inject({
      method: "GET",
      url: withPic.image_url,
      headers: { cookie: dst.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload).toEqual(original);
    expect(rows.find((r) => r.id === without.id)).toMatchObject({ image: null, thumb: null });
  }, 60_000);

  it("export.json includes feedback", async () => {
    const res = await src.app.inject({ method: "GET", url: "/api/export.json", headers: { cookie: src.cookie } });
    expect(res.json().tables.feedback).toHaveLength(2);
  });

  it("feedback alone doesn't block a restore", async () => {
    const fresh = await makeTestApp();
    try {
      await fresh.db
        .insert(feedback)
        .values({ category: "broken", note: "Only a note", context: context as typeof feedback.$inferInsert.context });
      expect(await isEmpty(fresh.db)).toBe(true);
      await careApi(() => fresh).room();
      expect(await isEmpty(fresh.db)).toBe(false);
    } finally {
      await fresh.close();
    }
  });

  it("a backup without a feedback table restores", async () => {
    const entries = await readTarGz(await readFile(archive));
    const dataEntry = entries.find((e) => e.name === "data.json")!;
    const data = JSON.parse(dataEntry.data.toString());
    delete data.tables.feedback;
    dataEntry.data = Buffer.from(JSON.stringify(data));
    const file = join(work, "no-feedback.tar.gz");
    await writeFile(file, await writeTarGz(entries.map((e) => ({ name: e.name, data: e.data }))));
    const fresh = await makeTestApp();
    try {
      await restore(fresh, file);
      expect(await fresh.db.select().from(feedback)).toHaveLength(0);
    } finally {
      await fresh.close();
    }
  }, 60_000);

  it("an older-migration backup keeps this Rhizel's own feedback and its files", async () => {
    const latest = migrationJournal().length - 1;
    const beforeFeedback = migrationJournal().findIndex((m) => m.tag.endsWith("_feedback")) - 1;
    expect(beforeFeedback).toBeGreaterThan(0);
    const manifest = {
      app: "rhizel",
      format: 1,
      version: "0.0.9",
      commit: null,
      migration: beforeFeedback,
      created_at: "2026-11-03T10:00:00.000Z",
      counts: { settings: 1, photo_files: 0 },
      missing_photos: [],
    };
    const file = join(work, "older.tar.gz");
    await writeFile(
      file,
      await writeTarGz([
        { name: "rhizel-backup.json", data: JSON.stringify(manifest) },
        { name: "data.json", data: JSON.stringify({ tables: { settings: [{ key: "digest_time", value: "06:45" }] } }) },
      ]),
    );
    const fresh = await makeTestApp();
    try {
      const [local] = await fresh.db
        .insert(feedback)
        .values({
          category: "broken",
          note: "Kept",
          context: context as typeof feedback.$inferInsert.context,
          image: "feedback/local.png",
          thumb: "feedback/local.thumb.webp",
        })
        .returning();
      await mkdir(join(fresh.photoDir, "feedback"), { recursive: true });
      await writeFile(join(fresh.photoDir, "feedback", "local.png"), "png");
      await restore(fresh, file);
      expect(await currentMigration(fresh.db)).toBe(latest);
      const rows = await fresh.db.select().from(feedback);
      expect(rows.map((r) => r.id)).toEqual([local!.id]);
      expect(rows[0]).toMatchObject({ note: "Kept", image: "feedback/local.png" });
      expect(await readFile(join(fresh.photoDir, "feedback", "local.png"), "utf8")).toBe("png");
    } finally {
      await fresh.close();
    }
  }, 60_000);

  /** A local feedback row with the backup's id for `withPic`, with its own screenshot files. */
  async function localClash(t: TestApp) {
    const [row] = await t.db
      .insert(feedback)
      .values({
        id: withPic.id,
        category: "looks",
        note: "Local copy",
        context: context as typeof feedback.$inferInsert.context,
        image: `feedback/${withPic.id}.png`,
        thumb: `feedback/${withPic.id}.thumb.webp`,
      })
      .returning();
    await mkdir(join(t.photoDir, "feedback"), { recursive: true });
    await writeFile(join(t.photoDir, "feedback", `${withPic.id}.png`), "local-png");
    await writeFile(join(t.photoDir, "feedback", `${withPic.id}.thumb.webp`), "local-thumb");
    return row!;
  }
  async function expectLocalKept(t: TestApp) {
    const rows = await t.db.select().from(feedback);
    expect(rows.map((r) => r.id).sort()).toEqual([withPic.id, without.id].sort());
    expect(rows.find((r) => r.id === withPic.id)).toMatchObject({ note: "Local copy", category: "looks" });
    expect(await readFile(join(t.photoDir, "feedback", `${withPic.id}.png`), "utf8")).toBe("local-png");
    expect(await readFile(join(t.photoDir, "feedback", `${withPic.id}.thumb.webp`), "utf8")).toBe("local-thumb");
  }

  it("a same-migration backup keeps the local feedback row and its files on an id clash", async () => {
    const fresh = await makeTestApp();
    try {
      await localClash(fresh);
      await restore(fresh, archive);
      await expectLocalKept(fresh);
    } finally {
      await fresh.close();
    }
  }, 60_000);

  it("an older-migration backup keeps the local feedback row and its files on an id clash", async () => {
    const fresh = await makeTestApp();
    try {
      await localClash(fresh);
      bump.by = 1;
      await restore(fresh, archive);
      bump.by = 0;
      await expectLocalKept(fresh);
    } finally {
      bump.by = 0;
      await fresh.close();
    }
  }, 60_000);

  it("a same-migration backup whose feedback id is already here keeps both sides", async () => {
    const entries = await readTarGz(await readFile(archive));
    const data = JSON.parse(entries.find((e) => e.name === "data.json")!.data.toString());
    const clash = data.tables.feedback.find((r: { id: string }) => r.id === without.id);
    const fresh = await makeTestApp();
    try {
      await fresh.db.insert(feedback).values({
        id: clash.id,
        category: "looks",
        note: "Local copy",
        context: context as typeof feedback.$inferInsert.context,
      });
      await restore(fresh, archive);
      const rows = await fresh.db.select().from(feedback);
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === clash.id)?.note).toBe("Local copy");
    } finally {
      await fresh.close();
    }
  }, 60_000);

  it("refuses a feedback path that leaves the folder or isn't the row's own screenshot", async () => {
    const other = "33333333-3333-4333-8333-333333333333";
    const cases: [col: "image" | "thumb", bad: (id: string) => string][] = [
      ["image", () => "../x.png"],
      ["image", () => "/etc/passwd"],
      ["image", () => "2026/11/a.jpg"],
      ["image", () => `feedback/${other}.png`],
      ["image", (id) => `feedback/${id}.thumb.webp`],
      ["image", (id) => `feedback/${id}.jpg`],
      ["thumb", () => "../x.png"],
      ["thumb", () => "/etc/passwd"],
      ["thumb", () => "2026/11/a.thumb.webp"],
      ["thumb", () => `feedback/${other}.thumb.webp`],
      ["thumb", (id) => `feedback/${id}.png`],
    ];
    const fresh = await makeTestApp();
    try {
      for (const [col, bad] of cases) {
        const entries = await readTarGz(await readFile(archive));
        const dataEntry = entries.find((e) => e.name === "data.json")!;
        const data = JSON.parse(dataEntry.data.toString());
        const row = data.tables.feedback[0];
        row[col] = bad(row.id);
        dataEntry.data = Buffer.from(JSON.stringify(data));
        const file = join(work, "bad-fb.tar.gz");
        await writeFile(file, await writeTarGz(entries.map((e) => ({ name: e.name, data: e.data }))));
        await expect(restore(fresh, file), `${col} = ${row[col]}`).rejects.toThrow("This isn't a Rhizel backup.");
      }
      expect(await fresh.db.select().from(feedback)).toHaveLength(0);
    } finally {
      await fresh.close();
    }
  }, 60_000);

  it("lists a missing feedback file", async () => {
    await rm(join(src.photoDir, "feedback", `${withPic.id}.png`));
    const { manifest } = await backup(src, "missing.tar.gz");
    expect(manifest.missing_photos).toEqual([`feedback/${withPic.id}.png`]);
    expect(manifest.counts.photo_files).toBe(1);
  });
});
