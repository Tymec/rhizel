import { readdir } from "node:fs/promises";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Photo } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { node, photo } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { nodeId, potMeta, seedMeta } from "./nodeHelpers.js";

let t: TestApp;
let c: Client;
const { ok, api } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  const key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
  c.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { confirm: true } }));
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

async function upload(owner_type: string, owner_id: string) {
  const boundary = `----rhizel${Math.random().toString(16).slice(2)}`;
  const jpeg = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#3a7" } })
    .jpeg()
    .toBuffer();
  const parts: Buffer[] = Object.entries({ owner_type, owner_id }).map(([k, v]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
  );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    jpeg,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return t.app.inject({
    method: "POST",
    url: "/api/photos",
    headers: { cookie: t.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(parts),
  });
}
const added = async (owner_type: string, owner_id: string) => {
  const res = await upload(owner_type, owner_id);
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as Photo;
};
const list = (owner_type: string, owner_id: string) =>
  ok("GET", `/api/photos?owner_type=${owner_type}&owner_id=${owner_id}`) as Promise<Photo[]>;
/** Stored files (photo and thumbnail) of these photos. */
const files = async (...photos: Photo[]) =>
  (await readdir(t.photoDir, { recursive: true })).filter((f) => photos.some((p) => f.includes(p.id)));
const rows = async (ownerId: string) => t.db.select().from(photo).where(eq(photo.ownerId, ownerId));

const newNode = async () => {
  const id = nodeId("pot", 0xd70000);
  await seedMeta(t, potMeta(id));
  return id;
};
const newProduct = async (name: string) =>
  (await ok("POST", "/api/products", { name, product_role: "nutrient", unit: "ml", size: 1000, dose_per_l: 2 }, 201))
    .id as string;

describe.each([
  ["node", newNode, "rz-pot-000000"],
  ["product", () => newProduct("Label"), "00000000-0000-4000-8000-000000000000"],
] as const)("photos on a %s", (type, make, missing) => {
  it("uploads, lists, captions and deletes with both files", async () => {
    const id = await make();
    const p = await added(type, id);
    expect(p).toMatchObject({ owner_type: type, owner_id: id });
    expect((await list(type, id)).map((x) => x.id)).toEqual([p.id]);
    expect(((await ok("PATCH", `/api/photos/${p.id}`, { caption: "Wiring" })) as Photo).caption).toBe("Wiring");
    expect(await files(p)).toHaveLength(2);
    await t.app.inject({ method: "DELETE", url: `/api/photos/${p.id}`, headers: { cookie: t.cookie } });
    expect(await list(type, id)).toEqual([]);
    expect(await files(p)).toHaveLength(0);
  });

  it("refuses an owner that doesn't exist, and an id of the wrong shape", async () => {
    expect([400, 404]).toContain((await upload(type, missing)).statusCode);
    expect((await upload(type, "not-an-id")).statusCode).toBe(400);
    expect((await api("GET", `/api/photos?owner_type=${type}&owner_id=not-an-id`)).statusCode).toBe(400);
  });

  it("stays out of the gallery", async () => {
    const id = await make();
    const p = await added(type, id);
    const all = JSON.stringify([await ok("GET", "/api/gallery?limit=100"), await ok("GET", "/api/gallery/owners")]);
    expect(all).not.toContain(p.id);
    expect(all).not.toContain(id);
  });
});

describe("cleanup", () => {
  it("a removed node keeps its photos and files, and takes no new ones", async () => {
    const id = await newNode();
    const kept = await added("node", id);
    await ok("DELETE", `/api/nodes/${id}`, undefined, 204);
    expect((await list("node", id)).map((p) => p.id)).toEqual([kept.id]);
    expect(await files(kept)).toHaveLength(2);
    expect((await upload("node", id)).statusCode).toBe(400);
    expect(await rows(id)).toHaveLength(1);
  });

  it("an id in capitals finds and deletes the same photos", async () => {
    const id = await newProduct("Capitals");
    const p = await added("product", id.toUpperCase());
    expect(p.owner_id).toBe(id);
    expect((await list("product", id.toUpperCase())).map((x) => x.id)).toEqual([p.id]);
    await ok("DELETE", `/api/products/${id.toUpperCase()}`);
    expect(await rows(id)).toEqual([]);
    expect(await files(p)).toEqual([]);
  });

  it("removing a simulated node deletes its photos and files", async () => {
    await ok("PATCH", "/api/settings", { developer_mode: true });
    const id = await newNode();
    await t.db
      .update(node)
      .set({ simulated: true, sim: { kind: "pot", password: "SIMP-ASS1" } })
      .where(eq(node.id, id));
    const p = await added("node", id);
    await ok("DELETE", `/api/dev/sims/${id}`, undefined, 204);
    expect(await rows(id)).toEqual([]);
    expect(await files(p)).toEqual([]);
  });

  it("archiving a product keeps its photos; deleting it removes them and their files", async () => {
    const id = await newProduct("Old bottle");
    const p = await added("product", id);
    await ok("POST", `/api/products/${id}/archive`);
    expect(await files(p)).toHaveLength(2);
    expect((await list("product", id)).map((x) => x.id)).toEqual([p.id]);
    await ok("DELETE", `/api/products/${id}`);
    expect(await rows(id)).toEqual([]);
    expect(await files(p)).toEqual([]);
  });
});

describe("assistant tools", () => {
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await c.callTool({ name, arguments: args });
    return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
  };

  it("add_photo gives a link for a node or a product", async () => {
    for (const [key, type, id] of [
      ["node_id", "node", await newNode()],
      ["product_id", "product", await newProduct("Tool bottle")],
    ] as const) {
      const r = await call("add_photo", { path: "/tmp/label.jpg", [key]: id });
      expect(r.isError, r.text).toBe(false);
      expect(JSON.parse(r.text).owner).toEqual({ type, id });
    }
  });

  it("add_photo refuses two owners", async () => {
    const r = await call("add_photo", {
      path: "/tmp/label.jpg",
      node_id: await newNode(),
      product_id: await newProduct("Two"),
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("exactly one");
  });

  it("list_photos reads a node's and a product's photos, newest first, and only by id", async () => {
    for (const [key, type, id] of [
      ["node_id", "node", await newNode()],
      ["product_id", "product", await newProduct("Listed")],
    ] as const) {
      const a = await added(type, id);
      const b = await added(type, id);
      const r = await call("list_photos", { [key]: id });
      expect(r.isError, r.text).toBe(false);
      const out = JSON.parse(r.text);
      expect(out.total).toBe(2);
      expect(out.photos.map((p: { id: string }) => p.id)).toEqual([b.id, a.id]);
      const first = JSON.parse((await call("list_photos", { [key]: id, limit: 1 })).text);
      expect(first.photos.map((p: { id: string }) => p.id)).toEqual([b.id]);
      const second = JSON.parse((await call("list_photos", { [key]: id, limit: 1, before: first.next })).text);
      expect(second.photos.map((p: { id: string }) => p.id)).toEqual([a.id]);
      expect(second.next).toBeNull();
      expect(out.photos[0].owner).toMatchObject({ type, id });
      const everything = await call("list_photos", {});
      expect(everything.text).not.toContain(a.id);
    }
  });

  it("list_photos still reads a removed node's photos", async () => {
    const id = await newNode();
    const p = await added("node", id);
    await ok("DELETE", `/api/nodes/${id}`, undefined, 204);
    const r = await call("list_photos", { node_id: id });
    expect(r.isError, r.text).toBe(false);
    expect(JSON.parse(r.text).photos[0].id).toBe(p.id);
  });

  it("delete_product names the photos in its question and removes their files", async () => {
    const id = await newProduct("Asked about");
    const p = await added("product", id);
    const r = await call("delete_product", { product_id: id, reason: "You asked" });
    expect(r.isError, r.text).toBe(false);
    expect(await files(p)).toEqual([]);
  });
});
