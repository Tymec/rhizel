import { readFileSync } from "node:fs";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { product, purchase, setting } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const statements = readFileSync(new URL("../drizzle/0028_start_settings.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);

const run = async () => {
  for (const s of statements) await t.db.execute(sql.raw(s));
};
const clear = () => t.db.delete(setting).where(inArray(setting.key, ["extras", "welcome_done"]));
const read = async (key: string) => (await t.db.select().from(setting).where(eq(setting.key, key)))[0]?.value;

describe("0028 start settings", () => {
  it("an empty install gets everything off and the guide on", async () => {
    await clear();
    await run();
    expect(await read("extras")).toEqual({ costs: false, supplies: false, nodes: false, assistants: false });
    expect(await read("welcome_done")).toBe(false);
  });

  it("an install with data keeps what it uses and skips the guide", async () => {
    await clear();
    await t.db.insert(product).values({ name: "Seaweed feed", productRole: "nutrient", unit: "ml" });
    await t.db.insert(purchase).values({ boughtOn: "2026-01-01" });
    await room();
    await run();
    expect(await read("extras")).toEqual({ costs: true, supplies: true, nodes: false, assistants: false });
    expect(await read("welcome_done")).toBe(true);
  });

  it("runs twice without error and never overwrites a stored row", async () => {
    await t.db.delete(setting).where(eq(setting.key, "extras"));
    await t.db
      .insert(setting)
      .values({ key: "extras", value: { costs: false, supplies: true, nodes: true, assistants: true } });
    await run();
    await run();
    expect(await read("extras")).toEqual({ costs: false, supplies: true, nodes: true, assistants: true });
    expect(await read("welcome_done")).toBe(true);
  });
});
