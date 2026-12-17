import { readdir } from "node:fs/promises";
import type { GalleryPhoto, Photo } from "@rhizel/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scopeTimeline } from "../src/care/timeline.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, room, tool, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const jpeg = () =>
  sharp({ create: { width: 320, height: 240, channels: 3, background: "#3a7" } })
    .jpeg()
    .toBuffer();

/** multipart/form-data by hand, as photos.test.ts does. */
async function upload(owner_type: string, owner_id: string, caption?: string) {
  const boundary = `----rhizel${Math.random().toString(16).slice(2)}`;
  const fields = { owner_type, owner_id, ...(caption ? { caption } : {}) };
  const parts: Buffer[] = Object.entries(fields).map(([k, v]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
  );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    await jpeg(),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return t.app.inject({
    method: "POST",
    url: "/api/photos",
    headers: { cookie: t.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(parts),
  });
}
const list = (owner_type: string, owner_id: string) =>
  ok("GET", `/api/photos?owner_type=${owner_type}&owner_id=${owner_id}`) as Promise<Photo[]>;

describe("photos on equipment and vessels", () => {
  it("uploading a photo for equipment stores it and returns it in the list", async () => {
    const e = await tool();
    const res = await upload("equipment", e.id, "New tip");
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ owner_type: "equipment", owner_id: e.id, caption: "New tip" });
    expect((await list("equipment", e.id)).map((p) => p.id)).toEqual([res.json().id]);
  });

  it("uploading a photo for an unknown equipment id returns 404 or 400 and stores nothing", async () => {
    const res = await upload("equipment", "00000000-0000-4000-8000-000000000000");
    expect([400, 404]).toContain(res.statusCode);
    expect(await list("equipment", "00000000-0000-4000-8000-000000000000")).toEqual([]);
  });

  it("captions and deleting a photo on equipment work", async () => {
    const e = await tool();
    const p = (await upload("equipment", e.id)).json() as Photo;
    expect(((await ok("PATCH", `/api/photos/${p.id}`, { caption: "Cap" })) as Photo).caption).toBe("Cap");
    await t.app.inject({ method: "DELETE", url: `/api/photos/${p.id}`, headers: { cookie: t.cookie } });
    expect(await list("equipment", e.id)).toEqual([]);
  });

  it("deleting a photo removes its file", async () => {
    const e = await tool();
    const p = (await upload("equipment", e.id)).json() as Photo;
    const files = async () => (await readdir(t.photoDir, { recursive: true })).filter((f) => f.includes(p.id));
    expect(await files()).toHaveLength(2);
    await t.app.inject({ method: "DELETE", url: `/api/photos/${p.id}`, headers: { cookie: t.cookie } });
    expect(await files()).toHaveLength(0);
  });

  it("a vessel photo uploads and lists", async () => {
    const v = await vessel(await room());
    const res = await upload("vessel", v.id);
    expect(res.statusCode, res.body).toBe(201);
    expect((await list("vessel", v.id)).map((p) => p.id)).toEqual([res.json().id]);
  });

  it("equipment photos stay out of the gallery", async () => {
    const e = await tool();
    const v = await vessel(await room());
    await upload("equipment", e.id);
    const vp = (await upload("vessel", v.id)).json() as Photo;
    const g = (await ok("GET", "/api/gallery?limit=100")) as { photos?: GalleryPhoto[] } | GalleryPhoto[];
    const photos = Array.isArray(g) ? g : (g.photos ?? []);
    expect(photos.some((p) => p.owner_type === "equipment" || p.owner_id === e.id)).toBe(false);
    expect(photos.some((p) => p.id === vp.id)).toBe(true);
    const owners = (await ok("GET", "/api/gallery/owners")) as { id: string }[] | Record<string, unknown>;
    expect(JSON.stringify(owners)).not.toContain(e.id);
  });

  it("a photo owner_type equipment shows in the equipment care timeline", async () => {
    const e = await tool();
    const p = (await upload("equipment", e.id, "Probe tip")).json() as Photo;
    await ok("POST", "/api/maintenance", { scope_type: "equipment", scope_id: e.id, kind: "clean" }, 201);
    const events = await scopeTimeline(t.db, "equipment", e.id, "UTC");
    expect(events.map((x) => x.kind).sort()).toEqual(["maintenance", "photo"]);
    expect(events.find((x) => x.kind === "photo")?.data).toMatchObject({ photo_id: p.id, owner_type: "equipment" });
  });
});
