import { harvestStats } from "@rhizel/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let room: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  room = (await api("POST", "/api/locations", { name: "Grow room" })).json().id;
});
afterAll(async () => {
  await t?.close();
});

function api(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) {
  return t.app.inject({
    method,
    url,
    headers: { cookie: t.cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}
async function ok(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown, status = 200) {
  const res = await api(method, url, payload);
  expect(res.statusCode, res.body).toBe(status);
  return status === 204 ? undefined : res.json();
}
const newPlant = (extra: object = {}) =>
  ok(
    "POST",
    "/api/plants",
    {
      name: "Pepper",
      species_id: "capsicum-annuum",
      origin: "bought",
      stage: "fruiting",
      acquired_at: "2026-05-01",
      ...extra,
    },
    201,
  );

describe("harvests", () => {
  it("harvest needs a count or a weight", async () => {
    const p = await newPlant();
    expect((await api("POST", `/api/plants/${p.id}/harvests`, {})).statusCode).toBe(400);
    expect((await api("POST", `/api/plants/${p.id}/harvests`, { quality: 9, count: 1 })).statusCode).toBe(400);
  });

  it("harvest stats per plant", async () => {
    const p = await newPlant();
    const rows = [
      { at: "2026-07-06T10:00:00Z", count: 3, weight_g: 120 },
      { at: "2026-07-08T10:00:00Z", weight_g: 80, quality: 4, note: "Sweet" },
      { at: "2026-07-14T10:00:00Z", count: 2 },
    ];
    for (const r of rows) expect((await ok("POST", `/api/plants/${p.id}/harvests`, r, 201)).id).toBeTruthy();
    const res = await ok("GET", `/api/plants/${p.id}/harvests`);
    expect(res.harvests).toHaveLength(3);
    expect(res.harvests[0]).toMatchObject({ time: "2026-07-14T10:00:00.000Z", count: 2, weight_g: null });
    expect(res.stats).toEqual(
      harvestStats([
        { time: "2026-07-06T10:00:00Z", count: 3, weight_g: 120 },
        { time: "2026-07-08T10:00:00Z", count: null, weight_g: 80 },
        { time: "2026-07-14T10:00:00Z", count: 2, weight_g: null },
      ]),
    );
  });

  it("404s an unknown plant", async () => {
    expect((await api("POST", `/api/plants/${crypto.randomUUID()}/harvests`, { count: 1 })).statusCode).toBe(404);
  });
});

describe("per-fruit weights", () => {
  it("stores per-fruit weights and derives count and total", async () => {
    const p = await newPlant();
    await ok("POST", `/api/plants/${p.id}/harvests`, { fruits_g: [12, 18], count: 9 }, 201);
    const res = await ok("GET", `/api/plants/${p.id}/harvests`);
    expect(res.harvests[0]).toMatchObject({ count: 2, weight_g: 30, fruits_g: [12, 18], record: true });
    expect(res.stats).toMatchObject({ biggest_fruit_g: 18, smallest_fruit_g: 12, average_fruit_g: 15 });
  });

  it("rejects more than 500 fruits", async () => {
    const p = await newPlant();
    expect((await api("POST", `/api/plants/${p.id}/harvests`, { fruits_g: Array(501).fill(1) })).statusCode).toBe(400);
  });

  it("says when a harvest sets a record", async () => {
    const p = await newPlant();
    const post = async (g: number, d: number) =>
      (await ok("POST", `/api/plants/${p.id}/harvests`, { fruits_g: [g], at: `2026-07-0${d}T10:00:00Z` }, 201)).record;
    expect(await post(10, 1)).toBe(true);
    expect(await post(8, 2)).toBe(false);
    expect(await post(11, 3)).toBe(true);
    const tl = await ok("GET", `/api/plants/${p.id}/timeline`);
    const h = tl.filter((e: { kind: string }) => e.kind === "harvest");
    expect(h.map((e: { data: { record: boolean } }) => e.data.record)).toEqual([true, false, true]);
    expect(h[0].data.fruits_g).toEqual([11]);
  });
});

describe("editing and deleting entries", () => {
  it("deletes a harvest and its stats drop", async () => {
    const p = await newPlant();
    const h1 = await ok("POST", `/api/plants/${p.id}/harvests`, { count: 2 }, 201);
    await ok("POST", `/api/plants/${p.id}/harvests`, { count: 3 }, 201);
    expect((await api("DELETE", `/api/plants/${p.id}/harvests/${h1.id}`)).statusCode).toBe(204);
    expect((await ok("GET", `/api/plants/${p.id}/harvests`)).stats).toMatchObject({ harvests: 1, total_count: 3 });
  });

  it("deleting the record harvest recomputes records", async () => {
    const p = await newPlant();
    const a = await ok("POST", `/api/plants/${p.id}/harvests`, { fruits_g: [10], at: "2026-07-01T10:00:00Z" }, 201);
    const b = await ok("POST", `/api/plants/${p.id}/harvests`, { fruits_g: [15], at: "2026-07-02T10:00:00Z" }, 201);
    expect(b.record).toBe(true);
    await ok("DELETE", `/api/plants/${p.id}/harvests/${b.id}`, undefined, 204);
    const res = await ok("GET", `/api/plants/${p.id}/harvests`);
    expect(res.harvests).toEqual([expect.objectContaining({ id: a.id, record: true })]);
    expect(res.stats.biggest_fruit_g).toBe(10);
  });

  it("won't delete another plant's entry", async () => {
    const p = await newPlant();
    const other = await newPlant();
    const h = await ok("POST", `/api/plants/${p.id}/harvests`, { count: 1 }, 201);
    const j = await ok("POST", `/api/plants/${p.id}/journal`, { text: "hi" }, 201);
    expect((await api("DELETE", `/api/plants/${other.id}/harvests/${h.id}`)).statusCode).toBe(404);
    expect((await api("DELETE", `/api/plants/${other.id}/journal/${j.id}`)).statusCode).toBe(404);
    expect((await ok("GET", `/api/plants/${p.id}/harvests`)).harvests).toHaveLength(1);
  });

  it("deletes scores and treatments", async () => {
    const p = await newPlant();
    const s = await ok("POST", `/api/plants/${p.id}/health-scores`, { score: 3 }, 201);
    const i = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low" },
      201,
    );
    const tr = await ok("POST", `/api/plants/${p.id}/health-issues/${i.id}/treatments`, { what: "Neem" }, 201);
    await ok("DELETE", `/api/plants/${p.id}/health-scores/${s.id}`, undefined, 204);
    await ok("DELETE", `/api/plants/${p.id}/health-issues/${i.id}/treatments/${tr.id}`, undefined, 204);
    expect(await ok("GET", `/api/plants/${p.id}/health-scores`)).toEqual([]);
    expect((await ok("GET", `/api/plants/${p.id}/health-issues`))[0].treatments).toEqual([]);
  });

  it("edits a score and its time", async () => {
    const p = await newPlant();
    const s = await ok("POST", `/api/plants/${p.id}/health-scores`, { score: 2, at: "2026-06-01T08:00:00Z" }, 201);
    const url = `/api/plants/${p.id}/health-scores/${s.id}`;
    expect(await ok("PATCH", url, { score: 5 })).toEqual({ id: s.id, time: "2026-06-01T08:00:00.000Z", score: 5 });
    expect(await ok("PATCH", url, { at: "2026-06-02T08:00:00Z" })).toMatchObject({ score: 5 });
    expect(await ok("GET", `/api/plants/${p.id}/health-scores`)).toEqual([
      { time: "2026-06-02T08:00:00.000Z", score: 5 },
    ]);
    // A future time is clamped to now, as when logging.
    const later = await ok("PATCH", url, { at: "2999-01-01T00:00:00Z" });
    expect(Date.parse(later.time)).toBeLessThanOrEqual(Date.now());
    expect((await api("PATCH", url, { score: 6 })).statusCode).toBe(400);
  });

  it("won't edit another plant's score", async () => {
    const p = await newPlant();
    const other = await newPlant();
    const s = await ok("POST", `/api/plants/${p.id}/health-scores`, { score: 3 }, 201);
    expect((await api("PATCH", `/api/plants/${other.id}/health-scores/${s.id}`, { score: 1 })).statusCode).toBe(404);
    expect(await ok("GET", `/api/plants/${p.id}/health-scores`)).toEqual([expect.objectContaining({ score: 3 })]);
  });

  it("edits a harvest's fruits", async () => {
    const p = await newPlant();
    const h = await ok("POST", `/api/plants/${p.id}/harvests`, { count: 1 }, 201);
    const res = await ok("PATCH", `/api/plants/${p.id}/harvests/${h.id}`, { fruits_g: [5, 5, 5] });
    expect(res).toMatchObject({ id: h.id, count: 3, weight_g: 15, fruits_g: [5, 5, 5] });
  });

  it("edits a journal entry's text", async () => {
    const p = await newPlant();
    const j = await ok("POST", `/api/plants/${p.id}/journal`, { text: "First" }, 201);
    expect(await ok("PATCH", `/api/plants/${p.id}/journal/${j.id}`, { text: "Fixed" })).toMatchObject({
      id: j.id,
      text: "Fixed",
    });
    const tl = await ok("GET", `/api/plants/${p.id}/timeline`);
    expect(tl.find((e: { kind: string }) => e.kind === "journal").data.text).toBe("Fixed");
  });
});

describe("health", () => {
  it("treatments hang off an issue; resolve twice is 409", async () => {
    const p = await newPlant();
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "medium", started_at: "2026-06-01T08:00:00Z" },
      201,
    );
    await ok(
      "POST",
      `/api/plants/${p.id}/health-issues/${issue.id}/treatments`,
      { what: "Neem oil", at: "2026-06-02T08:00:00Z" },
      201,
    );
    const older = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "deficiency", name: "Yellow leaves", severity: "low", started_at: "2026-05-20T08:00:00Z" },
      201,
    );
    await ok("POST", `/api/plants/${p.id}/health-issues/${older.id}/resolve`, { at: "2026-05-25T08:00:00Z" });
    expect((await api("POST", `/api/plants/${p.id}/health-issues/${older.id}/resolve`, {})).statusCode).toBe(409);

    const list = await ok("GET", `/api/plants/${p.id}/health-issues`);
    expect(list.map((i: { name: string }) => i.name)).toEqual(["Aphids", "Yellow leaves"]); // open first
    expect(list[0].treatments).toMatchObject([{ what: "Neem oil", time: "2026-06-02T08:00:00.000Z" }]);
    expect(list[1].resolved_at).toBe("2026-05-25T08:00:00.000Z");
  });

  it("an issue belongs to its plant", async () => {
    const a = await newPlant();
    const b = await newPlant();
    const issue = await ok(
      "POST",
      `/api/plants/${a.id}/health-issues`,
      { kind: "pest", name: "Thrips", severity: "high" },
      201,
    );
    expect(
      (await api("POST", `/api/plants/${b.id}/health-issues/${issue.id}/treatments`, { what: "Spray" })).statusCode,
    ).toBe(404);
  });

  it("ending a plant resolves its open issues at the end time", async () => {
    const p = await newPlant();
    const add = (name: string, started_at: string, note?: string) =>
      ok("POST", `/api/plants/${p.id}/health-issues`, { kind: "pest", name, severity: "low", started_at, note }, 201);
    await add("Aphids", "2026-06-01T08:00:00Z", "Under the leaves");
    await add("Thrips", "2026-06-02T08:00:00Z");
    // Noted as starting after the end the grower then back-dates.
    await add("Mites", "2026-07-05T08:00:00Z");
    const done = await add("Gnats", "2026-05-20T08:00:00Z");
    await ok("POST", `/api/plants/${p.id}/health-issues/${done.id}/resolve`, { at: "2026-05-25T08:00:00Z" });

    const ended = await ok("POST", `/api/plants/${p.id}/end`, { status: "dead", at: "2026-07-03T08:00:00Z" });
    expect(ended.plant.open_issues).toBe(0);
    const list = await ok("GET", `/api/plants/${p.id}/health-issues`);
    const byName = Object.fromEntries(
      list.map((i: { name: string; resolved_at: string; note: string | null }) => [i.name, [i.resolved_at, i.note]]),
    );
    expect(byName).toEqual({
      Aphids: ["2026-07-03T08:00:00.000Z", "Under the leaves\nplant ended"],
      Thrips: ["2026-07-03T08:00:00.000Z", "plant ended"],
      Mites: ["2026-07-05T08:00:00.000Z", "plant ended"],
      Gnats: ["2026-05-25T08:00:00.000Z", null],
    });
    const log = await ok("GET", "/api/activity");
    expect(JSON.stringify(log)).toContain("health_issue.resolve");
  });

  it("an issue noted on an ended plant is kept, resolved at the end", async () => {
    const p = await newPlant();
    await ok("POST", `/api/plants/${p.id}/end`, { status: "dead", at: "2026-07-03T08:00:00Z" });
    const url = `/api/plants/${p.id}/health-issues`;
    const add = (name: string, started_at?: string) =>
      ok("POST", url, { kind: "disease", name, severity: "high", started_at }, 201);
    await add("Root rot", "2026-06-20T08:00:00Z");
    await add("Mould", "2026-07-05T08:00:00Z");
    const list = await ok("GET", url);
    expect(
      Object.fromEntries(
        list.map((i: { name: string; resolved_at: string; note: string }) => [i.name, [i.resolved_at, i.note]]),
      ),
    ).toEqual({
      "Root rot": ["2026-07-03T08:00:00.000Z", "plant ended"],
      Mould: ["2026-07-05T08:00:00.000Z", "plant ended"],
    });
    expect((await ok("GET", `/api/plants/${p.id}`)).open_issues).toBe(0);
  });

  it("an issue added while the plant is being ended is never left open", async () => {
    for (let round = 0; round < 5; round++) {
      const p = await newPlant();
      const url = `/api/plants/${p.id}/health-issues`;
      const add = (name: string) => api("POST", url, { kind: "pest", name, severity: "low" });
      const res = await Promise.all([
        add("Aphids"),
        api("POST", `/api/plants/${p.id}/end`, { status: "dead" }),
        add("Thrips"),
        add("Mites"),
      ]);
      expect(res.map((r) => r.statusCode)).toEqual([201, 200, 201, 201]);
      const list: { resolved_at: string | null }[] = await ok("GET", url);
      expect(list).toHaveLength(3);
      expect(list.filter((i) => !i.resolved_at)).toEqual([]);
      expect((await ok("GET", `/api/plants/${p.id}`)).open_issues).toBe(0);
    }
  });

  it("health scores chart ascending", async () => {
    const p = await newPlant();
    await ok("POST", `/api/plants/${p.id}/health-scores`, { score: 4, at: "2026-06-03T08:00:00Z" }, 201);
    await ok("POST", `/api/plants/${p.id}/health-scores`, { score: 2, at: "2026-06-01T08:00:00Z" }, 201);
    expect((await api("POST", `/api/plants/${p.id}/health-scores`, { score: 6 })).statusCode).toBe(400);
    expect(await ok("GET", `/api/plants/${p.id}/health-scores`)).toEqual([
      { time: "2026-06-01T08:00:00.000Z", score: 2 },
      { time: "2026-06-03T08:00:00.000Z", score: 4 },
    ]);
  });
});

describe("timeline", () => {
  it("timeline merges everything newest first", async () => {
    const v = await ok(
      "POST",
      "/api/vessels",
      { location_id: room, name: "Tray", kind: "cube_tray", medium: "rockwool" },
      201,
    );
    const p = await newPlant({ notes: "Bought at the market", target: { type: "vessel", id: v.id } });
    await ok("POST", `/api/plants/${p.id}/journal`, { text: "Flowers!", at: "2026-06-10T08:00:00Z" }, 201);
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low", started_at: "2026-06-11T08:00:00Z" },
      201,
    );
    await ok(
      "POST",
      `/api/plants/${p.id}/health-issues/${issue.id}/treatments`,
      { what: "Soap", at: "2026-06-12T08:00:00Z" },
      201,
    );
    await ok("POST", `/api/plants/${p.id}/health-issues/${issue.id}/resolve`, { at: "2026-06-13T08:00:00Z" });
    await ok("POST", `/api/plants/${p.id}/health-scores`, { score: 5, at: "2026-06-14T08:00:00Z" }, 201);
    await ok("POST", `/api/plants/${p.id}/harvests`, { count: 1, at: "2026-07-01T08:00:00Z" }, 201);
    await ok("POST", `/api/plants/${p.id}/move`, { target: null, at: "2026-07-02T08:00:00Z" });
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted", at: "2026-07-03T08:00:00Z" });

    const events = (await ok("GET", `/api/plants/${p.id}/timeline`)) as {
      id: string;
      time: string;
      kind: string;
      data: Record<string, unknown>;
    }[];
    const times = events.map((e) => e.time);
    expect([...times].sort().reverse()).toEqual(times);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    expect(events.map((e) => e.kind)).toEqual([
      "ended",
      "placement",
      "harvest",
      "health_score",
      "health_resolved",
      "treatment",
      "health_issue",
      "journal",
      // acquired_at midnight: stage, placement and the first note share a time
      ...events.slice(8).map((e) => e.kind),
    ]);
    expect(
      events
        .slice(8)
        .map((e) => e.kind)
        .sort(),
    ).toEqual(["journal", "placement", "stage"]);
    expect(events[1]!.data).toEqual({ to: null });
    expect(events.find((e) => e.kind === "placement" && e.data.to)!.data.to).toMatchObject({
      type: "vessel",
      vessel_id: v.id,
    });
    expect(events[0]!.data).toMatchObject({ status: "composted" });
  });

  it("timeline shows the system's events only while the plant was there", async () => {
    const box = await ok(
      "POST",
      "/api/systems",
      {
        location_id: room,
        type: "dwc",
        name: "Eurobox",
        container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 },
        layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
      },
      201,
    );
    const p = await newPlant({ acquired_at: "2026-05-01" });
    await ok("POST", `/api/systems/${box.id}/leak-test`, { own_alarm: true });
    await new Promise((r) => setTimeout(r, 20));
    const r1c1 = box.sites.find((s: { site_key: string }) => s.site_key === "R1C1").id;
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "site", id: r1c1 }, at: new Date().toISOString() });
    await ok("PUT", `/api/systems/${box.id}/layout`, {
      layout: { type: "grid", rows: 2, cols: 2, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
    });

    const logs = (await ok("GET", `/api/plants/${p.id}/timeline`)).filter(
      (e: { kind: string }) => e.kind === "system_log",
    );
    expect(logs.map((e: { data: { kind: string } }) => e.data.kind)).toEqual(["layout_changed"]);
    expect(logs[0].data).toMatchObject({ system_id: box.id, system_name: "Eurobox" });
  });

  it("an ended plant still takes a journal entry", async () => {
    const p = await newPlant();
    await ok("POST", `/api/plants/${p.id}/end`, { status: "dead" });
    await ok("POST", `/api/plants/${p.id}/journal`, { text: "Roots were brown" }, 201);
    const events = await ok("GET", `/api/plants/${p.id}/timeline`);
    expect(events[0]).toMatchObject({ kind: "journal", data: { text: "Roots were brown" } });
  });
});
