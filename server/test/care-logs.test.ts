import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, pot, plant } = careApi(() => t);
let roomId: string;
let sys: Awaited<ReturnType<typeof tote>>;

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
  sys = await tote(roomId);
});
afterAll(() => t?.close());

const S = () => ({ scope_type: "system", scope_id: sys.id });

describe("maintenance log", () => {
  it("logs a top-up with litres", async () => {
    const res = await ok("POST", "/api/maintenance", { ...S(), kind: "top_up", data: { litres: 3.5 } }, 201);
    expect(res.id).toBeTruthy();
    const list = await ok("GET", `/api/maintenance?scope_type=system&scope_id=${sys.id}`);
    expect(list[0]).toMatchObject({ id: res.id, kind: "top_up", data: { litres: 3.5 } });
  });

  it("a dose keeps product, ml and before/after values", async () => {
    const data = { product: "pH down", ml: 1.2, volume_l: 18, ph_before: 6.8, ph_after: 6.1 };
    await ok("POST", "/api/maintenance", { ...S(), kind: "ph_adjust", data, at: "2026-11-01T10:00:00Z" }, 201);
    const list = await ok("GET", `/api/maintenance?scope_type=system&scope_id=${sys.id}&kind=ph_adjust`);
    expect(list).toHaveLength(1);
    expect(list[0].data).toEqual(data);
    expect(list[0].time).toBe("2026-11-01T10:00:00.000Z");
  });

  it("unknown data keys are refused", async () => {
    expect((await api("POST", "/api/maintenance", { ...S(), kind: "top_up", data: { gallons: 1 } })).statusCode).toBe(
      400,
    );
  });

  it("unknown scope is 404", async () => {
    const res = await api("POST", "/api/maintenance", {
      scope_type: "system",
      scope_id: "11111111-1111-4111-8111-111111111111",
      kind: "water",
    });
    expect(res.statusCode).toBe(404);
  });

  it("deleting a missing entry is 404", async () => {
    expect((await api("DELETE", "/api/maintenance/11111111-1111-4111-8111-111111111111")).statusCode).toBe(404);
  });

  it("reservoir care on a plant goes to its system", async () => {
    const p = await plant({ type: "site", id: sys.sites[1]!.id }, { name: "Reaper" });
    const res = await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "plant", scope_id: p.id, kind: "top_up", data: { litres: 1 } },
      201,
    );
    expect(res.scope).toEqual({ type: "system", id: sys.id });
    const own = await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: p.id, kind: "prune" }, 201);
    expect(own.scope).toEqual({ type: "plant", id: p.id });
  });
});

describe("pot care logged on the plant", () => {
  const lastDone = async (systemId: string, k: string) =>
    (await ok("GET", `/api/care/status?scope_type=system&scope_id=${systemId}`))
      .flatMap((g: { kinds: { kind: string; last_done: string | null }[] }) => g.kinds)
      .find((x: { kind: string }) => x.kind === k)?.last_done;

  it("watering the only plant of a pot counts for the pot's water rule", async () => {
    const p = await pot(roomId);
    const pl = await plant({ type: "site", id: p.sites[0]!.id }, { name: "Basil" });
    const res = await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: pl.id, kind: "water" }, 201);
    expect(res.scope).toEqual({ type: "system", id: p.id });
    expect(await lastDone(p.id, "water")).toBe(new Date().toISOString().slice(0, 10));
  });

  it("plant-only care stays on the plant", async () => {
    const p = await pot(roomId);
    const pl = await plant({ type: "site", id: p.sites[0]!.id }, { name: "Mint" });
    const res = await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: pl.id, kind: "prune" }, 201);
    expect(res.scope).toEqual({ type: "plant", id: pl.id });
  });

  it("a plant with its own water reminder keeps its own log", async () => {
    const p = await pot(roomId);
    const pl = await plant({ type: "site", id: p.sites[0]!.id }, { name: "Sage" });
    await ok("POST", "/api/care/rules", { scope_type: "plant", scope_id: pl.id, kind: "water", every_days: 3 }, 201);
    const res = await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: pl.id, kind: "water" }, 201);
    expect(res.scope).toEqual({ type: "plant", id: pl.id });
  });

  it("a pot shared by several plants is not guessed at", async () => {
    const p = await pot(roomId);
    const a = await plant({ type: "site", id: p.sites[0]!.id }, { name: "Cutting A" });
    await plant({ type: "site", id: p.sites[0]!.id }, { name: "Cutting B" });
    const res = await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: a.id, kind: "water" }, 201);
    expect(res.scope).toEqual({ type: "plant", id: a.id });
  });
});

describe("manual readings", () => {
  it("readings group by entry and delete together", async () => {
    const r = await ok("POST", "/api/readings", { ...S(), ph: 6.1, ec: 2.6, at: "2026-11-02T08:00:00Z" }, 201);
    expect(r.entry_id).toBeTruthy();
    let latest = await ok("GET", `/api/readings/latest?scope_type=system&scope_id=${sys.id}`);
    expect(latest).toEqual({
      ph: { value: 6.1, time: "2026-11-02T08:00:00.000Z", source: "manual" },
      ec: { value: 2.6, time: "2026-11-02T08:00:00.000Z", source: "manual" },
    });
    await ok("DELETE", `/api/readings/${r.entry_id}`, undefined, 204);
    latest = await ok("GET", `/api/readings/latest?scope_type=system&scope_id=${sys.id}`);
    expect(latest).toEqual({});
  });

  it("latest reading per metric", async () => {
    await ok("POST", "/api/readings", { ...S(), ph: 6.0, at: "2026-11-03T08:00:00Z" }, 201);
    await ok("POST", "/api/readings", { ...S(), ec: 1.9, water_c: 20.5, at: "2026-11-04T08:00:00Z" }, 201);
    await ok("POST", "/api/readings", { ...S(), ph: 5.9, at: "2026-11-01T08:00:00Z" }, 201);
    const latest = await ok("GET", `/api/readings/latest?scope_type=system&scope_id=${sys.id}`);
    expect(latest.ph.value).toBe(6.0);
    expect(latest.ec.value).toBeCloseTo(1.9);
    expect(latest.water_c.value).toBeCloseTo(20.5);
  });

  it("a reading needs a metric", async () => {
    expect((await api("POST", "/api/readings", S())).statusCode).toBe(400);
  });
});
