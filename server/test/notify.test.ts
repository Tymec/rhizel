import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
beforeEach(() => {
  fake.requests.length = 0;
  fake.reply(204);
});

const host = () => new URL(fake.url).host;

describe("notifications", () => {
  it("gotify test send", async () => {
    await ok("PUT", "/api/notify/gotify", { enabled: true, url: `${fake.url}/gotify`, token: "tok" });
    await ok("POST", "/api/notify/gotify/test", undefined, 204);
    expect(fake.requests).toHaveLength(1);
    const r = fake.requests[0]!;
    expect(r).toMatchObject({ method: "POST", path: "/gotify/message" });
    expect(r.headers["x-gotify-key"]).toBe("tok");
    const body = JSON.parse(r.body);
    expect(body).toMatchObject({ title: "Test from hydro-core", message: "If you can read this, notifications work.", priority: 5 });
    expect(body.extras["client::notification"].click.url).toBe("https://hydro.example.test/settings/notifications");
    const view = await ok("GET", "/api/notify");
    expect(view.gotify).toMatchObject({ enabled: true, token_set: true, host: host(), status: { ok_at: expect.any(String), error: null } });
  });

  it("a failed test says why", async () => {
    await ok("PUT", "/api/notify/gotify", { enabled: true, url: `${fake.url}/g2`, token: "tok" });
    fake.reply(401);
    const res = await api("POST", "/api/notify/gotify/test");
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toEqual({ code: "send_failed", message: "Gotify answered 401" });
    const view = await ok("GET", "/api/notify");
    expect(view.gotify.status).toMatchObject({ ok_at: null, error: "Gotify answered 401", error_at: expect.any(String) });
  });

  it("discord and healthchecks test", async () => {
    await ok("PUT", "/api/notify/discord", { enabled: true, webhook_url: "https://discord.example.test/api/webhooks/1/abc" });
    await ok("PUT", "/api/notify/healthchecks", { enabled: true, ping_url: `${fake.url}/ping/uuid-1` });
    await ok("POST", "/api/notify/healthchecks/test", undefined, 204);
    expect(fake.requests.at(-1)).toMatchObject({ method: "GET", path: "/ping/uuid-1" });
  });

  it("discord posts the message", async () => {
    const { sendDiscord } = await import("../src/notify/channels.js");
    await sendDiscord({ webhook_url: `${fake.url}/hook` }, { title: "T", body: "line", url: "https://x.test/", level: "normal", tag: "t" });
    const r = fake.requests.at(-1)!;
    expect(r).toMatchObject({ method: "POST", path: "/hook" });
    expect(JSON.parse(r.body).content).toBe("**T**\nline\nhttps://x.test/");
  });

  it("secrets are never returned", async () => {
    await ok("PUT", "/api/notify/gotify", { enabled: true, url: `${fake.url}/g3`, token: "tok-secret" });
    await ok("PUT", "/api/notify/discord", { enabled: true, webhook_url: "https://discord.example.test/api/webhooks/9/hook-secret" });
    await ok("PUT", "/api/notify/healthchecks", { enabled: true, ping_url: `${fake.url}/ping-secret` });
    const res = await api("GET", "/api/notify");
    expect(res.body).not.toContain("tok-secret");
    expect(res.body).not.toContain("hook-secret");
    expect(res.body).not.toContain("ping-secret");
    expect(res.json()).toMatchObject({ gotify: { token_set: true, host: host() }, discord: { webhook_set: true }, healthchecks: { host: host() } });
  });

  it("changing the URL clears ok", async () => {
    await ok("PUT", "/api/notify/gotify", { enabled: true, url: `${fake.url}/g4`, token: "tok" });
    await ok("POST", "/api/notify/gotify/test", undefined, 204);
    await ok("PUT", "/api/notify/gotify", { enabled: true, url: `${fake.url}/g5` });
    expect((await ok("GET", "/api/notify")).gotify.status.ok_at).toBeNull();
    await ok("PUT", "/api/notify/gotify", { enabled: false, url: `${fake.url}/g5` });
    await ok("PUT", "/api/notify/gotify", { enabled: true, url: `${fake.url}/g5` });
    await ok("POST", "/api/notify/gotify/test", undefined, 204);
    expect(fake.requests.at(-1)!.headers["x-gotify-key"]).toBe("tok");
  });

  it("enabling without a token is refused", async () => {
    const fresh = await makeTestApp();
    try {
      const res = await fresh.app.inject({ method: "PUT", url: "/api/notify/gotify", headers: { cookie: fresh.cookie }, payload: { enabled: true, url: fake.url } });
      expect(res.statusCode).toBe(400);
      const d = await fresh.app.inject({ method: "PUT", url: "/api/notify/discord", headers: { cookie: fresh.cookie }, payload: { enabled: true } });
      expect(d.statusCode).toBe(400);
      const http = await fresh.app.inject({ method: "PUT", url: "/api/notify/discord", headers: { cookie: fresh.cookie }, payload: { enabled: true, webhook_url: "http://insecure.test/x" } });
      expect(http.statusCode).toBe(400);
    } finally {
      await fresh.close();
    }
  });

  it("a channel that isn't set up can't be tested", async () => {
    const fresh = await makeTestApp();
    try {
      const res = await fresh.app.inject({ method: "POST", url: "/api/notify/discord/test", headers: { cookie: fresh.cookie } });
      expect(res.statusCode).toBe(400);
    } finally {
      await fresh.close();
    }
  });
});
