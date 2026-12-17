import { createECDH, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import * as tar from "tar-stream";
import { accessKey, photo, pushDevice, setting } from "../src/db/schema.js";
import type { careApi } from "./careHelpers.js";
import type { TestApp } from "./helpers.js";

export type Entry = { name: string; type: string; data: Buffer };

/** Every entry of a .tar.gz, in order. */
export async function readTarGz(gz: Buffer): Promise<Entry[]> {
  const out: Entry[] = [];
  const extract = tar.extract();
  const done = new Promise<void>((resolve, reject) => {
    extract.on("entry", (header, stream, next) => {
      const chunks: Buffer[] = [];
      stream.on("data", (c) => {
        chunks.push(c as Buffer);
      });
      stream.on("end", () => {
        out.push({ name: header.name, type: header.type ?? "file", data: Buffer.concat(chunks) });
        next();
      });
      stream.resume();
    });
    extract.on("finish", resolve);
    extract.on("error", reject);
  });
  const src = new PassThrough();
  src.pipe(extract);
  src.end(gunzipSync(gz));
  await done;
  return out;
}

/** Collects a writable's bytes. */
export function sink(): { stream: PassThrough; bytes: () => Buffer } {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer) => chunks.push(c));
  return { stream, bytes: () => Buffer.concat(chunks) };
}

/** A photo row with real files on disk. */
export async function addPhoto(
  t: TestApp,
  ownerId: string,
  name: string,
  ownerType: "plant" | "packet" | "purchase" | "journal" | "equipment" = "plant",
) {
  const file = `2026/11/${name}.jpg`;
  const thumb = `2026/11/${name}.thumb.jpg`;
  for (const [f, body] of [
    [file, `full ${name}`],
    [thumb, `thumb ${name}`],
  ] as const) {
    await mkdir(dirname(join(t.photoDir, f)), { recursive: true });
    await writeFile(join(t.photoDir, f), body);
  }
  const [row] = await t.db.insert(photo).values({ ownerType, ownerId, takenAt: new Date(), file, thumb }).returning();
  return row!;
}

/** Channel URL, heartbeat URL, a push device, VAPID keys and an assistant key: none may reach a backup. */
export async function seedSecrets(t: TestApp, h: ReturnType<typeof careApi>) {
  t.app.config.appriseUrl = "http://apprise.example.test";
  await h.ok(
    "POST",
    "/api/notify/targets",
    { name: "Gotify", url: "gotifys://gotify.example.test/tok-secret", topics: ["*"], enabled: true },
    201,
  );
  await h.ok("PUT", "/api/notify/heartbeat", {
    enabled: true,
    url: "https://hc.example.test/ping-secret",
    every_min: 5,
  });
  await t.db.insert(pushDevice).values({
    endpoint: "https://push.example.test/sub-secret",
    p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  });
  await h.ok("GET", "/api/notify"); // makes the VAPID keys
  const key = await h.ok("POST", "/api/keys", { name: "Claude" }, 201);
  const [vapid] = await t.db.select().from(setting).where(eq(setting.key, "vapid"));
  const [keyRow] = await t.db.select().from(accessKey).where(eq(accessKey.id, key.id));
  return {
    secrets: [
      "tok-secret",
      "ping-secret",
      "sub-secret",
      (vapid!.value as { privateKey: string }).privateKey,
      key.token as string,
      keyRow!.hash,
    ],
  };
}

/** A .tar.gz from entries (to build broken or hand-made backups). */
export async function writeTarGz(
  entries: { name: string; data?: Buffer | string; type?: "file" | "symlink" | "directory"; linkname?: string }[],
): Promise<Buffer> {
  const { gzipSync } = await import("node:zlib");
  const pack = tar.pack();
  const chunks: Buffer[] = [];
  pack.on("data", (c) => {
    chunks.push(c as Buffer);
  });
  const ended = new Promise<void>((resolve) => pack.on("end", () => resolve()));
  for (const e of entries)
    await new Promise<void>((resolve, reject) => {
      const done = (err?: Error | null) => (err ? reject(err) : resolve());
      const header = { name: e.name, type: e.type ?? "file", linkname: e.linkname };
      if (e.type && e.type !== "file") pack.entry(header, done);
      else pack.entry(header, e.data ?? "", done);
    });
  pack.finalize();
  await ended;
  return gzipSync(Buffer.concat(chunks));
}
