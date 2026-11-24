import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let web: TestApp;
let dist: string;
beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), "rz-web-"));
  await writeFile(join(dist, "index.html"), "<!doctype html><title>app</title>");
  [t, web] = await Promise.all([makeTestApp(), makeTestApp({ webDist: dist })]);
});
afterAll(async () => {
  await Promise.all([t?.close(), web?.close()]);
  await rm(dist, { recursive: true, force: true });
});

const init = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } },
};
const post = (app: TestApp["app"], headers: Record<string, string>) =>
  app.inject({
    method: "POST",
    url: "/mcp",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    payload: init,
  });

describe("/mcp auth", () => {
  it("needs a key: none, or only a session cookie, is 401", async () => {
    const none = await post(t.app, {});
    expect(none.statusCode).toBe(401);
    expect(none.json().error.code).toBe("unauthorized");
    expect((await post(t.app, { cookie: t.cookie })).statusCode).toBe(401);
    expect((await post(t.app, { authorization: "Bearer rz_wrong" })).statusCode).toBe(401);
  });

  it("refuses a foreign Origin (DNS rebinding)", async () => {
    const k = await makeKey(t);
    const res = await post(t.app, { authorization: `Bearer ${k.token}`, origin: "https://evil.example" });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("forbidden");
  });

  it("refuses a rebound name even when Origin and Host agree", async () => {
    const k = await makeKey(t);
    const res = await post(t.app, {
      authorization: `Bearer ${k.token}`,
      origin: "http://evil.example",
      host: "evil.example",
    });
    expect(res.statusCode).toBe(403);
  });

  it("allows the app's own origin", async () => {
    const k = await makeKey(t);
    const res = await post(t.app, { authorization: `Bearer ${k.token}`, origin: "https://hydro.example.test" });
    expect(res.statusCode).toBe(200);
  });

  it("a real client connects without an Origin header", async () => {
    const k = await makeKey(t);
    const c = await mcpClient(t, k.token);
    expect(c.getServerVersion()?.name).toBe("rhizel");
    await c.close();
  });

  it("revoking the key stops an open session at once", async () => {
    const k = await makeKey(t);
    const c = await mcpClient(t, k.token);
    await c.ping();
    await t.app.inject({ method: "POST", url: `/api/keys/${k.id}/revoke`, headers: { cookie: t.cookie } });
    await expect(c.ping()).rejects.toThrow(/unauthorized/);
    expect(t.app.mcpSessions.countForKey(k.id)).toBe(0);
    await c.close().catch(() => {});
  });

  it("another key can't use someone else's session", async () => {
    const a = await makeKey(t);
    const b = await makeKey(t);
    const c = await mcpClient(t, a.token);
    const sid = (c.transport as { sessionId?: string }).sessionId!;
    const res = await t.app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${b.token}`,
        "mcp-session-id": sid,
      },
      payload: { jsonrpc: "2.0", id: 2, method: "ping" },
    });
    expect(res.statusCode).toBe(404);
    await c.close();
  });

  it("the web app's fallback never answers /mcp", async () => {
    for (const method of ["POST", "GET", "DELETE"] as const) {
      const res = await web.app.inject({ method, url: "/mcp" });
      expect(res.statusCode, method).toBe(401);
      expect(res.headers["content-type"]).toMatch(/json/);
    }
    expect((await web.app.inject({ method: "GET", url: "/mcp/x" })).statusCode).toBe(404);
  });
});
