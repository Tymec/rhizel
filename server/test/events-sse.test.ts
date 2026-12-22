import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eventsTiming } from "../src/events/routes.js";
import { makeTestApp, TEST_PASSWORD, type TestApp } from "./helpers.js";
import { makeKey } from "./mcpClient.js";

let t: TestApp;
let base = "";
/** Listeners the app itself keeps on the bus (device limits); streams come on top. */
let appListeners = 0;
beforeAll(async () => {
  eventsTiming.heartbeatMs = 150;
  eventsTiming.coalesceMs = 100;
  t = await makeTestApp();
  appListeners = t.app.bus.size();
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  const addr = t.app.server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});
afterAll(() => t?.close());

/** Opens the stream and collects what arrives; `until` resolves once the text matches. */
async function open(cookie = t.cookie) {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/events`, { headers: { cookie }, signal: ctrl.signal });
  let text = "";
  const reader = res.body?.getReader();
  const pump = (async () => {
    if (!reader) return;
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        text += dec.decode(value);
      }
    } catch {
      /* aborted */
    }
  })();
  const until = async (re: RegExp, ms = 2000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20)))
      if (re.test(text)) return true;
    return false;
  };
  const close = async () => {
    ctrl.abort();
    await pump;
  };
  return { res, text: () => text, until, close };
}
const data = (text: string) =>
  text
    .split("\n\n")
    .filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6)));
const row = (entityId: string, value: number) => ({
  type: "sample" as const,
  row: { time: new Date(), nodeId: "rz-unit-5e5e5e", entityId, value, quality: "ok", data: null },
});

describe("live events", () => {
  it("needs a session", async () => {
    const res = await fetch(`${base}/api/events`);
    expect(res.status).toBe(401);
  });

  it("takes a key with the api scope, not an assistant key", async () => {
    const k = await makeKey(t);
    const auth = { authorization: `Bearer ${k.token}` };
    expect((await fetch(`${base}/api/events`, { headers: auth })).status).toBe(401);
    await t.db.execute(sql`UPDATE access_key SET scopes = ARRAY['api'] WHERE id = ${k.id}`);
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/events`, { headers: auth, signal: ctrl.signal });
    expect(res.status).toBe(200);
    ctrl.abort();
  });

  it("a key's stream ends once the key is revoked", async () => {
    const k = await makeKey(t);
    await t.db.execute(sql`UPDATE access_key SET scopes = ARRAY['api'] WHERE id = ${k.id}`);
    const res = await fetch(`${base}/api/events`, { headers: { authorization: `Bearer ${k.token}` } });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    await reader.read(); // the retry hint
    await t.db.execute(sql`UPDATE access_key SET revoked_at = now() WHERE id = ${k.id}`);
    const ended = (async () => {
      for (;;) if ((await reader.read()).done) return true;
    })();
    const timeout = new Promise((r) => setTimeout(() => r(false), 2000));
    expect(await Promise.race([ended, timeout])).toBe(true);
  });

  it("streams with a retry hint and a heartbeat", async () => {
    const s = await open();
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get("content-type")).toContain("text/event-stream");
    expect(await s.until(/^retry: \d+/)).toBe(true);
    expect(await s.until(/: ping/)).toBe(true);
    await s.close();
  });

  it("coalesces a sensor's values to one per interval, the newest", async () => {
    const s = await open();
    await s.until(/retry/);
    for (const v of [6.1, 6.2, 6.3, 6.4, 6.5]) t.app.bus.emit(row("ph", v));
    t.app.bus.emit(row("ec", 1.8));
    expect(await s.until(/"ec"/)).toBe(true);
    await new Promise((r) => setTimeout(r, 150));
    const samples = data(s.text()).filter((e) => e.type === "sample");
    expect(samples.filter((e) => e.entity_id === "ph").map((e) => e.value)).toEqual([6.5]);
    expect(samples.filter((e) => e.entity_id === "ec")).toHaveLength(1);
    expect(samples[0]).toMatchObject({ node_id: "rz-unit-5e5e5e", quality: "ok", system_ids: [] });
    await s.close();
  });

  it("passes alerts, tasks and node changes straight through", async () => {
    const s = await open();
    await s.until(/retry/);
    t.app.bus.emit({ type: "live", event: { type: "alert", id: "a1", change: "opened", system_ids: ["s1"] } });
    t.app.bus.emit({ type: "node", nodeId: "rz-unit-5e5e5e", conn: "offline", at: new Date() });
    expect(await s.until(/"node"/)).toBe(true);
    expect(data(s.text())).toEqual([
      { type: "alert", id: "a1", change: "opened", system_ids: ["s1"] },
      { type: "node", node_id: "rz-unit-5e5e5e", conn: "offline" },
    ]);
    await s.close();
  });

  it("lets go of the bus when the app disconnects", async () => {
    // Streams of the earlier tests let go first.
    for (let i = 0; i < 50 && t.app.bus.size() > appListeners; i++) await new Promise((r) => setTimeout(r, 20));
    const before = t.app.bus.size();
    expect(before).toBe(appListeners);
    const s = await open();
    await s.until(/retry/);
    expect(t.app.bus.size()).toBe(before + 1);
    await s.close();
    for (let i = 0; i < 50 && t.app.bus.size() > before; i++) await new Promise((r) => setTimeout(r, 20));
    expect(t.app.bus.size()).toBe(before);
  });

  it("a new password ends the streams of the sessions it logs out, at once", async () => {
    const beatMs = eventsTiming.heartbeatMs;
    eventsTiming.heartbeatMs = 60_000; // not left to the heartbeat's own check
    try {
      const login = await t.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { password: TEST_PASSWORD },
      });
      const other = String(login.headers["set-cookie"]).split(";")[0]!;
      const res = await fetch(`${base}/api/events`, { headers: { cookie: other } });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      await reader.read(); // the retry hint
      const ended = (async () => {
        for (;;) if ((await reader.read()).done) return true;
      })();
      const change = await t.app.inject({
        method: "POST",
        url: "/api/auth/password",
        headers: { cookie: t.cookie },
        payload: { current: TEST_PASSWORD, password: "a new password" },
      });
      expect(change.statusCode).toBe(204);
      expect(await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 2000))])).toBe(true);
      expect((await open(other)).res.status).toBe(401);
      // The session that changed it opens its stream again with its new cookie.
      const mine = await open(String(change.headers["set-cookie"]).split(";")[0]!);
      expect(mine.res.status).toBe(200);
      await mine.close();
    } finally {
      eventsTiming.heartbeatMs = beatMs;
    }
  });
});
