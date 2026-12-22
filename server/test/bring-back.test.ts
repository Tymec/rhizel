import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Occupancy } from "../src/costs/occupancy.js";
import { careRule, task } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, pot, plant, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

const site = (s: { sites: { id: string }[] }, i = 0) => ({ type: "site" as const, id: s.sites[i]!.id });
const end = (id: string) => ok("POST", `/api/plants/${id}/end`, { status: "dead", reason: "Root rot" });
const back = (id: string, body: object = {}) => api("POST", `/api/plants/${id}/bring-back`, body);
const issue = async (id: string, name: string) =>
  (await ok("POST", `/api/plants/${id}/health-issues`, { kind: "pest", name, severity: "low" }, 201)).id as string;
const issues = async (id: string) =>
  (await ok("GET", `/api/plants/${id}/health-issues`)) as {
    name: string;
    resolved_at: string | null;
    note: string | null;
  }[];
const kinds = async (id: string) =>
  ((await ok("GET", `/api/plants/${id}/timeline`)) as { kind: string }[]).map((e) => e.kind);

describe("undo", () => {
  it("restores the place and reopens only the issues ending resolved", async () => {
    const s = await tote(await room());
    const p = await plant(site(s));
    const old = await issue(p.id, "Aphids");
    await ok("POST", `/api/plants/${p.id}/health-issues/${old}/resolve`, {});
    await issue(p.id, "Thrips");
    const before = await ok("GET", `/api/plants/${p.id}`);
    await end(p.id);
    await issue(p.id, "Noted after"); // resolved at once: the plant had ended

    const res = await back(p.id, { undo: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().plant).toMatchObject({ status: "alive", ended_at: null, end_reason: null });
    expect(res.json().plant.placement).toEqual(before.placement);
    const byName = Object.fromEntries((await issues(p.id)).map((i) => [i.name, i]));
    expect(byName.Thrips).toMatchObject({ resolved_at: null, note: null });
    expect(byName.Aphids!.resolved_at).not.toBeNull();
    expect(byName["Noted after"]!.resolved_at).not.toBeNull();
    expect(await kinds(p.id)).not.toContain("ended");
  });

  it("refuses when the spot was taken meanwhile, and leaves the plant ended", async () => {
    const s = await tote(await room());
    const p = await plant(site(s));
    await end(p.id);
    const other = await plant(site(s), { name: "Mint" });
    const res = await back(p.id, { undo: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toContain("Mint");
    expect((await ok("GET", `/api/plants/${p.id}`)).status).toBe("dead");
    expect((await ok("GET", `/api/plants/${other.id}`)).status).toBe("alive");
  });
});

describe("bring back later", () => {
  it("comes back not placed, keeps issues resolved and shows both in history", async () => {
    const s = await tote(await room());
    const p = await plant(site(s));
    await issue(p.id, "Thrips");
    await end(p.id);
    const res = await back(p.id);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().plant).toMatchObject({ status: "alive", placement: null });
    expect((await issues(p.id))[0]!.resolved_at).not.toBeNull();
    const k = await kinds(p.id);
    expect(k).toContain("ended");
    expect(k).toContain("brought_back");
    // Ending closed the placement; it isn't also "taken out".
    expect(k.filter((x) => x === "placement")).toHaveLength(1);
  });

  it("starts care from today: reminder clocks restart and late one-off tasks are skipped", async () => {
    const p = await plant(null);
    const rule = await api("POST", "/api/care/rules", {
      scope_type: "plant",
      scope_id: p.id,
      kind: "custom",
      every_days: 3,
      text: "Turn",
    });
    expect(rule.statusCode, rule.body).toBeLessThan(300);
    const long = new Date("2026-01-01T00:00:00Z");
    await t.db.update(careRule).set({ anchorAt: long }).where(eq(careRule.scopeId, p.id));
    await t.db.insert(task).values({
      scopeType: "plant",
      scopeId: p.id,
      kind: "custom",
      text: "Late",
      due: "2026-01-05",
      source: "one_off",
    });
    await end(p.id);
    expect((await back(p.id)).statusCode).toBe(200);
    const rules = await t.db.select().from(careRule).where(eq(careRule.scopeId, p.id));
    for (const r of rules) expect(r.anchorAt!.getTime()).toBeGreaterThan(long.getTime());
    const [late] = await t.db
      .select()
      .from(task)
      .where(and(eq(task.scopeId, p.id), eq(task.text, "Late")));
    expect(late!.state).toBe("skipped");
  });

  it("un-archives the vessel that emptied with the plant", async () => {
    const v = await vessel(await room());
    const target = { type: "vessel" as const, id: v.id as string };
    const p = await plant(target);
    await end(p.id);
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    const options = await ok("GET", `/api/plants/${p.id}/bring-back`);
    expect(options.old_place).toMatchObject({ target, revives: true, gone: false });
    const res = await back(p.id, { target });
    expect(res.statusCode, res.body).toBe(200);
    expect((await ok("GET", `/api/vessels/${v.id}`)).status).toBe("active");
  });

  it("un-retires the soil pot that emptied with the plant", async () => {
    const s = await pot(await room());
    const p = await plant(site(s));
    await end(p.id);
    await ok("POST", `/api/systems/${s.id}/retire`);
    const res = await back(p.id, { target: site(s) });
    expect(res.statusCode, res.body).toBe(200);
    expect((await ok("GET", `/api/systems/${s.id}`)).status).toBe("active");
  });

  it("does not un-archive a pot someone else has used since", async () => {
    const v = await vessel(await room());
    const target = { type: "vessel" as const, id: v.id as string };
    const p = await plant(target);
    await end(p.id);
    const next = await plant(target, { name: "Next" });
    await end(next.id);
    await ok("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect((await back(p.id, { target })).statusCode).toBe(409);
  });

  it("goes back to a pot it shared, whichever plant returns first", async () => {
    const s = await pot(await room());
    const basil = await plant(site(s), { name: "Basil" });
    const mint = await plant(site(s), { name: "Mint" });
    await end(basil.id);
    await end(mint.id);
    await ok("POST", `/api/systems/${s.id}/retire`);
    // Mint left later, but it was there all along: the pot still comes back with basil.
    const first = await back(basil.id, { target: site(s) });
    expect(first.statusCode, first.body).toBe(200);
    expect((await ok("GET", `/api/plants/${mint.id}/bring-back`)).old_place.taken_by).toBeNull();
    const second = await back(mint.id, { target: site(s) });
    expect(second.statusCode, second.body).toBe(200);
  });

  it("a pot someone else moved into since is taken, also when they were bought earlier", async () => {
    const s = await pot(await room());
    const p = await plant(site(s));
    await end(p.id);
    await plant(site(s), { name: "Newcomer", acquired_at: "2026-04-01" });
    expect((await ok("GET", `/api/plants/${p.id}/bring-back`)).old_place.taken_by).toBe("Newcomer");
    expect((await back(p.id, { target: site(s) })).statusCode).toBe(409);
  });

  it("a water-holding pot comes back in commissioning and needs a new leak test", async () => {
    const s = await tote(await room(), { layout: { type: "single" } });
    await ok("POST", `/api/systems/${s.id}/leak-test`, { own_alarm: true });
    expect((await ok("GET", `/api/systems/${s.id}`)).status).toBe("active");
    const p = await plant(site(s));
    await end(p.id);
    await ok("POST", `/api/systems/${s.id}/retire`);
    const res = await back(p.id, { target: site(s) });
    expect(res.statusCode, res.body).toBe(200);
    const after = await ok("GET", `/api/systems/${s.id}`);
    expect(after.status).toBe("commissioning");
    expect(after.leak_test.stale).toBe(true);
  });

  it("keeps a late one-off task that was put off to a day still to come", async () => {
    const p = await plant(null);
    await t.db.insert(task).values({
      scopeType: "plant",
      scopeId: p.id,
      kind: "custom",
      text: "Put off",
      due: "2026-01-05",
      snoozedUntil: "2099-01-01",
      source: "one_off",
    });
    await end(p.id);
    expect((await back(p.id)).statusCode).toBe(200);
    const [kept] = await t.db.select().from(task).where(eq(task.scopeId, p.id));
    expect(kept!.state).not.toBe("skipped");
  });

  it("gives clear errors for a living or deleted plant and for undo with a place", async () => {
    const p = await plant(null);
    expect((await back(p.id)).statusCode).toBe(409);
    expect((await back("00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
    await end(p.id);
    expect((await back(p.id, { undo: true, target: null })).statusCode).toBe(400);
  });
});

describe("costs", () => {
  it("does not count a plant as alive while it was ended", () => {
    const at = (d: string) => new Date(`${d}T06:00:00Z`);
    const occ = new Occupancy(
      {
        placements: [],
        sites: [],
        plants: [{ id: "p", originBatchId: null, acquiredAt: "2026-11-01", endedAt: null }],
        batches: [],
        systems: [],
        vessels: [],
        equipment: [],
        gaps: [{ plantId: "p", from: at("2026-11-05"), to: at("2026-11-10") }],
      },
      "Europe/Warsaw",
    );
    expect(["2026-11-04", "2026-11-05", "2026-11-09", "2026-11-10"].map((d) => occ.aliveAt("p", d))).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });
});
