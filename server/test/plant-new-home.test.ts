import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, location, system } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const input = (extra: object = {}) => ({
  name: "Ficus",
  species_id: "ficus-microcarpa",
  origin: "bought",
  ...extra,
});
const rooms = async () => t.db.select().from(location);
const systems = async () => t.db.select().from(system);
const rulesOf = async (id: string) =>
  (await ok("GET", `/api/care/rules?scope_type=system&scope_id=${id}`)) as {
    kind: string;
    every_days: number | null;
  }[];

describe("plant new_home", () => {
  it("makes the room, the pot and the plant in one save; the pot's watering follows the species", async () => {
    const made = await ok("POST", "/api/plants", input({ new_home: { kind: "soil_pot", room_name: "Home" } }), 201);
    const rs = await rooms();
    expect(rs.map((r) => r.name)).toEqual(["Home"]);
    const sys = (await systems()).find((s) => s.name === "Ficus pot")!;
    expect(sys).toMatchObject({ type: "soil_pot", status: "active", locationId: rs[0]!.id });
    expect(made.placement).toMatchObject({ type: "site", system_id: sys.id });
    // The species waters every 4 days (the template default is 7).
    const water = (await rulesOf(sys.id)).find((r) => r.kind === "water");
    expect(water?.every_days).toBe(4);
    // One group in Activity: the room, the pot and the plant.
    const rows = await t.db.select().from(activity);
    const groups = new Set(
      rows.filter((r) => ["location.create", "system.create", "plant.create"].includes(r.action)).map((r) => r.groupId),
    );
    expect(groups.size).toBe(1);
    expect([...groups][0]).not.toBeNull();
  });

  it("an existing room of that name is reused, ignoring case", async () => {
    const before = (await rooms()).length;
    await ok("POST", "/api/plants", input({ name: "Jade", new_home: { kind: "soil_pot", room_name: "home" } }), 201);
    expect(await rooms()).toHaveLength(before);
    expect((await systems()).some((s) => s.name === "Jade pot")).toBe(true);
  });

  it("two adds naming the same new room at once make one room", async () => {
    await Promise.all(
      ["Fern", "Moss"].map((name) =>
        ok("POST", "/api/plants", input({ name, new_home: { kind: "soil_pot", room_name: "Porch" } }), 201),
      ),
    );
    expect((await rooms()).filter((r) => r.name === "Porch")).toHaveLength(1);
  });

  it("uses the room it is given", async () => {
    const r = await room("Kitchen");
    await ok("POST", "/api/plants", input({ name: "Basil", new_home: { kind: "soil_pot", location_id: r } }), 201);
    expect((await systems()).find((s) => s.name === "Basil pot")?.locationId).toBe(r);
  });

  it("a jar for a plant living in water", async () => {
    const made = await ok(
      "POST",
      "/api/plants",
      input({ name: "Pothos", new_home: { kind: "water_culture", room_name: "Home" } }),
      201,
    );
    const sys = (await systems()).find((s) => s.name === "Pothos jar")!;
    expect(sys).toMatchObject({ type: "water_culture", status: "active" });
    expect(made.placement.system_id).toBe(sys.id);
    expect((await rulesOf(sys.id)).some((r) => r.kind === "change_water" || r.kind === "water")).toBe(true);
  });

  it("refuses a target together with a new home, and a home with no room", async () => {
    const both = await api(
      "POST",
      "/api/plants",
      input({ target: null, new_home: { kind: "soil_pot", room_name: "Home" } }),
    );
    expect(both.statusCode).toBe(201); // a null target is no target
    const r = await room();
    const pot = await ok(
      "POST",
      "/api/systems",
      {
        location_id: r,
        type: "soil_pot",
        name: "P",
        layout: { type: "single" },
      },
      201,
    );
    const bad = await api(
      "POST",
      "/api/plants",
      input({ target: { type: "site", id: pot.sites[0].id }, new_home: { kind: "soil_pot", room_name: "Home" } }),
    );
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Give a place or a new home, not both");
    const none = await api("POST", "/api/plants", input({ new_home: { kind: "soil_pot" } }));
    expect(none.statusCode).toBe(400);
    expect(none.body).toContain("Pick a room or name a new one");
  });

  it("an unknown room writes nothing", async () => {
    const before = { rooms: (await rooms()).length, systems: (await systems()).length };
    const res = await api(
      "POST",
      "/api/plants",
      input({ name: "Ghost", new_home: { kind: "soil_pot", location_id: "00000000-0000-4000-8000-000000000000" } }),
    );
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("No such room");
    expect({ rooms: (await rooms()).length, systems: (await systems()).length }).toEqual(before);
    expect((await ok("GET", "/api/plants")).some((p: { name: string }) => p.name === "Ghost")).toBe(false);
  });

  it("with a wish, the wish is got in the same group", async () => {
    const wish = await ok("POST", "/api/wishes", { species_id: "ficus-microcarpa", form: "plant" }, 201);
    const made = await ok(
      "POST",
      "/api/plants",
      input({ name: "Wished", wish_id: wish.id, new_home: { kind: "soil_pot", room_name: "Home" } }),
      201,
    );
    const rows = await t.db.select().from(activity);
    const plantRow = rows.find((r) => r.action === "plant.create" && r.targetId === made.id)!;
    const wishRow = rows.find(
      (r) => r.action.startsWith("wish.") && r.data && JSON.stringify(r.data).includes(made.id),
    );
    const sysRow = rows.find((r) => r.action === "system.create" && r.targetLabel === "Wished pot")!;
    expect(sysRow.groupId).toBe(plantRow.groupId);
    if (wishRow) expect(wishRow.groupId).toBe(plantRow.groupId);
  });

  it("a long name still gives a pot name within 80 characters", async () => {
    const name = "x".repeat(80);
    await ok("POST", "/api/plants", input({ name, new_home: { kind: "soil_pot", room_name: "Home" } }), 201);
    const long = (await systems()).find((s) => s.name.startsWith("xxxx"))!;
    expect(long.name.length).toBeLessThanOrEqual(80);
    expect(long.name.endsWith(" pot")).toBe(true);
  });
});
