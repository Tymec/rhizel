import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginLimiter } from "../src/auth/rateLimit.js";
import { makeTestApp, TEST_PASSWORD, type TestApp } from "./helpers.js";

describe("createLoginLimiter", () => {
  const clock = () => {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  };

  it("lets 5 failures through, then waits 2 s, doubling on each further failure", () => {
    const c = clock();
    const l = createLoginLimiter({ now: c.now });
    for (let i = 0; i < 5; i++) {
      expect(l.check("a")).toEqual({ allowed: true });
      l.recordFailure("a");
    }
    expect(l.check("a")).toEqual({ allowed: false, retryAfterSec: 2 });
    expect(l.check("b")).toEqual({ allowed: true }); // other clients unaffected
    c.advance(2000);
    expect(l.check("a")).toEqual({ allowed: true });
    l.recordFailure("a");
    expect(l.check("a")).toEqual({ allowed: false, retryAfterSec: 4 });
    c.advance(4000);
    expect(l.check("a")).toEqual({ allowed: true });
  });

  it("caps the wait at 15 minutes", () => {
    const c = clock();
    const l = createLoginLimiter({ now: c.now, globalMax: 1000 });
    for (let i = 0; i < 30; i++) l.recordFailure("a");
    expect(l.check("a")).toEqual({ allowed: false, retryAfterSec: 900 });
  });

  it("a success clears the client's record", () => {
    const c = clock();
    const l = createLoginLimiter({ now: c.now });
    for (let i = 0; i < 6; i++) l.recordFailure("a");
    l.recordSuccess("a");
    expect(l.check("a")).toEqual({ allowed: true });
  });

  it("tries still running count: a burst can't all slip past check() before the first failure lands", () => {
    const l = createLoginLimiter({ now: clock().now });
    for (let i = 0; i < 5; i++) expect(l.check("a").allowed).toBe(true);
    expect(l.check("a").allowed).toBe(false);
    l.recordFailure("a");
    expect(l.check("a").allowed).toBe(false);
  });

  it("a try that ends without an answer gives its slot back", () => {
    const l = createLoginLimiter({ now: clock().now });
    for (let i = 0; i < 5; i++) l.check("a");
    l.release("a");
    expect(l.check("a").allowed).toBe(true);
  });

  it("blocks everyone once too many failures arrive across clients", () => {
    const c = clock();
    const l = createLoginLimiter({ now: c.now, globalMax: 10, globalWindowMs: 60_000 });
    for (let i = 0; i < 10; i++) l.recordFailure(`ip${i}`);
    const blocked = l.check("fresh");
    expect(blocked.allowed).toBe(false);
    c.advance(60_001);
    expect(l.check("fresh")).toEqual({ allowed: true });
  });
});

describe("rate limit behind the reverse proxy", () => {
  let p: TestApp;
  beforeAll(async () => {
    p = await makeTestApp({ trustProxy: true });
  });
  afterAll(async () => {
    await p?.close();
  });

  it("a client can't dodge the limit by making up X-Forwarded-For entries", async () => {
    const tryAs = (fake: string) =>
      p.app.inject({
        method: "POST",
        url: "/api/auth/login",
        // The proxy appends the real client (198.51.100.7) after whatever the client sent.
        headers: { "x-forwarded-for": `${fake}, 198.51.100.7` },
        payload: { password: "wrong" },
      });
    for (let i = 0; i < 5; i++) expect((await tryAs(`10.0.0.${i}`)).statusCode).toBe(401);
    expect((await tryAs("10.0.0.99")).statusCode).toBe(429);
  });

  it("ten wrong passwords at once: at most five are checked, the rest wait", async () => {
    const codes = await Promise.all(
      Array.from({ length: 10 }, () =>
        p.app.inject({
          method: "POST",
          url: "/api/auth/login",
          headers: { "x-forwarded-for": "198.51.100.8" },
          payload: { password: "wrong" },
        }),
      ),
    ).then((rs) => rs.map((r) => r.statusCode));
    expect(codes.filter((c) => c === 401).length).toBeLessThanOrEqual(5);
    expect(codes.filter((c) => c === 429).length).toBeGreaterThanOrEqual(5);
  });
});

describe("POST /api/auth/login rate limit", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  const login = (password: string) => t.app.inject({ method: "POST", url: "/api/auth/login", payload: { password } });

  it("answers 429 with Retry-After after 5 wrong passwords, even for the right one", async () => {
    for (let i = 0; i < 5; i++) expect((await login("wrong")).statusCode).toBe(401);
    const res = await login(TEST_PASSWORD);
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBe("2");
    expect(res.json().error.code).toBe("rate_limited");
  });
});
