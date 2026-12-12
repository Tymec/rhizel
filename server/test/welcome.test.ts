import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activity, pushDevice, setting } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, pot, plant } = careApi(() => t);
beforeEach(async () => {
  t = await makeTestApp({ species: true });
  // A fresh install: the migration saw nothing, so the guide is on.
  expect((await ok("GET", "/api/welcome")).show).toBe(true);
});
afterEach(() => t?.close());

const flag = async () => (await t.db.select().from(setting).where(eq(setting.key, "welcome_done")))[0]?.value;
const logged = async () => (await t.db.select().from(activity)).map((a) => a.action);

describe("/api/welcome", () => {
  it("needs a session", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/welcome" });
    expect(res.statusCode).toBe(401);
    expect((await t.app.inject({ method: "POST", url: "/api/welcome/hide" })).statusCode).toBe(401);
  });

  it("a fresh install shows the guide with nothing done", async () => {
    expect(await ok("GET", "/api/welcome")).toEqual({
      show: true,
      first_plant: null,
      care_logged: false,
      reminders_on: false,
    });
  });

  it("names the first plant and where it lives", async () => {
    const r = await room("Kitchen");
    const p = await pot(r, { name: "Basil pot" });
    const made = await plant({ type: "site", id: p.sites[0]!.id }, { name: "Basil" });
    const view = await ok("GET", "/api/welcome");
    expect(view.first_plant).toEqual({
      id: made.id,
      name: "Basil",
      where: "Basil pot · Kitchen",
      scope: { type: "system", id: p.id },
    });
    expect(view.show).toBe(true);
  });

  it("an unplaced plant has no place", async () => {
    await plant(null, { name: "Loose" });
    const view = await ok("GET", "/api/welcome");
    expect(view.first_plant).toMatchObject({ name: "Loose", where: null, scope: null });
  });

  it("sees a care log", async () => {
    const r = await room();
    const p = await pot(r);
    const made = await plant({ type: "site", id: p.sites[0]!.id });
    await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: made.id, kind: "water" }, 201);
    expect((await ok("GET", "/api/welcome")).care_logged).toBe(true);
  });

  it("all three steps done closes the guide for good", async () => {
    const r = await room();
    const p = await pot(r);
    const made = await plant({ type: "site", id: p.sites[0]!.id });
    await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: made.id, kind: "water" }, 201);
    await t.db.insert(pushDevice).values({ endpoint: "https://push.example.test/w", p256dh: "k", auth: "a" });
    const view = await ok("GET", "/api/welcome");
    expect(view).toMatchObject({ show: false, care_logged: true, reminders_on: true });
    expect(await flag()).toBe(true);
    expect(view.first_plant).not.toBeNull();
  });

  it("hide closes it even with no plants, and leaves no Activity entry", async () => {
    const before = await logged();
    const res = await api("POST", "/api/welcome/hide");
    expect(res.statusCode).toBe(204);
    expect((await ok("GET", "/api/welcome")).show).toBe(false);
    expect(await flag()).toBe(true);
    expect(await logged()).toEqual(before);
  });

  it("show brings a hidden guide back, with no Activity entry", async () => {
    await api("POST", "/api/welcome/hide");
    const before = await logged();
    expect((await t.app.inject({ method: "POST", url: "/api/welcome/show" })).statusCode).toBe(401);
    const res = await api("POST", "/api/welcome/show");
    expect(res.statusCode).toBe(204);
    expect((await ok("GET", "/api/welcome")).show).toBe(true);
    expect(await flag()).toBe(false);
    expect(await logged()).toEqual(before);
  });

  it("an install that has data from the start does not show it", async () => {
    await t.db.delete(setting).where(eq(setting.key, "welcome_done"));
    await room();
    // What the migration does for a populated install.
    await t.db.insert(setting).values({ key: "welcome_done", value: true });
    expect((await ok("GET", "/api/welcome")).show).toBe(false);
  });
});
