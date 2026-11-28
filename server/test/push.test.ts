import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pushDevice, setting } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { type Fake, startFake } from "./fakeHttp.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let fake: Fake;
const { api, ok } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp();
  fake = await startFake();
});
afterAll(async () => {
  await fake?.close();
  await t?.close();
});
beforeEach(async () => {
  fake.requests.length = 0;
  fake.reply(201);
  await t.db.delete(pushDevice);
});

const keys = () => ({
  p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
  auth: randomBytes(16).toString("base64url"),
});
/** Devices on the local fake (http), straight into the table: the API only takes https endpoints. */
const fakeDevice = async (path: string) => {
  const k = keys();
  const [row] = await t.db
    .insert(pushDevice)
    .values({ endpoint: `${fake.url}${path}`, p256dh: k.p256dh, auth: k.auth, label: path })
    .returning();
  return row!.id;
};

describe("web push", () => {
  it("a device gets an encrypted push", async () => {
    const id = await fakeDevice("/push/a");
    await ok("POST", `/api/notify/push/devices/${id}/test`, undefined, 204);
    expect(fake.requests).toHaveLength(1);
    const r = fake.requests[0]!;
    expect(r).toMatchObject({ method: "POST", path: "/push/a" });
    expect(r.headers["content-encoding"]).toBe("aes128gcm");
    expect(r.headers.ttl).toBe("43200");
    expect(r.headers.urgency).toBe("normal");
    expect(r.headers.authorization).toMatch(/^vapid /);
    const view = await ok("GET", "/api/notify");
    expect(view.push.devices[0]).toMatchObject({ id, status: { ok_at: expect.any(String), error: null } });
  });

  it("the same endpoint registers once", async () => {
    const body = { endpoint: "https://push.example.test/sub/1", keys: keys(), label: "Android · Chrome" };
    const a = await ok("POST", "/api/notify/push/devices", body, 201);
    const b = await ok("POST", "/api/notify/push/devices", { ...body, keys: keys() }, 201);
    expect(b.id).toBe(a.id);
    const view = await ok("GET", "/api/notify");
    expect(view.push.devices).toEqual([expect.objectContaining({ id: a.id, label: "Android · Chrome" })]);
    expect(JSON.stringify(view)).not.toContain("push.example.test");
    await ok("DELETE", `/api/notify/push/devices/${a.id}`, undefined, 204);
    expect((await ok("GET", "/api/notify")).push.devices).toEqual([]);
  });

  it("gone devices are removed", async () => {
    const gone = await fakeDevice("/push/gone");
    const live = await fakeDevice("/push/live");
    fake.reply(410, "/push/gone");
    await ok("POST", "/api/notify/push/test", undefined, 204);
    expect(fake.requests.map((r) => r.path).sort()).toEqual(["/push/gone", "/push/live"]);
    const ids = (await ok("GET", "/api/notify")).push.devices.map((d: { id: string }) => d.id);
    expect(ids).toEqual([live]);
    expect(ids).not.toContain(gone);
  });

  it("a failing device says why", async () => {
    const id = await fakeDevice("/push/broken");
    fake.reply(500, "/push/broken");
    const res = await api("POST", `/api/notify/push/devices/${id}/test`);
    expect(res.statusCode).toBe(502);
    expect(res.json().error.message).toBe("The push service answered 500");
    expect((await ok("GET", "/api/notify")).push.devices[0].status.error).toBe("The push service answered 500");
  });

  it("vapid keys stay the same", async () => {
    const a = (await ok("GET", "/api/notify")).push.public_key;
    const b = await api("GET", "/api/notify");
    expect(a).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(b.json().push.public_key).toBe(a);
    const [row] = await t.db
      .select()
      .from(setting)
      .where((await import("drizzle-orm")).eq(setting.key, "vapid"));
    expect(b.body).not.toContain((row!.value as { privateKey: string }).privateKey);
  });

  it("push_ready follows a good send", async () => {
    expect((await ok("GET", "/api/notify")).push_ready).toBe(false);
    const id = await fakeDevice("/push/ready");
    await ok("POST", `/api/notify/push/devices/${id}/test`, undefined, 204);
    expect((await ok("GET", "/api/notify")).push_ready).toBe(true);
  });

  it("a replaced subscription keeps the device", async () => {
    const id = (
      await ok(
        "POST",
        "/api/notify/push/devices",
        { endpoint: "https://push.example.test/old", keys: keys(), label: "Pixel" },
        201,
      )
    ).id;
    await ok("PATCH", `/api/notify/push/devices/${id}`, { topics: ["urgent"] });
    await ok(
      "POST",
      "/api/notify/push/resubscribe",
      { old_endpoint: "https://push.example.test/old", endpoint: "https://push.example.test/new", keys: keys() },
      204,
    );
    const rows = await t.db.select().from(pushDevice);
    expect(rows).toEqual([
      expect.objectContaining({ id, endpoint: "https://push.example.test/new", label: "Pixel", topics: ["urgent"] }),
    ]);
    expect(
      (
        await api("POST", "/api/notify/push/resubscribe", {
          old_endpoint: "https://push.example.test/old",
          endpoint: "https://push.example.test/x",
          keys: keys(),
        })
      ).statusCode,
    ).toBe(404);
  });

  it("a replaced subscription that's already registered drops the old row", async () => {
    await ok(
      "POST",
      "/api/notify/push/devices",
      { endpoint: "https://push.example.test/a", keys: keys(), label: "A" },
      201,
    );
    const b = (
      await ok(
        "POST",
        "/api/notify/push/devices",
        { endpoint: "https://push.example.test/b", keys: keys(), label: "B" },
        201,
      )
    ).id;
    await ok(
      "POST",
      "/api/notify/push/resubscribe",
      { old_endpoint: "https://push.example.test/a", endpoint: "https://push.example.test/b", keys: keys() },
      204,
    );
    expect((await t.db.select().from(pushDevice)).map((r) => r.id)).toEqual([b]);
  });

  it("push with no devices is refused", async () => {
    expect((await api("POST", "/api/notify/push/test")).statusCode).toBe(400);
  });
});
