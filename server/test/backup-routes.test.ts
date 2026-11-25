import { readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import type { BackupManifest, RestoreReport } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { backupToFolder } from "../src/backup/folder.js";
import { activity } from "../src/db/schema.js";
import { addPhoto } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let src: TestApp;
let dst: TestApp;
const a = careApi(() => src);
const b = careApi(() => dst);
let file: string;
let bytes: Buffer;
beforeAll(async () => {
  src = await makeTestApp({ species: true });
  dst = await makeTestApp({ species: true });
  const sys = await a.tote(await a.room());
  const p = await a.plant({ type: "site", id: sys.sites[0]!.id }, { name: "Habanero" });
  await addPhoto(src, p.id, "h");
  const r = await withActor(USER, () => backupToFolder(src.db, src.app.config, src.app.backupLock, "now"));
  file = r.file!;
  bytes = await readFile(join(src.app.config.backupDir, file));
});
afterAll(async () => {
  await src?.close();
  await dst?.close();
});

/** multipart/form-data with one file field. */
function multipart(data: Buffer, field = "backup") {
  const boundary = `----rhizel${Math.random().toString(16).slice(2)}`;
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="b.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
const upload = (t: TestApp, data: Buffer) => {
  const m = multipart(data);
  return t.app.inject({
    method: "POST",
    url: "/api/restore/preview",
    payload: m.payload,
    headers: { ...m.headers, cookie: t.cookie },
  });
};
const temps = async (t: TestApp) => (await readdir(t.app.config.backupDir)).filter((f) => f.startsWith(".upload-"));

describe("restore routes", () => {
  it("refuses a name that isn't one of the folder's backups", async () => {
    expect((await b.api("POST", "/api/restore/preview", { file: "../etc/passwd" })).statusCode).toBe(400);
    expect((await b.api("POST", "/api/restore", { file: "rhizel-20200101-0000.tar.gz" })).statusCode).toBe(404);
  });

  it("a garbled upload is a plain 400", async () => {
    const m = multipart(bytes);
    const res = await dst.app.inject({
      method: "POST",
      url: "/api/restore/preview",
      payload: m.payload,
      headers: { "content-type": "multipart/form-data; boundary=----other", cookie: dst.cookie },
    });
    expect(res.statusCode).toBe(400);
    expect(await temps(dst)).toEqual([]);
  });

  it("an upload over the cap is 413 and leaves nothing behind", async () => {
    const cap = dst.app.config.restoreMaxBytes;
    dst.app.config.restoreMaxBytes = 100;
    try {
      const res = await (async () => {
        const m = multipart(bytes);
        return dst.app.inject({
          method: "POST",
          url: "/api/restore/preview",
          payload: m.payload,
          headers: { ...m.headers, cookie: dst.cookie },
        });
      })();
      expect(res.statusCode).toBe(413);
      expect(res.json().error.code).toBe("too_large");
    } finally {
      dst.app.config.restoreMaxBytes = cap;
    }
    expect(await temps(dst)).toEqual([]);
  });

  it("an upload cut off half-way leaves nothing behind and the lock free", async () => {
    const address = await dst.app.listen({ port: 0, host: "127.0.0.1" });
    const m = multipart(bytes);
    await new Promise<void>((resolve) => {
      const req = request(`${address}/api/restore/preview`, {
        method: "POST",
        headers: { ...m.headers, cookie: dst.cookie, "content-length": String(m.payload.length) },
      });
      req.on("error", () => resolve());
      req.write(m.payload.subarray(0, Math.floor(m.payload.length / 2)));
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 200);
    });
    await expect.poll(() => temps(dst), { timeout: 3000 }).toEqual([]);
    expect(dst.app.backupLock.busy()).toBe(null);
  });

  it("without a usable backup folder uploads wait in the photos folder, and old ones are swept", async () => {
    const folder = dst.app.config.backupDir;
    dst.app.config.backupDir = "/nonexistent-backups";
    try {
      const stale = join(dst.photoDir, ".upload-stale.tar.gz");
      await writeFile(stale, "x");
      const hourAgo = new Date(Date.now() - 61 * 60_000);
      await utimes(stale, hourAgo, hourAgo);
      const res = await upload(dst, Buffer.from("not a backup"));
      expect(res.statusCode).toBe(400);
      expect((await readdir(dst.photoDir)).filter((f) => f.startsWith(".upload-"))).toEqual([]);
    } finally {
      dst.app.config.backupDir = folder;
    }
  });

  it("writes wait while a restore runs; reads don't", async () => {
    let release!: () => void;
    const holding = dst.app.backupLock.run("restore", () => new Promise<void>((r) => (release = r)));
    try {
      const w = await b.api("POST", "/api/locations", { name: "Mid-restore" });
      expect(w.statusCode).toBe(503);
      expect(w.json().error).toEqual({ code: "busy", message: "Restoring a backup, try again in a minute" });
      expect((await b.api("GET", "/api/plants")).statusCode).toBe(200);
      const mcp = await dst.app.inject({ method: "POST", url: "/mcp", payload: {} });
      expect(mcp.statusCode).toBe(503);
    } finally {
      release();
      await holding;
    }
  });

  it("preview shows what's inside, restore brings it in and is logged", async () => {
    const res = await upload(dst, bytes);
    expect(res.statusCode).toBe(200);
    const { manifest, upload: id } = res.json() as { manifest: BackupManifest; upload: string };
    expect(manifest.counts.plants).toBe(1);
    expect(await temps(dst)).toHaveLength(1);

    const report: RestoreReport = await b.ok("POST", "/api/restore", { upload: id });
    expect(report.counts.plants).toBe(1);
    expect(report.set_up_again).toEqual(["channels", "push", "heartbeat", "keys"]);
    expect(await temps(dst)).toEqual([]);
    expect((await b.ok("GET", "/api/plants")).map((p: { name: string }) => p.name)).toEqual(["Habanero"]);
    expect(await dst.db.select().from(activity).where(eq(activity.action, "backup.restore"))).toHaveLength(1);
  });

  it("a Rhizel with data refuses the preview", async () => {
    const res = await upload(dst, bytes);
    expect(res.statusCode).toBe(409);
    expect(await temps(dst)).toEqual([]);
  });

  it("restores one of the folder's own backups by name", async () => {
    const fresh = await makeTestApp({ species: true });
    try {
      await rm(fresh.app.config.backupDir, { recursive: true });
      fresh.app.config.backupDir = src.app.config.backupDir;
      const f = careApi(() => fresh);
      expect((await f.ok("POST", "/api/restore/preview", { file })).manifest.counts.plants).toBe(1);
      expect((await f.ok("POST", "/api/restore", { file })).counts.plants).toBe(1);
    } finally {
      await fresh.close();
    }
  });
});
