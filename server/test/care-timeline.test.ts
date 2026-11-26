import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, room, tote, plant, vessel } = careApi(() => t);
let roomId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
});
afterAll(() => t?.close());

type Ev = { id: string; kind: string; time: string; data: Record<string, unknown> };
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

describe("care in timelines", () => {
  it("plant timeline shows its system's top-ups while it was there", async () => {
    const a = await tote(roomId, { name: "Tote A" });
    const b = await tote(roomId, { name: "Tote B" });
    const p = await plant({ type: "site", id: a.sites[0]!.id });
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: a.id, kind: "top_up", data: { litres: 2 } },
      201,
    );
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: a.id, ph: 6.1 }, 201);
    await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: p.id, kind: "prune" }, 201);
    await ok("POST", `/api/plants/${p.id}/move`, { target: { type: "site", id: b.sites[0]!.id } });
    await new Promise((r) => setTimeout(r, 5));
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: a.id, kind: "top_up", data: { litres: 9 } },
      201,
    );
    const events = (await ok("GET", `/api/plants/${p.id}/timeline`)) as Ev[];
    const care = events.filter((e) => e.kind === "maintenance" || e.kind === "reading");
    expect(
      care.map((e) => [e.kind, e.data.kind ?? null, e.data.litres ?? e.data.ph ?? null, e.data.scope_name ?? null]),
    ).toEqual([
      ["maintenance", "prune", null, null],
      ["reading", null, 6.1, "Tote A"],
      ["maintenance", "top_up", 2, "Tote A"],
    ]);
    const logs = care.filter((e) => e.kind === "maintenance");
    expect(logs.map((e) => [e.data.scope_type, e.data.scope_id])).toEqual([
      ["plant", p.id],
      ["system", a.id],
    ]);
  });

  it("system timeline lists log, care, readings and photos", async () => {
    const s = await tote(roomId);
    await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: s.id, kind: "reservoir_change", data: { litres: 18 }, at: iso(2) },
      201,
    );
    await ok("POST", "/api/readings", { scope_type: "system", scope_id: s.id, ec: 1.9, at: iso(1) }, 201);
    const events = (await ok("GET", `/api/systems/${s.id}/timeline`)) as Ev[];
    expect(events.slice(0, 2).map((e) => e.kind)).toEqual(["reading", "maintenance"]);
    expect(events[1]!.data).toMatchObject({ kind: "reservoir_change", litres: 18 });
    expect(events.some((e) => e.kind === "system_log")).toBe(false);
    await ok("POST", `/api/systems/${s.id}/leak-test`, { own_alarm: true });
    const after = (await ok("GET", `/api/systems/${s.id}/timeline`)) as Ev[];
    expect(after.some((e) => e.kind === "system_log")).toBe(true);
  });

  it("vessel timeline lists its care", async () => {
    const v = await vessel(roomId);
    await ok("POST", "/api/maintenance", { scope_type: "vessel", scope_id: v.id, kind: "mist" }, 201);
    const events = (await ok("GET", `/api/vessels/${v.id}/timeline`)) as Ev[];
    expect(events.map((e) => [e.kind, e.data.kind])).toEqual([["maintenance", "mist"]]);
  });

  it("plant list counts open issues", async () => {
    const p = await plant(null, { name: "Sick one" });
    await ok("POST", `/api/plants/${p.id}/health-issues`, { kind: "pest", name: "Aphids", severity: "low" }, 201);
    const list = (await ok("GET", "/api/plants")) as { id: string; open_issues: number }[];
    expect(list.find((x) => x.id === p.id)?.open_issues).toBe(1);
    expect((await ok("GET", `/api/plants/${p.id}`)).open_issues).toBe(1);
  });
});
