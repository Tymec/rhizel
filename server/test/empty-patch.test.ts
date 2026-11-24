import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t?.close();
});

describe("empty PATCH bodies", () => {
  it("an empty room PATCH is a no-op, not a 500", async () => {
    const room = (
      await t.app.inject({
        method: "POST",
        url: "/api/locations",
        headers: { cookie: t.cookie },
        payload: { name: "Room" },
      })
    ).json();
    const res = await t.app.inject({
      method: "PATCH",
      url: `/api/locations/${room.id}`,
      headers: { cookie: t.cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe("Room");
  });

  it("an empty PATCH on a missing room is a 404", async () => {
    const res = await t.app.inject({
      method: "PATCH",
      url: "/api/locations/00000000-0000-4000-8000-000000000000",
      headers: { cookie: t.cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("empty PATCH bodies on racks, systems, care rules and notify targets", () => {
  it("are no-ops", async () => {
    const h = { cookie: t.cookie };
    t.app.config.appriseUrl = "http://127.0.0.1:9/apprise";
    const room = (
      await t.app.inject({ method: "POST", url: "/api/locations", headers: h, payload: { name: "R" } })
    ).json();
    const rack = (
      await t.app.inject({
        method: "POST",
        url: "/api/racks",
        headers: h,
        payload: { location_id: room.id, name: "Shelf" },
      })
    ).json();
    const sys = (
      await t.app.inject({
        method: "POST",
        url: "/api/systems",
        headers: h,
        payload: { location_id: room.id, type: "soil_pot", name: "Pot", layout: { type: "single" } },
      })
    ).json();
    const rule = (
      await t.app.inject({
        method: "POST",
        url: "/api/care/rules",
        headers: h,
        payload: { scope_type: "system", scope_id: sys.id, kind: "custom", every_days: 7, text: "Check" },
      })
    ).json();
    const target = (
      await t.app.inject({
        method: "POST",
        url: "/api/notify/targets",
        headers: h,
        payload: { name: "Gotify", url: "gotify://example.test/tok", topics: ["*"], enabled: true },
      })
    ).json();
    expect(
      (await t.app.inject({ method: "PATCH", url: `/api/racks/${rack.id}`, headers: h, payload: {} })).statusCode,
    ).toBe(200);
    expect(
      (await t.app.inject({ method: "PATCH", url: `/api/systems/${sys.id}`, headers: h, payload: {} })).statusCode,
    ).toBe(200);
    expect(
      (await t.app.inject({ method: "PATCH", url: `/api/care/rules/${rule.id}`, headers: h, payload: {} })).statusCode,
    ).toBe(200);
    expect(
      (await t.app.inject({ method: "PATCH", url: `/api/notify/targets/${target.id}`, headers: h, payload: {} }))
        .statusCode,
    ).toBe(200);
  });
});
