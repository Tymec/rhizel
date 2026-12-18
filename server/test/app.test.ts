import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t?.close();
});

describe("app skeleton", () => {
  test("health check", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    // No MQTT_URL: the broker is off, and that never fails the health check.
    expect(res.json()).toEqual({ ok: true, mqtt: "off", external: "off" });
  });
  test("the version needs no login", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/version" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ version: "dev", commit: null, commits_since: 0 });
  });
  test("unknown api route is a not_found error", async () => {
    const nf = await t.app.inject({ method: "GET", url: "/api/nope" });
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe("not_found");
  });
});
