import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { oldBatch, packetFor } from "./packetHelpers.js";

// Corrections found while entering a real inventory: editing health issues and seed batches, graduated plants
// keeping their sowing date, honest days-to-sprout, and creation notes that move with the acquired date.
let t: TestApp;
const { ok, api, room, vessel, plant } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

const acts = (id: string, action: string) =>
  t.db
    .select()
    .from(activity)
    .where(and(eq(activity.targetId, id), eq(activity.action, action)));

describe("health issues can be corrected", () => {
  it("name, kind, severity, start and note; logged with the changes", async () => {
    const p = await plant(null);
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Scal", severity: "low" },
      201,
    );
    const fixed = await ok("PATCH", `/api/plants/${p.id}/health-issues/${issue.id}`, {
      name: "Leaf drop after cold draught",
      kind: "damage",
      severity: "medium",
      started_at: "2026-11-01T11:00:00Z",
      note: "Began well before it was entered",
    });
    expect(fixed).toMatchObject({
      id: issue.id,
      name: "Leaf drop after cold draught",
      kind: "damage",
      severity: "medium",
      started_at: "2026-11-01T11:00:00.000Z",
      note: "Began well before it was entered",
    });
    const [e] = await acts(p.id, "health_issue.update");
    expect(e!.data).toMatchObject({ changes: { severity: ["low", "medium"], kind: ["pest", "damage"] } });
  });

  it("refuses a start after it was resolved, and another plant's issue", async () => {
    const p = await plant(null);
    const other = await plant(null);
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low", started_at: "2026-10-01T10:00:00Z" },
      201,
    );
    await ok("POST", `/api/plants/${p.id}/health-issues/${issue.id}/resolve`, { at: "2026-10-10T10:00:00Z" });
    const late = await api("PATCH", `/api/plants/${p.id}/health-issues/${issue.id}`, {
      started_at: "2026-10-20T10:00:00Z",
    });
    expect(late.statusCode).toBe(400);
    const wrong = await api("PATCH", `/api/plants/${other.id}/health-issues/${issue.id}`, { name: "x" });
    expect(wrong.statusCode).toBe(404);
  });
});

describe("seed batches can be corrected", () => {
  it("sown date, count, source, cultivar and first sprout day; logged with the changes", async () => {
    const v = await vessel(await room(), { kind: "pot", medium: "soil" });
    // A batch from before packets: its free-text source can still be corrected.
    const b = await ok(
      "GET",
      `/api/seed-batches/${await oldBatch(t, { vessel_id: v.id, species_id: "selenicereus-undatus", sown_count: 3, sown_at: "2026-08-05" })}`,
    );
    const fixed = await ok("PATCH", `/api/seed-batches/${b.id}`, {
      sown_count: 40,
      seed_source: "From a fruit",
      cultivar: "Red",
      sown_at: "2026-08-04",
      first_sprout_on: "2026-08-20",
    });
    expect(fixed).toMatchObject({
      sown_count: 40,
      seed_source: "From a fruit",
      cultivar: "Red",
      sown_at: "2026-08-04",
      first_sprout_on: "2026-08-20",
      days_to_first_sprout: 16,
      status: "active",
    });
    const [e] = await acts(b.id, "batch.update");
    expect(e!.data).toMatchObject({ changes: { sown_count: [3, 40] } });
  });

  it("refuses fewer sown than have sprouted, and a first sprout before sowing", async () => {
    const v = await vessel(await room(), { kind: "pot", medium: "soil" });
    const b = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_count: 5 },
      201,
    );
    await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 4, alive: 4 });
    expect((await api("PATCH", `/api/seed-batches/${b.id}`, { sown_count: 3 })).statusCode).toBe(400);
    expect((await api("PATCH", `/api/seed-batches/${b.id}`, { first_sprout_on: "2000-01-01" })).statusCode).toBe(400);
  });

  it("days to first sprout is unknown for a batch entered late and counted at entry", async () => {
    const v = await vessel(await room(), { kind: "pot", medium: "soil" });
    const late = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_count: 2, sown_at: "2026-08-05" },
      201,
    );
    const counted = await ok("POST", `/api/seed-batches/${late.id}/counts`, {
      sprouted: 1,
      alive: 1,
    });
    expect(counted.days_to_first_sprout).toBeNull();
    const watched = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_count: 2, sown_at: "2026-08-05" },
      201,
    );
    await ok("POST", `/api/seed-batches/${watched.id}/counts`, { sprouted: 0, alive: 0, at: "2026-08-10T10:00:00Z" });
    const up = await ok("POST", `/api/seed-batches/${watched.id}/counts`, {
      sprouted: 1,
      alive: 1,
      at: "2026-08-15T10:00:00Z",
    });
    expect(up.days_to_first_sprout).toBe(10);
  });
});

describe("graduated seedlings keep their sowing date", () => {
  it("acquired on the sowing day, germinating from then, seedling from graduation", async () => {
    const v = await vessel(await room(), { kind: "pot", medium: "soil" });
    const b = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: await packetFor(t, "capsicum-baccatum"), sown_count: 2, sown_at: "2026-08-05" },
      201,
    );
    await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 1, alive: 1 });
    const g = await ok("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [{ name: "Aji 1", target: null }] });
    const p = g.plants[0];
    expect(p).toMatchObject({ acquired_at: "2026-08-05", stage: { stage: "seedling" } });
    const events = await ok("GET", `/api/plants/${p.id}/timeline`);
    const stages = events
      .filter((e: { kind: string }) => e.kind === "stage")
      .map((e: { time: string; data: { stage: string } }) => [e.data.stage, e.time.slice(0, 10)]);
    expect(stages).toContainEqual(["germinating", "2026-08-05"]);
    expect(stages.map((s: string[]) => s[0])).toContain("seedling");
  });
});

describe("acquired date", () => {
  it("moves the note entered with the plant along with it", async () => {
    const p = await ok(
      "POST",
      "/api/plants",
      {
        name: "Ficus",
        species_id: "ficus-microcarpa",
        origin: "bought",
        acquired_at: "2026-10-24",
        notes: "Bought at the market",
      },
      201,
    );
    await ok("PATCH", `/api/plants/${p.id}`, { acquired_at: "2026-09-24" });
    const events = await ok("GET", `/api/plants/${p.id}/timeline`);
    const note = events.find((e: { kind: string }) => e.kind === "journal");
    expect(note.time.slice(0, 10)).toBe("2026-09-24");
  });
});
