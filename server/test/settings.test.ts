import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todayIn } from "../src/plants/service.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t.close());

const api = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) => t.app.inject({ method, url, payload: payload as object, headers: { cookie: t.cookie } });

describe("settings", () => {
  it("timezone defaults to TZ", async () => {
    const res = await api("GET", "/api/settings");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ timezone: "UTC" });
  });

  it("timezone can be set", async () => {
    expect((await api("PATCH", "/api/settings", { timezone: "Europe/Warsaw" })).statusCode).toBe(200);
    expect((await api("GET", "/api/settings")).json()).toEqual({ timezone: "Europe/Warsaw" });
  });

  it("an unknown timezone is refused", async () => {
    const res = await api("PATCH", "/api/settings", { timezone: "Mars/Base" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
  });

  it("bulk add uses the settings timezone", async () => {
    await api("PATCH", "/api/settings", { timezone: "Pacific/Kiritimati" });
    const res = await api("POST", "/api/plants/import/preview", { text: "name,species\nA,pepper\n" });
    expect(res.json().rows[0].plant.acquired_at).toBe(todayIn("Pacific/Kiritimati"));
    await api("PATCH", "/api/settings", { timezone: "UTC" });
  });
});
