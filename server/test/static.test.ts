import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let dist: string;
beforeAll(async () => {
  dist = mkdtempSync(join(tmpdir(), "web-dist-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), '<!doctype html><div id="root"></div>');
  writeFileSync(join(dist, "assets", "app-abc123.js"), "console.log(1)");
  writeFileSync(join(dist, "sw.js"), "self.x=1");
  t = await makeTestApp({ webDist: dist });
});
afterAll(async () => {
  await t?.close();
  rmSync(dist, { recursive: true, force: true });
});

const get = (url: string) => t.app.inject({ method: "GET", url });

describe("static web app", () => {
  it("serves the SPA and keeps API 404s as JSON", async () => {
    expect((await get("/places/123")).body).toContain('<div id="root">');
    expect((await get("/assets/app-abc123.js")).headers["cache-control"]).toMatch(/immutable/);
    expect((await get("/index.html")).headers["cache-control"]).toMatch(/no-cache/);
    const api = await get("/api/nope");
    expect(api.statusCode).toBe(404);
    expect(api.json().error.code).toBe("not_found");
  });

  it("serves the root and sends index.html and sw.js uncached", async () => {
    const root = await get("/");
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('<div id="root">');
    expect(root.headers["cache-control"]).toMatch(/no-cache/);
    expect((await get("/places/123")).headers["cache-control"]).toMatch(/no-cache/);
    expect((await get("/sw.js")).headers["cache-control"]).toMatch(/no-cache/);
  });

  it("a missing hashed asset is a 404, not the SPA", async () => {
    expect((await get("/assets/gone-zzz999.js")).statusCode).toBe(404);
  });

  it("the SPA needs no session but the API still does", async () => {
    expect((await get("/settings")).statusCode).toBe(200);
    expect((await get("/api/locations")).statusCode).toBe(401);
  });
});
