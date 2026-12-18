import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { addMaintenance } from "../src/care/logs.js";
import { activity, binding, calibration, placement, plant, sample, species } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { potNode } from "./nodeHelpers.js";

// MG design, Dry level: a plant's own level, learned suggestions from readings taken just before waterings.

let t: TestApp;
const h = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
});
afterAll(async () => {
  await t?.close();
});

type Pot = Awaited<ReturnType<typeof potNode>>;
/** From one moment per file, so a time written and the same time expected never fall either side of a second. */
const BASE = Math.floor(Date.now() / 1000) * 1000;
const ago = (min: number) => new Date(BASE - min * 60_000);

/** A reading at `readMin` minutes ago, then a watering at `waterMin` minutes ago. */
async function watered(p: Pot, value: number, waterMin: number, readMin = waterMin + 30, quality = "ok") {
  await t.db.insert(sample).values({ time: ago(readMin), nodeId: p.nodeId, entityId: "soil_moisture", value, quality });
  await withActor(USER, () =>
    t.db.transaction((tx) =>
      addMaintenance(tx, {
        scope_type: "system",
        scope_id: p.systemId,
        kind: "water",
        at: ago(waterMin).toISOString(),
      }),
    ),
  );
}
/** Five waterings a day apart, the readings before them as given. */
async function five(p: Pot, values: number[], base = 60) {
  for (const [i, v] of values.entries()) await watered(p, v, base + (values.length - i) * 1440);
}
/** A soil pot whose probe has been on it for `days` (readings and waterings from before don't count). */
async function soilPot(days = 30) {
  const p = await potNode(t, { potType: "soil_pot" });
  await t.db
    .update(binding)
    .set({ validFrom: ago(days * 1440) })
    .where(eq(binding.nodeId, p.nodeId));
  return p;
}
const view = async (p: Pot) => (await h.ok("GET", `/api/plants/${p.plantId}`)).dry_level;
const suggestion = async (p: Pot) => (await view(p))?.suggestion ?? null;

describe("dry level", () => {
  it("is the species value, else 30", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    expect(await view(p)).toMatchObject({ pct: 30, source: "default", species_pct: null, suggestion: null });
    await t.db.execute(sql`UPDATE species SET data = jsonb_set(data, '{profiles,default,dry_pct}', '45')
      WHERE id = (SELECT species_id FROM plant WHERE id = ${p.plantId})`);
    expect(await view(p)).toMatchObject({ pct: 45, source: "species", species_pct: 45 });
    await t.db.execute(sql`UPDATE species SET data = data #- '{profiles,default,dry_pct}'`);
  });

  it("a second plant in the pot gets no dry_level, a plant outside a soil pot none either", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const second = await h.plant({ type: "site", id: p.siteId });
    // Placed on the same day: the later placement makes it the second (equal times would fall back to the id).
    await t.db.update(placement).set({ validFrom: new Date() }).where(eq(placement.plantId, second.id));
    expect((await h.ok("GET", `/api/plants/${p.plantId}`)).dry_level).not.toBeNull();
    expect((await h.ok("GET", `/api/plants/${second.id}`)).dry_level).toBeNull();
    const loose = await h.plant(null);
    expect((await h.ok("GET", `/api/plants/${loose.id}`)).dry_level).toBeNull();
    const dwc = await potNode(t, { potType: "kratky" });
    expect((await h.ok("GET", `/api/plants/${dwc.plantId}`)).dry_level).toBeNull();
  });
});

describe("soil moisture", () => {
  const moisture = async (id: string | null) => (await h.ok("GET", `/api/plants/${id}`)).soil_moisture;

  it("is the pot's newest reading since the probe went on it, with whether it was calibrated", async () => {
    const p = await soilPot(2);
    expect(await moisture(p.plantId)).toEqual({
      value: null,
      unit: "%",
      at: null,
      calibrated: false,
      node_id: p.nodeId,
      entity_id: "soil_moisture",
      source: "node",
      device_id: null,
      device_name: null,
      stale: false,
    });
    // From before the probe was on this pot: doesn't count.
    await t.db
      .insert(sample)
      .values({ time: ago(3 * 1440), nodeId: p.nodeId, entityId: "soil_moisture", value: 12, quality: "ok" });
    expect((await moisture(p.plantId)).value).toBeNull();
    await t.db
      .insert(sample)
      .values({ time: ago(60), nodeId: p.nodeId, entityId: "soil_moisture", value: 41.5, quality: "ok" });
    expect(await moisture(p.plantId)).toEqual({
      value: 41.5,
      unit: "%",
      at: ago(60).toISOString(),
      calibrated: true,
      node_id: p.nodeId,
      entity_id: "soil_moisture",
      source: "node",
      device_id: null,
      device_name: null,
      stale: false,
    });
    await t.db
      .insert(sample)
      .values({ time: ago(5), nodeId: p.nodeId, entityId: "soil_moisture", value: 55, quality: "uncalibrated" });
    expect(await moisture(p.plantId)).toMatchObject({ value: 55, at: ago(5).toISOString(), calibrated: false });
    // A faulty or warming-up reading says nothing about calibration: the newest one that carries a count stays.
    await t.db.insert(sample).values([
      { time: ago(3), nodeId: p.nodeId, entityId: "soil_moisture", value: 60, quality: "ok" },
      { time: ago(2), nodeId: p.nodeId, entityId: "soil_moisture", value: 0, quality: "fault" },
      { time: ago(1), nodeId: p.nodeId, entityId: "soil_moisture", value: 99, quality: "warming_up" },
    ]);
    expect(await moisture(p.plantId)).toMatchObject({ value: 60, at: ago(3).toISOString(), calibrated: true });

    // Every plant in the pot sees it; a list leaves it out.
    const second = await h.plant({ type: "site", id: p.siteId });
    expect(await moisture(second.id)).toMatchObject({ value: 60 });
    const list = (await h.ok("GET", `/api/plants?system_id=${p.systemId}`)) as { id: string; soil_moisture: unknown }[];
    expect(list.find((x) => x.id === p.plantId)?.soil_moisture).toBeNull();
  });

  it("is null outside a soil pot with a moisture probe", async () => {
    const loose = await h.plant(null);
    expect(await moisture(loose.id)).toBeNull();
    const kratky = await potNode(t, { potType: "kratky" });
    expect(await moisture(kratky.plantId)).toBeNull();
  });
});

describe("suggestion", () => {
  it("none before 5 waterings with readings", async () => {
    const p = await soilPot();
    await five(p, [37, 38, 38, 39]);
    expect(await suggestion(p)).toBeNull();
  });

  it("readings 37, 38, 38, 39, 40 with level 30 suggest 38", async () => {
    const p = await soilPot();
    await five(p, [37, 38, 38, 39, 40]);
    expect(await suggestion(p)).toEqual({ pct: 38, median_of: 5 });
  });

  it("a median 33 with level 30 suggests nothing", async () => {
    const p = await soilPot();
    await five(p, [32, 33, 33, 33, 34]);
    expect(await suggestion(p)).toBeNull();
  });

  it("a reading 5 min before a watering doesn't count", async () => {
    const p = await soilPot();
    await watered(p, 40, 6 * 1440, 6 * 1440 + 5);
    await five(p, [37, 38, 38, 39]);
    expect(await suggestion(p)).toBeNull();
  });

  it("an uncalibrated reading doesn't count", async () => {
    const p = await soilPot();
    await watered(p, 40, 6 * 1440, 6 * 1440 + 30, "uncalibrated");
    await five(p, [37, 38, 38, 39]);
    expect(await suggestion(p)).toBeNull();
  });

  it("readings from before the latest calibration don't count", async () => {
    const p = await soilPot();
    await five(p, [37, 38, 38, 39, 40]);
    expect(await suggestion(p)).not.toBeNull();
    // Recalibrated three days ago: only the newest two waterings' readings are after it.
    await t.db
      .insert(calibration)
      .values({ nodeId: p.nodeId, entityId: "soil_moisture", time: ago(3 * 1440 + 100), points: [] });
    expect(await suggestion(p)).toBeNull();
  });

  it("a reading more than 24 h before its watering doesn't count", async () => {
    const p = await soilPot();
    await watered(p, 40, 6 * 1440, 6 * 1440 + 25 * 60);
    await five(p, [37, 38, 38, 39]);
    expect(await suggestion(p)).toBeNull();
  });

  it("only readings and waterings since the probe came to this pot count", async () => {
    // Moved here two days ago: the three waterings before (and the readings the node took elsewhere) don't count.
    const p = await soilPot(2);
    await five(p, [37, 38, 38, 39, 40]);
    expect(await suggestion(p)).toBeNull();
    await t.db
      .update(binding)
      .set({ validFrom: ago(30 * 1440) })
      .where(eq(binding.nodeId, p.nodeId));
    expect(await suggestion(p)).not.toBeNull();
  });

  it("a list of plants leaves the suggestion out; the plant itself has it", async () => {
    const p = await soilPot();
    await five(p, [37, 38, 38, 39, 40]);
    expect(await suggestion(p)).not.toBeNull();
    const list = (await h.ok("GET", `/api/plants?system_id=${p.systemId}`)) as { id: string; dry_level: unknown }[];
    expect(list.find((x) => x.id === p.plantId)?.dry_level).toMatchObject({ pct: 30, suggestion: null });
  });

  it("dismiss hides it until 5 more waterings", async () => {
    const p = await soilPot();
    await five(p, [37, 38, 38, 39, 40]);
    await h.ok("POST", `/api/plants/${p.plantId}/dry-level/dismiss`, {});
    expect(await suggestion(p)).toBeNull();
    const again = await h.api("POST", `/api/plants/${p.plantId}/dry-level/dismiss`, {});
    expect(again.statusCode).toBe(404);
    // Pretend the dismissal was an hour ago, then water five more times since.
    await t.db
      .update(plant)
      .set({ drySuggestAfter: ago(120) })
      .where(eq(plant.id, p.plantId!));
    for (const [i, min] of [100, 85, 70, 55, 40].entries()) {
      await watered(p, 41 + i, min, min + 12);
      if (i < 4) expect(await suggestion(p)).toBeNull();
    }
    expect(await suggestion(p)).toMatchObject({ median_of: 5 });
  });

  it("accept sets the plant's stage override to 38 and the effective level becomes 38", async () => {
    const p = await soilPot();
    await five(p, [37, 38, 38, 39, 40]);
    const before = await h.ok("GET", `/api/plants/${p.plantId}`);
    const out = await h.ok("POST", `/api/plants/${p.plantId}/dry-level/accept`, {});
    expect(out.care_overrides[before.stage.stage]).toMatchObject({ dry_pct: 38 });
    expect(out.dry_level).toMatchObject({ pct: 38, source: "plant", suggestion: null });
    const [row] = await t.db.select().from(plant).where(eq(plant.id, p.plantId!));
    expect(row?.drySuggestAfter).not.toBeNull();
    const none = await h.api("POST", `/api/plants/${p.plantId}/dry-level/accept`, {});
    expect(none.statusCode).toBe(404);
  });

  it("accept logs one Activity entry, the dry level, not a plant change as well", async () => {
    const p = await soilPot();
    await five(p, [37, 38, 38, 39, 40]);
    await h.ok("POST", `/api/plants/${p.plantId}/dry-level/accept`, {});
    const rows = await t.db.select().from(activity).where(eq(activity.targetId, p.plantId!));
    expect(rows.filter((r) => r.action === "plant.dry_level")).toHaveLength(1);
    expect(rows.filter((r) => r.action === "plant.update" && JSON.stringify(r.data).includes("dry_pct"))).toHaveLength(
      0,
    );
  });

  it("with suggest_dry_levels off there is none and levels set stay", async () => {
    const p = await soilPot();
    await t.db
      .update(plant)
      .set({ careOverrides: { default: { dry_pct: 40 } } })
      .where(eq(plant.id, p.plantId!));
    await five(p, [55, 56, 56, 57, 58]);
    expect(await suggestion(p)).not.toBeNull();
    await h.ok("PATCH", "/api/settings", { suggest_dry_levels: false });
    try {
      expect(await view(p)).toMatchObject({ pct: 40, source: "plant", suggestion: null });
      expect((await h.api("POST", `/api/plants/${p.plantId}/dry-level/accept`, {})).statusCode).toBe(404);
    } finally {
      await h.ok("PATCH", "/api/settings", { suggest_dry_levels: true });
    }
    expect((await h.ok("GET", "/api/settings")).suggest_dry_levels).toBe(true);
  });
});

void species;
