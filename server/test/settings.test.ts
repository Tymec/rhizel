import { todayIn } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setting } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t.close());

const api = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
  t.app.inject({ method, url, payload: payload as object, headers: { cookie: t.cookie } });

describe("settings", () => {
  it("timezone defaults to TZ", async () => {
    const res = await api("GET", "/api/settings");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ timezone: "UTC" });
  });

  it("timezone can be set", async () => {
    expect((await api("PATCH", "/api/settings", { timezone: "Europe/Warsaw" })).statusCode).toBe(200);
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ timezone: "Europe/Warsaw" });
  });

  it("an unknown timezone is refused", async () => {
    const res = await api("PATCH", "/api/settings", { timezone: "Mars/Base" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
  });

  it("currency: only codes from the app's list are saved; an older saved code still reads back", async () => {
    expect((await api("PATCH", "/api/settings", { currency: "EUR" })).statusCode).toBe(200);
    for (const bad of ["XPD", "XAU", "XTS", "PLZ", "HRK", "BTC"]) {
      const res = await api("PATCH", "/api/settings", { currency: bad });
      expect(res.statusCode, bad).toBe(400);
      expect(res.json().error.code).toBe("invalid_input");
    }
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ currency: "EUR" });
    // Saved before the list existed: it keeps working.
    await t.db.update(setting).set({ value: "PLZ" }).where(eq(setting.key, "currency"));
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ currency: "PLZ" });
    expect((await api("PATCH", "/api/settings", { currency: "PLN" })).statusCode).toBe(200);
  });

  it("bulk add uses the settings timezone", async () => {
    await api("PATCH", "/api/settings", { timezone: "Pacific/Kiritimati" });
    const res = await api("POST", "/api/plants/import/preview", { text: "name,species\nA,pepper\n" });
    expect(res.json().rows[0].plant.acquired_at).toBe(todayIn("Pacific/Kiritimati"));
    await api("PATCH", "/api/settings", { timezone: "UTC" });
  });

  it("digest settings default and change", async () => {
    expect((await api("GET", "/api/settings")).json()).toMatchObject({
      digest_time: "08:00",
      quiet_hours: { from: "22:00", to: "07:00" },
      escalate_after_days: 3,
    });
    const res = await api("PATCH", "/api/settings", { digest_time: null, quiet_hours: { from: "23:00", to: "06:30" } });
    expect(res.json()).toMatchObject({
      digest_time: null,
      quiet_hours: { from: "23:00", to: "06:30" },
      escalate_after_days: 3,
    });
    expect((await api("PATCH", "/api/settings", { digest_time: "25:00" })).statusCode).toBe(400);
    await api("PATCH", "/api/settings", { digest_time: "08:00", quiet_hours: { from: "22:00", to: "07:00" } });
  });
});
