import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTestApp, TEST_PASSWORD, type TestApp } from "./helpers.js";

let t: TestApp;
let proxied: TestApp;
beforeAll(async () => {
  [t, proxied] = await Promise.all([makeTestApp(), makeTestApp({ trustProxy: true })]);
});
afterAll(async () => {
  await Promise.all([t?.close(), proxied?.close()]);
});

const login = (app: TestApp["app"], password: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/auth/login", headers, payload: { password } });

const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers["set-cookie"]).split(";")[0]!;

describe("auth", () => {
  it("rejects wrong password", async () => {
    const res = await login(t.app, "wrong");
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("unauthorized");
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("logs in and reaches a protected route", async () => {
    const res = await login(t.app, TEST_PASSWORD);
    expect(res.statusCode).toBe(204);
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).toMatch(/Max-Age=2592000/);
    expect(setCookie).not.toMatch(/Secure/); // plain HTTP without a trusted proxy
    const me = await t.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: cookieOf(res) } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ authenticated: true });
  });

  it("the test helper's cookie is a logged-in session", async () => {
    const me = await t.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: t.cookie } });
    expect(me.statusCode).toBe(200);
  });

  it("protects /api routes", async () => {
    // /api/locations arrives in Task 6, which adds its own 401 check.
    const res = await t.app.inject({ method: "GET", url: "/api/auth/me" });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("unauthorized");
  });

  it("logs out", async () => {
    const cookie = cookieOf(await login(t.app, TEST_PASSWORD));
    const out = await t.app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } });
    expect(out.statusCode).toBe(204);
    const cleared = cookieOf(out);
    const me = await t.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: cleared } });
    expect(me.statusCode).toBe(401);
  });

  it("secure cookie behind proxy", async () => {
    const res = await login(proxied.app, TEST_PASSWORD, { "x-forwarded-proto": "https" });
    expect(res.statusCode).toBe(204);
    expect(res.headers["set-cookie"]).toMatch(/Secure/);
  });

  it("unknown routes are 404, not 401", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("not_found");
  });

  it("ignores identity headers", async () => {
    for (const app of [t.app, proxied.app]) {
      const res = await app.inject({
        method: "GET",
        url: "/api/auth/me",
        headers: { "x-forwarded-user": "admin", "remote-user": "admin", "cf-access-authenticated-user-email": "a@b.c" },
      });
      expect(res.statusCode).toBe(401);
    }
  });

  it("rejects a login without a password as invalid input", async () => {
    const res = await t.app.inject({ method: "POST", url: "/api/auth/login", payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
  });
});
