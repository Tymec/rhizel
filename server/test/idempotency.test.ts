import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { idempotencyKey, journalEntry, maintenance, manualReading } from "../src/db/schema.js";
import { cleanupIdempotencyKeys } from "../src/offline/idempotency.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const h = careApi(() => t);
let sys: { id: string; sites: { id: string }[] };
let plantId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  sys = await h.tote(await h.room());
  plantId = (await h.plant({ type: "site", id: sys.sites[0]!.id }, { name: "Habanero" })).id;
});
afterAll(() => t?.close());

const send = (url: string, payload: unknown, key: string) =>
  t.app.inject({
    method: "POST",
    url,
    payload: payload as object,
    headers: { cookie: t.cookie, "idempotency-key": key },
  });
const count = async (table: typeof maintenance | typeof manualReading | typeof journalEntry) =>
  (await t.db.select({ n: sql<number>`count(*)::int` }).from(table))[0]!.n;

describe("idempotency keys", () => {
  it("a care log sent twice with one key is stored once, both get the same answer", async () => {
    const key = randomUUID();
    const body = { scope_type: "system", scope_id: sys.id, kind: "top_up", data: { litres: 1 } };
    const before = await count(maintenance);
    const a = await send("/api/maintenance", body, key);
    const b = await send("/api/maintenance", body, key);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.json()).toEqual(a.json());
    expect(await count(maintenance)).toBe(before + 1);
  });

  it("two resends racing still make one row", async () => {
    const key = randomUUID();
    const body = { scope_type: "system", scope_id: sys.id, ph: 6.2 };
    const before = await count(manualReading);
    const [a, b] = await Promise.all([send("/api/readings", body, key), send("/api/readings", body, key)]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(b.json()).toEqual(a.json());
    expect(await count(manualReading)).toBe(before + 1);
  });

  it("journal notes and task actions are covered too", async () => {
    const key = randomUUID();
    const before = await count(journalEntry);
    await send(`/api/plants/${plantId}/journal`, { text: "Flowering" }, key);
    await send(`/api/plants/${plantId}/journal`, { text: "Flowering" }, key);
    expect(await count(journalEntry)).toBe(before + 1);

    const rule = await h.ok(
      "POST",
      "/api/care/rules",
      {
        scope_type: "system",
        scope_id: sys.id,
        kind: "custom",
        every_days: 3,
        text: "Check tubing",
      },
      201,
    );
    const k2 = randomUUID();
    const m = await count(maintenance);
    const d1 = await send(`/api/tasks/rule:${rule.id}/done`, {}, k2);
    const d2 = await send(`/api/tasks/rule:${rule.id}/done`, {}, k2);
    expect([d1.statusCode, d2.statusCode]).toEqual([201, 201]);
    expect(await count(maintenance)).toBe(m + 1);
    const s1 = await send(`/api/tasks/rule:${rule.id}/snooze`, { days: 2 }, randomUUID());
    expect(s1.statusCode).toBe(204);
  });

  it("a photo sent twice is stored once and makes one file", async () => {
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#7dbb98" } })
      .jpeg()
      .toBuffer();
    const boundary = "----rz";
    const part = (n: string, v: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
    const payload = Buffer.concat([
      Buffer.from(part("owner_type", "plant") + part("owner_id", plantId)),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      jpeg,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const key = randomUUID();
    const go = () =>
      t.app.inject({
        method: "POST",
        url: "/api/photos",
        payload,
        headers: {
          cookie: t.cookie,
          "idempotency-key": key,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
      });
    const a = await go();
    const b = await go();
    expect(a.statusCode).toBe(201);
    expect(b.json()).toEqual(a.json());
    const files = (await readdir(t.photoDir, { recursive: true })).filter((f) => String(f).endsWith(".jpg"));
    expect(files).toHaveLength(2); // the full image and its thumbnail, once
  });

  it("a key used for something else is refused", async () => {
    const key = randomUUID();
    await send("/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6 }, key);
    const res = await send("/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "top_up" }, key);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toBe("That key was used for something else");
  });

  it("a refused write keeps no key, so a fixed retry goes through", async () => {
    const key = randomUUID();
    const bad = await send("/api/readings", { scope_type: "system", scope_id: randomUUID(), ph: 6 }, key);
    expect(bad.statusCode).toBe(404);
    expect(await t.db.select().from(idempotencyKey).where(eq(idempotencyKey.key, key))).toEqual([]);
    const good = await send("/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6 }, key);
    expect(good.statusCode).toBe(201);
  });

  it("a key that isn't a uuid is a plain 400", async () => {
    const res = await send("/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6 }, "nope");
    expect(res.statusCode).toBe(400);
  });

  it("keys older than 30 days are cleaned up, newer ones stay", async () => {
    const old = randomUUID();
    const fresh = randomUUID();
    await t.db.insert(idempotencyKey).values([
      {
        key: old,
        route: "POST /api/readings",
        status: 201,
        body: {},
        createdAt: new Date(Date.now() - 31 * 86_400_000),
      },
      {
        key: fresh,
        route: "POST /api/readings",
        status: 201,
        body: {},
        createdAt: new Date(Date.now() - 29 * 86_400_000),
      },
    ]);
    await cleanupIdempotencyKeys(t.db);
    const keys = (await t.db.select({ key: idempotencyKey.key }).from(idempotencyKey)).map((r) => r.key);
    expect(keys).not.toContain(old);
    expect(keys).toContain(fresh);
  });
});
