import { addDays, todayIn } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, careRule, plantRecovery } from "../src/db/schema.js";
import { logSettled } from "../src/plants/recovery.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

// Care modifiers (design 2026-11-24): settling in, resting, display plants.
let t: TestApp;
const { ok, api, room, pot, vessel } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
const today = () => todayIn("UTC");

type Kind = {
  kind: string;
  due: string | null;
  every_days: number | null;
  state: string;
  paused: unknown;
  hint: unknown;
};
async function care(type: string, id: string): Promise<Kind[]> {
  const groups = await ok("GET", `/api/care/status?scope_type=${type}&scope_id=${id}`);
  return groups.find((g: { scope: { type: string } }) => g.scope.type === type).kinds;
}
const kind = (ks: Kind[], k: string) => ks.find((x) => x.kind === k)!;
async function tasksFor(id: string) {
  const all = await ok("GET", "/api/tasks?days=365");
  return all.filter((x: { scope: { id: string } }) => x.scope.id === id).map((x: { kind: string }) => x.kind);
}
const monstera = (extra: object = {}) => ({
  name: "Monstera",
  species_id: "monstera-deliciosa",
  origin: "bought",
  acquired_at: addDays(today(), -60),
  ...extra,
});
async function potted(extra: object = {}) {
  const s = await pot(await room());
  const p = await ok("POST", "/api/plants", monstera({ target: { type: "site", id: s.sites[0]!.id }, ...extra }), 201);
  return { sys: s, plant: p };
}
const plantView = (id: string) => ok("GET", `/api/plants/${id}`);
const recoveries = (plantId: string) => t.db.select().from(plantRecovery).where(eq(plantRecovery.plantId, plantId));

describe("settling in", () => {
  it("a back-dated repot on the plant starts it at the log's time, with the species' length", async () => {
    const { sys, plant } = await potted();
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "plant", scope_id: plant.id, kind: "repot", at: daysAgo(6) },
      201,
    );
    const v = await plantView(plant.id);
    expect(v.recovery).toMatchObject({ day: 7, days: 35, reason: "repot" });
    expect(v.modifiers).toEqual(["settling"]);
    expect(v.last_repot).toBeTruthy();

    // The pot's feeding is paused until the end, watering gets the hint and isn't late.
    const ks = await care("system", sys.id);
    expect(kind(ks, "fertilize")).toMatchObject({
      due: null,
      state: "none",
      paused: { reason: "settling", until: todayIn("UTC", new Date(v.recovery.ends_at)) },
    });
    expect(kind(ks, "water").hint).toBe("Only when the top few cm are dry");
    expect(kind(ks, "water").state).not.toBe("overdue");
    expect(await tasksFor(sys.id)).not.toContain("fertilize");
  });

  it("a repot logged on the pot settles every plant in it", async () => {
    const { sys, plant } = await potted();
    const p2 = await ok(
      "POST",
      "/api/plants",
      monstera({ name: "Second", target: { type: "site", id: sys.sites[0]!.id } }),
      201,
    );
    await ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "repot" }, 201);
    expect((await plantView(plant.id)).modifiers).toEqual(["settling"]);
    expect((await plantView(p2.id)).modifiers).toEqual(["settling"]);
  });

  it("a second start while settling lengthens the same period", async () => {
    const { plant } = await potted();
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "plant", scope_id: plant.id, kind: "repot", at: daysAgo(10) },
      201,
    );
    await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: plant.id, kind: "repot" }, 201);
    const rows = await recoveries(plant.id);
    expect(rows).toHaveLength(1);
    expect((await plantView(plant.id)).recovery).toMatchObject({ day: 11, days: 45 });
  });

  it("adding a division settles it from the acquired date by default; cuttings and opt-outs don't", async () => {
    const div = await ok(
      "POST",
      "/api/plants",
      monstera({ origin: "division", acquired_at: addDays(today(), -2) }),
      201,
    );
    expect(div.recovery).toMatchObject({ day: 3, reason: "division" });
    const cut = await ok("POST", "/api/plants", monstera({ origin: "cutting" }), 201);
    expect(cut.recovery).toBeNull();
    const cutOn = await ok(
      "POST",
      "/api/plants",
      monstera({ origin: "cutting", settling_in: true, acquired_at: today() }),
      201,
    );
    expect(cutOn.recovery).toMatchObject({ reason: "cutting" });
    const off = await ok("POST", "/api/plants", monstera({ origin: "division", settling_in: false }), 201);
    expect(off.recovery).toBeNull();
    const shown = await ok("POST", "/api/plants", monstera({ origin: "division", tracking: "display" }), 201);
    expect(shown.recovery).toBeNull();
  });

  it("moving to a different medium starts it; the same medium doesn't", async () => {
    const r = await room();
    const jar = await vessel(r, { kind: "jar", medium: "water", name: "Jar" });
    const jar2 = await vessel(r, { kind: "jar", medium: "water", name: "Jar 2" });
    const p = await ok(
      "POST",
      "/api/plants",
      monstera({ origin: "cutting", target: { type: "vessel", id: jar.id } }),
      201,
    );
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "vessel", id: jar2.id } });
    expect((await plantView(p.id)).recovery).toBeNull();
    const s = await pot(r);
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "site", id: s.sites[0]!.id } });
    expect((await plantView(p.id)).recovery).toMatchObject({ day: 1, reason: "medium_change" });
  });

  it("extend and end by hand, logged; the timeline shows start and end", async () => {
    const { plant } = await potted();
    await ok("POST", `/api/plants/${plant.id}/recovery`, { action: "start" });
    const ext = await ok("POST", `/api/plants/${plant.id}/recovery`, { action: "extend" });
    expect(ext.recovery).toMatchObject({ days: 42, reason: "manual" });
    const ended = await ok("POST", `/api/plants/${plant.id}/recovery`, { action: "end" });
    expect(ended.recovery).toBeNull();
    expect(ended.modifiers).toEqual([]);
    const again = await api("POST", `/api/plants/${plant.id}/recovery`, { action: "end" });
    expect(again.statusCode).toBe(409);
    const acts = await t.db.select().from(activity).where(eq(activity.targetId, plant.id));
    expect(acts.map((a) => a.action)).toEqual(
      expect.arrayContaining(["plant.recovery_start", "plant.recovery_update", "plant.recovery_end"]),
    );
    const events = await ok("GET", `/api/plants/${plant.id}/timeline`);
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(
      expect.arrayContaining(["recovery_start", "recovery_end"]),
    );
  });

  it("deleting the repot log removes the period it started", async () => {
    const { plant } = await potted();
    const m = await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: plant.id, kind: "repot" }, 201);
    expect(await recoveries(plant.id)).toHaveLength(1);
    await ok("DELETE", `/api/maintenance/${m.id}`, undefined, 204);
    expect(await recoveries(plant.id)).toEqual([]);
    expect((await plantView(plant.id)).recovery).toBeNull();
  });

  it("the natural end is logged once by the system and feeding resumes from that day", async () => {
    const { sys, plant } = await potted();
    // The pot's reminders started long ago, so feeding would be overdue without the resume.
    await t.db
      .update(careRule)
      .set({ anchorAt: new Date(daysAgo(60)) })
      .where(eq(careRule.scopeId, sys.id));
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "plant", scope_id: plant.id, kind: "repot", at: daysAgo(40) },
      201,
    );
    expect((await plantView(plant.id)).recovery).toBeNull();
    await logSettled(t.db);
    await logSettled(t.db);
    const ends = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.targetId, plant.id), eq(activity.action, "plant.recovery_end")));
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ actorType: "system" });
    // Ended 5 days ago: the 28-day feeding counts from then, so it isn't overdue.
    const f = kind(await care("system", sys.id), "fertilize");
    expect(f.paused).toBeNull();
    expect(f.due).toBe(addDays(addDays(today(), -5), 28));
  });
});

describe("resting", () => {
  it("stage dormant pauses feeding and stretches watering ×1.5", async () => {
    const { sys, plant } = await potted();
    await ok("POST", `/api/plants/${plant.id}/stage`, { stage: "dormant" });
    expect((await plantView(plant.id)).modifiers).toEqual(["resting"]);
    const ks = await care("system", sys.id);
    expect(kind(ks, "fertilize").paused).toMatchObject({ reason: "resting", until: null });
    expect(kind(ks, "water").every_days).toBe(11); // 7 × 1.5, rounded
  });

  it("a species' dormant profile sets the watering interval instead", async () => {
    const s = await pot(await room());
    const ficus = await ok(
      "POST",
      "/api/plants",
      {
        name: "Ficus",
        species_id: "ficus-microcarpa",
        origin: "bought",
        stage: "dormant",
        target: { type: "site", id: s.sites[0]!.id },
      },
      201,
    );
    expect((await plantView(ficus.id)).modifiers).toEqual(["resting"]);
    expect(kind(await care("system", s.id), "water").every_days).toBe(7);
  });
});

describe("display plants", () => {
  it("a pot with only display plants has no watering or feeding; reminders set by hand still run", async () => {
    const { sys, plant } = await potted({ tracking: "display", name: "Terrarium" });
    expect((await plantView(plant.id)).modifiers).toEqual(["display"]);
    const ks = await care("system", sys.id);
    expect(kind(ks, "water").paused).toMatchObject({ reason: "display" });
    expect(kind(ks, "fertilize").paused).toMatchObject({ reason: "display" });
    const tasks = await tasksFor(sys.id);
    expect(tasks).not.toContain("water");
    expect(tasks).toContain("check");
  });

  it("a growing plant in the same pot keeps the watering", async () => {
    const { sys } = await potted({ tracking: "display" });
    await ok("POST", "/api/plants", monstera({ name: "Grows", target: { type: "site", id: sys.sites[0]!.id } }), 201);
    const ks = await care("system", sys.id);
    expect(kind(ks, "water").paused).toBeNull();
    expect(kind(ks, "fertilize").paused).toBeNull();
  });

  it("a jar keeps its change-water reminder; tracking can be switched and is logged", async () => {
    const jar = await vessel(await room(), { kind: "jar", medium: "water", name: "Leaf jar" });
    const leaf = await ok(
      "POST",
      "/api/plants",
      monstera({ name: "Leaf", tracking: "display", target: { type: "vessel", id: jar.id } }),
      201,
    );
    expect(leaf.tracking).toBe("display");
    expect(kind(await care("vessel", jar.id), "change_water").paused).toBeNull();
    const full = await ok("PATCH", `/api/plants/${leaf.id}`, { tracking: "full" });
    expect(full.tracking).toBe("full");
    const [upd] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.targetId, leaf.id), eq(activity.action, "plant.update")));
    expect(upd!.data).toMatchObject({ changes: { tracking: ["display", "full"] } });
  });
});

describe("small follow-ups", () => {
  it("tasks of a settling plant's pot carry a settling badge", async () => {
    const { sys, plant } = await potted({ name: "Badge Monstera" });
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "plant", scope_id: plant.id, kind: "repot", at: daysAgo(6) },
      201,
    );
    const all = await ok("GET", "/api/tasks?days=365");
    const water = all.find((x: { kind: string; scope: { id: string } }) => x.kind === "water" && x.scope.id === sys.id);
    expect(water.settling).toEqual({ plant: "Badge Monstera", day: 7, days: 35 });
    const check = all.find((x: { kind: string; scope: { id: string } }) => x.kind === "check" && x.scope.id === sys.id);
    expect(check.settling).toEqual({ plant: "Badge Monstera", day: 7, days: 35 });
  });

  it("vases are vessels with the jar's reminders; vessels count display plants apart", async () => {
    const vase = await vessel(await room(), { kind: "vase", medium: "water", name: "Vase" });
    expect(kind(await care("vessel", vase.id), "change_water").every_days).toBe(5);
    await ok(
      "POST",
      "/api/plants",
      monstera({ name: "Leaf", tracking: "display", target: { type: "vessel", id: vase.id } }),
      201,
    );
    await ok(
      "POST",
      "/api/plants",
      monstera({ name: "Cutting", origin: "cutting", target: { type: "vessel", id: vase.id } }),
      201,
    );
    expect(await ok("GET", `/api/vessels/${vase.id}`)).toMatchObject({
      kind: "vase",
      plant_count: 2,
      display_count: 1,
    });
  });
});
