import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { journalEntry, photo, plant, plantStage } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let plantId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  const res = await api("POST", "/api/plants", { name: "Pepper", species_id: "capsicum-annuum", origin: "bought" });
  plantId = res.json().id;
});
afterAll(async () => {
  await t?.close();
});

function api(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown, cookie = t.cookie) {
  return t.app.inject({
    method,
    url,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

/** multipart/form-data body by hand, so the test controls every byte. */
function multipart(fields: Record<string, string>, file?: { name: string; type: string; data: Buffer }) {
  const boundary = `----hydro${Math.random().toString(16).slice(2)}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
      ),
    );
    parts.push(file.data, Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

function upload(data: Buffer, type = "image/jpeg", fields: Record<string, string> = {}) {
  const body = multipart({ owner_type: "plant", owner_id: plantId, ...fields }, { name: "photo", type, data });
  return t.app.inject({
    method: "POST",
    url: "/api/photos",
    headers: { cookie: t.cookie, ...body.headers },
    payload: body.payload,
  });
}

async function uploadOk(data: Buffer, type = "image/jpeg", fields: Record<string, string> = {}) {
  const res = await upload(data, type, fields);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

async function fetchImage(url: string) {
  const res = await api("GET", url);
  expect(res.statusCode).toBe(200);
  expect(res.headers["content-type"]).toBe("image/jpeg");
  return res.rawPayload;
}

const rotatedJpeg = () =>
  sharp({ create: { width: 600, height: 400, channels: 3, background: "#3a7" } })
    .jpeg()
    .withExif({
      IFD0: { Make: "TestPhone" },
      IFD2: { DateTimeOriginal: "2026:06:01 10:20:30", OffsetTimeOriginal: "+02:00" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 28/1 40/1", GPSLongitudeRef: "W", GPSLongitude: "0/1 0/1 5/1" },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();

describe("photos", () => {
  it("applies EXIF orientation", async () => {
    const input = await rotatedJpeg();
    const meta = await sharp(input).metadata();
    expect(meta).toMatchObject({ width: 600, height: 400, orientation: 6 });

    const p = await uploadOk(input, "image/jpeg", { caption: "First fruit" });
    expect(p).toMatchObject({
      owner_type: "plant",
      owner_id: plantId,
      width: 400,
      height: 600,
      caption: "First fruit",
      moved_from: null,
    });
    expect(p.taken_at).toBe("2026-06-01T08:20:30.000Z");
    const full = await sharp(await fetchImage(p.full_url)).metadata();
    expect(full).toMatchObject({ format: "jpeg", width: 400, height: 600 });
    expect(full.exif).toBeUndefined();
    expect(full.orientation).toBeUndefined();
  });

  it("converts HEIC and strips metadata", async () => {
    const heic = await readFile(new URL("./fixtures/phone.heic", import.meta.url));
    const p = await uploadOk(heic, "image/heic");
    const full = await sharp(await fetchImage(p.full_url)).metadata();
    expect(full.format).toBe("jpeg");
    expect(full.exif).toBeUndefined();
    expect(full.height).toBeGreaterThan(full.width!);
    expect(p).toMatchObject({ width: 480, height: 640 });
  });

  it("keeps the long edge within 2048 px and makes a 400 px thumb", async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#123" } })
      .png()
      .toBuffer();
    const p = await uploadOk(big, "image/png");
    expect(p).toMatchObject({ width: 2048, height: 1536 });
    const thumb = await sharp(await fetchImage(p.thumb_url)).metadata();
    expect(thumb).toMatchObject({ width: 400, height: 300 });
    const res = await api("GET", p.thumb_url);
    expect(res.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
  });

  it("doesn't enlarge small photos", async () => {
    const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#fff" } })
      .webp()
      .toBuffer();
    expect(await uploadOk(small, "image/webp")).toMatchObject({ width: 300, height: 200 });
  });

  it("rejects a file that isn't an image", async () => {
    const res = await upload(Buffer.from("hello, not a photo"), "image/jpeg");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("That file isn't a photo we can read");
  });

  it("rejects a file over 25 MB with a 400", async () => {
    const res = await upload(Buffer.alloc(25 * 1024 * 1024 + 10, 1), "image/jpeg");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Photos can be at most 25 MB");
  });

  it("rejects an unknown owner", async () => {
    const body = multipart(
      { owner_type: "plant", owner_id: crypto.randomUUID() },
      { name: "x.jpg", type: "image/jpeg", data: await rotatedJpeg() },
    );
    const res = await t.app.inject({
      method: "POST",
      url: "/api/photos",
      headers: { cookie: t.cookie, ...body.headers },
      payload: body.payload,
    });
    expect(res.statusCode).toBe(400);
    const noFile = multipart({ owner_type: "plant", owner_id: plantId });
    expect(
      (
        await t.app.inject({
          method: "POST",
          url: "/api/photos",
          headers: { cookie: t.cookie, ...noFile.headers },
          payload: noFile.payload,
        })
      ).statusCode,
    ).toBe(400);
  });

  it("lists newest first and edits captions", async () => {
    const list = (await api("GET", `/api/photos?owner_type=plant&owner_id=${plantId}`)).json();
    const times = list.map((p: { taken_at: string }) => p.taken_at);
    expect([...times].sort().reverse()).toEqual(times);
    const res = await api("PATCH", `/api/photos/${list[0].id}`, { caption: "Renamed" });
    expect(res.json().caption).toBe("Renamed");
  });

  it("the plant shows its latest photo", async () => {
    const plant = (await api("GET", `/api/plants/${plantId}`)).json();
    expect(plant.photo_thumb).toMatch(/^\/api\/photos\/.+\/thumb$/);
  });

  it("deleting a photo removes its files", async () => {
    const p = await uploadOk(await rotatedJpeg());
    const files = async () => (await readdir(t.photoDir, { recursive: true })).filter((f) => f.includes(p.id));
    expect(await files()).toHaveLength(2);
    expect((await api("DELETE", `/api/photos/${p.id}`)).statusCode).toBe(204);
    expect(await files()).toHaveLength(0);
    expect((await api("GET", p.full_url)).statusCode).toBe(404);
    // no temp files left behind either
    expect((await readdir(t.photoDir, { recursive: true })).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    expect(join(t.photoDir)).toBeTruthy();
  });

  it("deleting a journal entry hides it and keeps its photos for undo", async () => {
    const j = (await api("POST", `/api/plants/${plantId}/journal`, { text: "Flowers" })).json();
    const p = await uploadOk(await rotatedJpeg(), "image/jpeg", { owner_type: "journal", owner_id: j.id });
    const timelineIds = async () =>
      (await api("GET", `/api/plants/${plantId}/timeline`)).json().map((e: { id: string }) => e.id);
    expect((await api("DELETE", `/api/plants/${plantId}/journal/${j.id}`)).statusCode).toBe(204);
    expect(await timelineIds()).not.toContain(`journal:${j.id}`);
    expect(await timelineIds()).not.toContain(`photo:${p.id}`);
    expect((await api("DELETE", `/api/plants/${plantId}/journal/${j.id}`)).statusCode).toBe(404);
    expect((await api("PATCH", `/api/plants/${plantId}/journal/${j.id}`, { text: "x" })).statusCode).toBe(404);
    expect(
      (await upload(await rotatedJpeg(), "image/jpeg", { owner_type: "journal", owner_id: j.id })).statusCode,
    ).not.toBe(201);
    expect((await readdir(t.photoDir, { recursive: true })).filter((f) => f.includes(p.id))).toHaveLength(2);

    expect((await api("POST", `/api/plants/${plantId}/journal/${j.id}/restore`)).statusCode).toBe(204);
    const tl = (await api("GET", `/api/plants/${plantId}/timeline`)).json();
    const restored = tl.find((e: { id: string }) => e.id === `journal:${j.id}`);
    expect(restored.data.text).toBe("Flowers");
    expect(await timelineIds()).toContain(`photo:${p.id}`);
    // Restoring an entry that isn't deleted is a 404.
    expect((await api("POST", `/api/plants/${plantId}/journal/${j.id}/restore`)).statusCode).toBe(404);
  });

  it("purges entries deleted before the cutoff, with their photo files", async () => {
    const old = (await api("POST", `/api/plants/${plantId}/journal`, { text: "Old" })).json();
    const fresh = (await api("POST", `/api/plants/${plantId}/journal`, { text: "Fresh" })).json();
    const p = await uploadOk(await rotatedJpeg(), "image/jpeg", { owner_type: "journal", owner_id: old.id });
    const q = await uploadOk(await rotatedJpeg(), "image/jpeg", { owner_type: "journal", owner_id: fresh.id });
    expect((await api("DELETE", `/api/plants/${plantId}/journal/${old.id}`)).statusCode).toBe(204);
    await t.db
      .update(journalEntry)
      .set({ deletedAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(journalEntry.id, old.id));
    expect((await api("DELETE", `/api/plants/${plantId}/journal/${fresh.id}`)).statusCode).toBe(204);
    const files = async (id: string) => (await readdir(t.photoDir, { recursive: true })).filter((f) => f.includes(id));
    expect(await files(p.id)).toEqual([]);
    expect(await files(q.id)).toHaveLength(2);
    expect((await api("POST", `/api/plants/${plantId}/journal/${old.id}/restore`)).statusCode).toBe(404);
    expect((await api("POST", `/api/plants/${plantId}/journal/${fresh.id}/restore`)).statusCode).toBe(204);
  });

  it("photos need a session", async () => {
    const [p] = (await api("GET", `/api/photos?owner_type=plant&owner_id=${plantId}`)).json();
    expect((await t.app.inject({ method: "GET", url: p.thumb_url })).statusCode).toBe(401);
  });

  it("refuses a photo for a plant that is removed while it is being added, as a missing owner", async () => {
    const made = await api("POST", "/api/plants", { name: "Going", species_id: "capsicum-annuum", origin: "bought" });
    const id: string = made.json().id;
    const data = await rotatedJpeg();
    let sent: ReturnType<typeof upload> | undefined;
    await t.db.transaction(async (tx) => {
      await tx.select().from(plant).where(eq(plant.id, id)).for("update");
      await tx.delete(plantStage).where(eq(plantStage.plantId, id));
      await tx.delete(plant).where(eq(plant.id, id));
      const body = multipart({ owner_type: "plant", owner_id: id }, { name: "photo", type: "image/jpeg", data });
      sent = t.app.inject({
        method: "POST",
        url: "/api/photos",
        headers: { cookie: t.cookie, ...body.headers },
        payload: body.payload,
      });
      await new Promise((r) => setTimeout(r, 400)); // the upload waits on the plant row
    });
    const res = await sent!;
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.message).toBe("That photo's owner doesn't exist");
    expect(await t.db.select().from(photo).where(eq(photo.ownerId, id))).toEqual([]);
  });
});
