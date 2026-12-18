import { todayIn } from "@rhizel/shared";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessKey, activity, node, setting } from "../src/db/schema.js";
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

  it("suggest_dry_levels: on by default and saved", async () => {
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ suggest_dry_levels: true });
    expect((await api("PATCH", "/api/settings", { suggest_dry_levels: false })).statusCode).toBe(200);
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ suggest_dry_levels: false });
    await api("PATCH", "/api/settings", { suggest_dry_levels: true });
  });

  it("light_display: defaults to lux, an invalid stored value reads as lux, patches are logged", async () => {
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ light_display: "lux" });
    expect((await api("PATCH", "/api/settings", { light_display: "both" })).statusCode).toBe(200);
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ light_display: "both" });
    expect((await api("PATCH", "/api/settings", { light_display: "ppfd" })).statusCode).toBe(400);
    await t.db.update(setting).set({ value: "ppfd" }).where(eq(setting.key, "light_display"));
    expect((await api("GET", "/api/settings")).json()).toMatchObject({ light_display: "lux" });
    await api("PATCH", "/api/settings", { light_display: "dli" });
    const [last] = await t.db
      .select()
      .from(activity)
      .where(eq(activity.action, "settings.update"))
      .orderBy(desc(activity.time))
      .limit(1);
    expect(JSON.stringify(last!.data)).toContain("light_display");
    await api("PATCH", "/api/settings", { light_display: "lux" });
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

  describe("extras", () => {
    it("two patches of different switches at once both land", async () => {
      await api("PATCH", "/api/settings", { extras: { costs: false, supplies: false } });
      await Promise.all([
        api("PATCH", "/api/settings", { extras: { costs: true } }),
        api("PATCH", "/api/settings", { extras: { supplies: true } }),
      ]);
      const { extras } = (await api("GET", "/api/settings")).json();
      expect(extras).toMatchObject({ costs: true, supplies: true });
    });

    const extras = async () => (await api("GET", "/api/settings")).json().extras;

    it("a change keeps the other switches", async () => {
      await api("PATCH", "/api/settings", { extras: { costs: false, supplies: false } });
      const before = await extras();
      const res = await api("PATCH", "/api/settings", { extras: { costs: true } });
      expect(res.statusCode).toBe(200);
      expect(res.json().extras).toEqual({ ...before, costs: true });
      expect(await extras()).toEqual({ ...before, costs: true });
    });

    it("Sensor nodes stay on while a node exists", async () => {
      await api("PATCH", "/api/settings", { extras: { nodes: true } });
      await t.db.insert(node).values({ id: "rz-unit-extras1", role: "unit" });
      const res = await api("PATCH", "/api/settings", { extras: { nodes: false } });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toContain("Sensor nodes stays on");
      expect((await extras()).nodes).toBe(true);
      await t.db.update(node).set({ status: "removed" }).where(eq(node.id, "rz-unit-extras1"));
      expect((await api("PATCH", "/api/settings", { extras: { nodes: false } })).statusCode).toBe(200);
      expect((await extras()).nodes).toBe(false);
    });

    it("shows nodes as on when one exists even if stored off", async () => {
      await api("PATCH", "/api/settings", { extras: { nodes: false } });
      await t.db.insert(node).values({ id: "rz-unit-extras2", role: "unit" });
      expect((await extras()).nodes).toBe(true);
      await t.db.delete(node).where(eq(node.id, "rz-unit-extras2"));
      expect((await extras()).nodes).toBe(false);
    });

    it("Assistants stay on while a key works", async () => {
      await api("PATCH", "/api/settings", { extras: { assistants: true } });
      const [k] = await t.db
        .insert(accessKey)
        .values({ name: "extras-key", prefix: "rz_x", hash: "extras-hash", scopes: ["read"] })
        .returning();
      const res = await api("PATCH", "/api/settings", { extras: { assistants: false } });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toContain("Assistants stays on");
      expect((await extras()).assistants).toBe(true);
      await t.db.update(accessKey).set({ revokedAt: new Date() }).where(eq(accessKey.id, k!.id));
      expect((await api("PATCH", "/api/settings", { extras: { assistants: false } })).statusCode).toBe(200);
      expect((await extras()).assistants).toBe(false);
    });

    it("the Activity entry names the switch", async () => {
      await api("PATCH", "/api/settings", { extras: { supplies: false } });
      await api("PATCH", "/api/settings", { extras: { supplies: true } });
      const rows = await t.db.select().from(activity).where(eq(activity.action, "settings.update"));
      const last = rows.at(-1)!;
      expect(JSON.stringify(last.data)).toContain("extras.supplies");
    });
  });
});
