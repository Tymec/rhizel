import { readFileSync } from "node:fs";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { product, purchase, seedPacket, setting, wish } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room, ok } = careApi(() => t);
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
const wipe = async () => {
  await t.db.execute(sql`TRUNCATE "location", "plant", "harvest" CASCADE`);
  await t.db.delete(purchase);
  await t.db.delete(product);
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

  it("an install with only a shelf, packets or wishes skips the guide too", async () => {
    await wipe();
    const [sp] = await t.db.execute(sql`SELECT id FROM "species" LIMIT 1`);
    const cases: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      [
        "product",
        () => t.db.insert(product).values({ name: "Only", productRole: "nutrient", unit: "ml" }),
        () => t.db.delete(product),
      ],
      [
        "packet",
        () => t.db.insert(seedPacket).values({ speciesId: String(sp?.id), countKind: "unknown" }),
        () => t.db.delete(seedPacket),
      ],
      ["wish", () => t.db.insert(wish).values({ speciesText: "Basil", form: "seeds" }), () => t.db.delete(wish)],
    ];
    for (const [, add, drop] of cases) {
      await clear();
      await run();
      expect(await read("welcome_done")).toBe(false); // the baseline: nothing there, so the guide would show
      await clear();
      await add();
      await run();
      expect(await read("welcome_done")).toBe(true);
      await drop();
    }
  });

  it("harvest values count as costs; a species of the grower's own skips the guide", async () => {
    await wipe();
    await clear();
    await run();
    expect((await read("extras")) as { costs: boolean }).toMatchObject({ costs: false });
    expect(await read("welcome_done")).toBe(false);
    const plant = (await ok(
      "POST",
      "/api/plants",
      {
        name: "Chili",
        species_id: "ficus-microcarpa",
        origin: "bought",
        new_home: { kind: "soil_pot", room_name: "Home" },
      },
      201,
    )) as { id: string };
    await t.db.execute(
      sql`INSERT INTO "harvest" ("plant_id", "time", "count", "value_minor") VALUES (${plant.id}, now(), 1, 250)`,
    );
    await clear();
    await run();
    expect(((await read("extras")) as { costs: boolean }).costs).toBe(true);
    await wipe();
    await t.db.execute(sql`INSERT INTO "species" ("id", "source", "data") VALUES ('my-own', 'user', '{}'::jsonb)`);
    await clear();
    await run();
    expect(await read("welcome_done")).toBe(true);
    await t.db.execute(sql`DELETE FROM "species" WHERE id = 'my-own'`);
  });

  it("runs twice without error and never overwrites a stored row", async () => {
    await clear();
    await room();
    await t.db
      .insert(setting)
      .values({ key: "extras", value: { costs: false, supplies: true, nodes: true, assistants: true } });
    await run();
    await run();
    expect(await read("extras")).toEqual({ costs: false, supplies: true, nodes: true, assistants: true });
    expect(await read("welcome_done")).toBe(true);
  });
});
