import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BackupStatus, LastBackup } from "@rhizel/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { backupToFolder } from "../src/backup/folder.js";
import { isEmpty } from "../src/backup/restore.js";
import { addPhoto, readTarGz } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const h = careApi(() => t);
let dir: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rhizel-backups-"));
  t.app.config.backupDir = dir;
});
afterAll(async () => {
  await t?.close();
});

const at = (iso: string) => new Date(iso);
const run = (when: Date) => withActor(USER, () => backupToFolder(t.db, t.app.config, t.app.backupLock, "now", when));
const files = async () => (await readdir(dir)).sort();

describe("backup folder", () => {
  it("a fresh Rhizel with only built-in species is empty", async () => {
    expect(await isEmpty(t.db)).toBe(true);
    const status: BackupStatus = await h.ok("GET", "/api/backups");
    expect(status).toMatchObject({ dir, time: "03:30", keep: 14, last: null, running: false, files: [], empty: true });
  });

  it("writes a named backup and remembers the result", async () => {
    const r = await run(at("2026-11-25T03:30:00Z"));
    expect(r).toMatchObject({ ok: true, file: "rhizel-20261125-0330.tar.gz", bytes: expect.any(Number) });
    expect(await files()).toEqual(["rhizel-20261125-0330.tar.gz"]);
    const status: BackupStatus = await h.ok("GET", "/api/backups");
    expect(status.last).toEqual(r);
    expect(status.files).toEqual([
      { name: "rhizel-20261125-0330.tar.gz", bytes: r.bytes, created_at: expect.any(String) },
    ]);
  });

  it("keeps the newest N of its own files and nothing else is touched", async () => {
    await h.ok("PATCH", "/api/settings", { backup_keep: 2 });
    await writeFile(join(dir, "notes.txt"), "mine");
    await writeFile(join(dir, ".rhizel-20261101-0330.tar.gz.tmp"), "left by a crash");
    for (const d of ["2026-11-21", "2026-11-22", "2026-11-23"]) await run(at(`${d}T03:30:00Z`));
    expect(await files()).toEqual(["notes.txt", "rhizel-20261122-0330.tar.gz", "rhizel-20261123-0330.tar.gz"]);
    await h.ok("PATCH", "/api/settings", { backup_keep: 14 });
  });

  it("clears uploads a restart left behind, once they're an hour old", async () => {
    await writeFile(join(dir, ".upload-old.tar.gz"), "x");
    await writeFile(join(dir, ".upload-new.tar.gz"), "x");
    const hourAgo = new Date(Date.now() - 61 * 60_000);
    await utimes(join(dir, ".upload-old.tar.gz"), hourAgo, hourAgo);
    await run(at("2026-11-25T03:30:00Z"));
    expect(await files()).toEqual([".upload-new.tar.gz", "rhizel-20261125-0330.tar.gz"]);
  });

  it("a missing folder fails with a plain reason and creates nothing", async () => {
    await rm(dir, { recursive: true });
    const r = await run(at("2026-11-25T03:30:00Z"));
    expect(r).toEqual({
      at: "2026-11-25T03:30:00.000Z",
      ok: false,
      error: `The backup folder ${dir} doesn't exist. Mount a volume there.`,
    });
    await expect(readdir(dir)).rejects.toThrow();
    expect(((await h.ok("GET", "/api/backups")) as BackupStatus).last).toEqual(r);
  });

  it("back up now works once at a time", async () => {
    const [a, b] = await Promise.all([h.api("POST", "/api/backups"), h.api("POST", "/api/backups")]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const ok = (a.statusCode === 200 ? a : b).json() as LastBackup;
    expect(ok.ok).toBe(true);
  });

  it("downloads a fresh backup or one from the folder", async () => {
    const res = await h.api("GET", "/api/backup");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="rhizel-\d{8}-\d{4}\.tar\.gz"/);
    const entries = await readTarGz(res.rawPayload);
    expect(entries[0]!.name).toBe("rhizel-backup.json");

    const made = await run(at("2026-11-25T03:30:00Z"));
    const got = await h.api("GET", `/api/backups/${made.file}`);
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.length).toBe(made.bytes);
  });

  it("only serves its own backup names", async () => {
    await writeFile(join(dir, "notes.txt"), "mine");
    expect((await h.api("GET", "/api/backups/notes.txt")).statusCode).toBe(404);
    expect((await h.api("GET", "/api/backups/..%2Fetc%2Fpasswd")).statusCode).toBe(404);
    expect((await h.api("GET", "/api/backups/rhizel-20200101-0000.tar.gz")).statusCode).toBe(404);
  });

  it("a cancelled download frees the lock", async () => {
    const p = await addPhoto(t, (await h.plant(null, { name: "Big" })).id, "big");
    await writeFile(join(t.photoDir, p.file), randomBytes(8 * 1024 * 1024));
    const address = await t.app.listen({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((resolve, reject) => {
      const req = request(`${address}/api/backup`, { headers: { cookie: t.cookie } }, (res) => {
        res.once("data", () => {
          expect(t.app.backupLock.busy()).toBe("backup");
          req.destroy();
          resolve();
        });
      });
      req.on("error", reject);
      req.end();
    });
    await expect.poll(() => t.app.backupLock.busy(), { timeout: 3000 }).toBe(null);
  });

  it("data makes it non-empty", async () => {
    await h.room();
    expect(await isEmpty(t.db)).toBe(false);
  });
});
