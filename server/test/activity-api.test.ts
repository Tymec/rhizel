import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withActor } from "../src/activity/context.js";
import { record } from "../src/activity/record.js";
import { addMaintenance } from "../src/care/logs.js";
import { activity } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t?.close();
});

const api = async (method: string, url: string, payload?: unknown) => {
  const res = await t.app.inject({
    method: method as "GET",
    url,
    headers: { cookie: t.cookie },
    ...(payload !== undefined && { payload: payload as object }),
  });
  if (res.statusCode >= 300) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
  return res.statusCode === 204 ? null : res.json();
};
const page = (qs: string) => api("GET", `/api/activity?${qs}`);
const ASSISTANT = { type: "assistant" as const, id: null, label: "Test key" };
const SYSTEM = { type: "system" as const, id: null, label: "Species sync" };

describe("GET /api/activity", () => {
  it("newest first, with filters", async () => {
    const room = await api("POST", "/api/locations", { name: "Filter room" });
    await api("PATCH", `/api/locations/${room.id}`, { name: "Filter room 2" });
    await withActor(ASSISTANT, () =>
      t.db.transaction((tx) =>
        record(tx, { action: "journal.add", target: { type: "plant", id: randomUUID(), label: "P" } }),
      ),
    );

    const all = await page("limit=10");
    expect(all.entries[0].actor).toEqual({ type: "assistant", id: null, label: "Test key" });
    expect(all.entries[1]).toMatchObject({
      action: "location.update",
      target: { type: "location", id: room.id, label: "Filter room 2" },
      place_id: room.id,
    });

    expect((await page("actor_type=assistant")).entries.map((e: { action: string }) => e.action)).toEqual([
      "journal.add",
    ]);
    expect((await page(`place_id=${room.id}`)).entries).toHaveLength(2);
    expect((await page(`target_type=location&target_id=${room.id}`)).entries).toHaveLength(2);
  });

  it("pages through rows that share one time without skipping or repeating", async () => {
    const group = randomUUID();
    const time = new Date("2026-11-20T10:00:00.123Z");
    await t.db
      .insert(activity)
      .values(
        Array.from({ length: 12 }, (_, i) => ({
          time,
          actorType: "system",
          actorLabel: "Test",
          action: "species.sync",
          data: { i },
          groupId: group,
        })),
      );
    const seen: string[] = [];
    let next: string | null = null;
    let pages = 0;
    do {
      const p = await page(`group_id=${group}&limit=5${next ? `&before=${next}` : ""}`);
      seen.push(...p.entries.map((e: { id: string }) => e.id));
      next = p.next;
      pages++;
    } while (next);
    expect(pages).toBe(3);
    const first = await page(`group_id=${group}&limit=5`);
    expect(first.groups[group]).toEqual({ "species.sync": 12 });
    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);
  });

  it("until = that local day and before, in the Settings timezone", async () => {
    await api("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
    const before = (await page("until=2000-01-01")).entries.length;
    expect(before).toBe(0);
    expect((await page("until=2999-01-01")).entries.length).toBeGreaterThan(0);
  });

  it("a bad cursor or day is invalid input, not a crash", async () => {
    const forged = Buffer.from(JSON.stringify(["not a time", "not-a-uuid"])).toString("base64url");
    for (const qs of ["before=nonsense", `before=${forged}`, "until=2026-02-30"]) {
      const res = await t.app.inject({ method: "GET", url: `/api/activity?${qs}`, headers: { cookie: t.cookie } });
      expect(res.statusCode, qs).toBe(400);
    }
  });

  it("entries of one transaction keep their order", async () => {
    const group = randomUUID();
    await withActor({ ...SYSTEM, groupId: group }, () =>
      t.db.transaction(async (tx) => {
        for (let i = 0; i < 5; i++) await record(tx, { action: "species.sync", data: { i } });
      }),
    );
    const { entries } = await page(`group_id=${group}`);
    expect(entries.map((e: { data: { i: number } }) => e.data.i)).toEqual([4, 3, 2, 1, 0]);
  });

  it("needs a session", async () => {
    expect((await t.app.inject({ method: "GET", url: "/api/activity" })).statusCode).toBe(401);
  });
});

describe("export and timelines", () => {
  it("the JSON export has the activity table, the CSV export doesn't", async () => {
    expect((await api("GET", "/api/export.json")).tables.activity.length).toBeGreaterThan(0);
    expect(
      (await t.app.inject({ method: "GET", url: "/api/export/activity.csv", headers: { cookie: t.cookie } }))
        .statusCode,
    ).toBe(404);
  });

  it("care logged by an assistant shows via its key on the system's timeline", async () => {
    const room = await api("POST", "/api/locations", { name: "Via room" });
    const sys = await api("POST", "/api/systems", {
      location_id: room.id,
      type: "dwc",
      name: "Via bucket",
      container: { shape: "round_tapered", dims_mm: { top_d: 300, bottom_d: 260, h: 360 }, volume_l: 20 },
      layout: { type: "single" },
    });
    const byKey = await withActor(ASSISTANT, () =>
      t.db.transaction((tx) => addMaintenance(tx, { scope_type: "system", scope_id: sys.id, kind: "top_up" })),
    );
    const byUser = await api("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "clean" });
    const events = await api("GET", `/api/systems/${sys.id}/timeline`);
    const find = (id: string) => events.find((e: { id: string }) => e.id === `maintenance:${id}`);
    expect(find(byKey.id).data.via).toEqual({ type: "assistant", label: "Test key" });
    expect(find(byUser.id).data.via).toBeUndefined();
  });
});
