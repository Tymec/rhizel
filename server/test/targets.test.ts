import type { SystemTargetView } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, reservoir, site } from "../src/db/schema.js";
import { effectiveLimits } from "../src/rules/targets.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, api, room, tote, pot, plant } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const byMetric = (list: SystemTargetView[], m: string) => list.find((x) => x.metric === m)!;

/** System B's sites drink from A's reservoir (a rack of totes on one tank). */
async function shareReservoir(a: string, b: string) {
  const [res] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, a));
  await t.db.update(site).set({ reservoirId: res!.id }).where(eq(site.systemId, b));
  return res!.id;
}

describe("targets", () => {
  it("come from the plants until the grower sets their own", async () => {
    const s = await tote(await room());
    await plant({ type: "site", id: s.sites[0]!.id });
    let list: SystemTargetView[] = await ok("GET", `/api/systems/${s.id}/targets`);
    expect(byMetric(list, "ph")).toMatchObject({ limits: { min: 5.8, max: 6.3 }, from: "plants", plants: [5.8, 6.3] });
    expect(byMetric(list, "air_c")).toMatchObject({ limits: {}, from: "none", plants: null });

    list = await ok("PUT", `/api/systems/${s.id}/targets`, { ph: { min: 5.8, max: 6.2 } });
    expect(byMetric(list, "ph")).toMatchObject({ limits: { min: 5.8, max: 6.2 }, from: "yours", plants: [5.8, 6.3] });
    const set = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "target.set"), eq(activity.targetId, s.id)));
    expect(set).toHaveLength(1);
    expect(set[0]!.actorLabel).toBe("You");

    list = await ok("PUT", `/api/systems/${s.id}/targets`, { ph: null });
    expect(byMetric(list, "ph")).toMatchObject({ from: "plants", limits: { min: 5.8, max: 6.3 } });
    expect(
      await t.db
        .select()
        .from(activity)
        .where(and(eq(activity.action, "target.reset"), eq(activity.targetId, s.id))),
    ).toHaveLength(1);
  });

  it("water temperature has built-in limits, the plants' range is only the band", async () => {
    const s = await tote(await room());
    let list: SystemTargetView[] = await ok("GET", `/api/systems/${s.id}/targets`);
    expect(byMetric(list, "water_c")).toMatchObject({
      limits: { min: 15, max: 24, crit_max: 26 },
      from: "built_in",
      plants: null,
    });
    await plant({ type: "site", id: s.sites[0]!.id });
    list = await ok("GET", `/api/systems/${s.id}/targets`);
    expect(byMetric(list, "water_c")).toMatchObject({ limits: { min: 15, max: 24, crit_max: 26 }, plants: [18, 23] });
    list = await ok("PUT", `/api/systems/${s.id}/targets`, { water_c: { min: 16, max: 25, crit_max: 27 } });
    expect(byMetric(list, "water_c")).toMatchObject({ limits: { min: 16, max: 25, crit_max: 27 }, from: "yours" });
  });

  it("humidity from the plants is only the chart band: only the grower's own raises alerts", async () => {
    const s = await tote(await room());
    await plant(
      { type: "site", id: s.sites[0]!.id },
      { name: "Monstera", species_id: "monstera-deliciosa", stage: "vegetative" },
    );
    let list: SystemTargetView[] = await ok("GET", `/api/systems/${s.id}/targets`);
    expect(byMetric(list, "humidity_pct").plants).not.toBeNull();
    expect(byMetric(list, "humidity_pct")).toMatchObject({ limits: {}, from: "none" });
    expect((await effectiveLimits(t.db, s.id, "humidity_pct")).limits).toEqual({});
    list = await ok("PUT", `/api/systems/${s.id}/targets`, { humidity_pct: { min: 40, max: 70 } });
    expect(byMetric(list, "humidity_pct")).toMatchObject({ limits: { min: 40, max: 70 }, from: "yours" });
  });

  it("a target with no limits goes back to the built-in ones instead of switching alerts off", async () => {
    const s = await tote(await room());
    await ok("PUT", `/api/systems/${s.id}/targets`, { water_c: { min: 16, max: 25 } });
    const list: SystemTargetView[] = await ok("PUT", `/api/systems/${s.id}/targets`, { water_c: {} });
    expect(byMetric(list, "water_c")).toMatchObject({ limits: { min: 15, max: 24, crit_max: 26 }, from: "built_in" });
    await ok("PUT", `/api/systems/${s.id}/targets`, { water_c: {} });
    expect((await effectiveLimits(t.db, s.id, "water_c")).from).toBe("built_in");
  });

  it("a reservoir shared by two systems has one set of water targets", async () => {
    const r = await room();
    const a = await tote(r, { name: "Rack tote" });
    const b = await tote(r, { name: "Second tote" });
    await shareReservoir(a.id, b.id);
    await plant({ type: "site", id: a.sites[0]!.id });
    await plant({ type: "site", id: b.sites[0]!.id }, { stage: "seedling" });
    const onB: SystemTargetView[] = await ok("GET", `/api/systems/${b.id}/targets`);
    // fruiting 5.8–6.3 and seedling 5.8–6.2 overlap
    expect(byMetric(onB, "ph")).toMatchObject({
      limits: { min: 5.8, max: 6.2 },
      set_on: { system_id: a.id, name: "Rack tote" },
    });
    expect(byMetric(onB, "air_c").set_on).toBeNull();
    const onA: SystemTargetView[] = await ok("GET", `/api/systems/${a.id}/targets`);
    expect(byMetric(onA, "ph")).toMatchObject({ limits: { min: 5.8, max: 6.2 }, set_on: null });

    const refused = await api("PUT", `/api/systems/${b.id}/targets`, { ph: { min: 5.5, max: 6.5 } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toContain("Rack tote");
    await ok("PUT", `/api/systems/${b.id}/targets`, { air_c: { min: 18, max: 28 } });
    await ok("PUT", `/api/systems/${a.id}/targets`, { ph: { min: 5.5, max: 6.5 } });
    expect(byMetric(await ok("GET", `/api/systems/${b.id}/targets`), "ph")).toMatchObject({
      limits: { min: 5.5, max: 6.5 },
      from: "yours",
    });
    expect((await effectiveLimits(t.db, b.id, "ph")).limits).toEqual({ min: 5.5, max: 6.5 });
  });

  it("a pot has no water targets but keeps air ones", async () => {
    const p = await pot(await room());
    const list: SystemTargetView[] = await ok("GET", `/api/systems/${p.id}/targets`);
    expect(list.map((x) => x.metric).sort()).toEqual(["air_c", "ec", "humidity_pct", "ph", "water_c"]);
  });

  it("refuses nonsense", async () => {
    const s = await tote(await room());
    expect((await api("PUT", `/api/systems/${s.id}/targets`, { ph: { min: 7, max: 6 } })).statusCode).toBe(400);
    expect((await api("PUT", `/api/systems/${s.id}/targets`, { level: { min: 1 } })).statusCode).toBe(400);
    expect((await api("GET", "/api/systems/00000000-0000-4000-8000-000000000000/targets")).statusCode).toBe(404);
  });
});
