import type { AlertView, LiveEvent, TimelineEvent } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SENSOR_CHECK, withActor } from "../src/activity/context.js";
import { activity, binding, reservoir, site } from "../src/db/schema.js";
import { syncAlert } from "../src/rules/alerts.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
const live: LiveEvent[] = [];
beforeAll(async () => {
  t = await makeTestApp();
  t.app.bus.on((e) => e.type === "live" && live.push(e.event));
});
afterAll(() => t?.close());

const ago = (min: number) => new Date(Date.now() - min * 60_000);
const open = (
  scopeType: "system" | "reservoir" | "node",
  scopeId: string,
  o: { kind?: string; metric?: string | null; severity?: "warning" | "critical"; at?: Date } = {},
) =>
  withActor(
    SENSOR_CHECK,
    async () =>
      (await syncAlert(
        t.db,
        { scopeType, scopeId, kind: (o.kind ?? "out_of_range") as "out_of_range", metric: o.metric ?? "water_c" },
        { severity: o.severity ?? "warning", value: 25, limit: 24, test: false },
        o.at ?? ago(10),
      ))!.alert,
  );
const close = (a: { scopeType: string; scopeId: string; kind: string; metric: string | null }, at: Date) =>
  withActor(SENSOR_CHECK, () =>
    syncAlert(
      t.db,
      { scopeType: a.scopeType as "system", scopeId: a.scopeId, kind: a.kind as "out_of_range", metric: a.metric },
      null,
      at,
    ),
  );

describe("alerts list", () => {
  it("open first (urgent, then newest), then the last 30 days; filtered by system", async () => {
    const r = await h.room();
    const a = await h.tote(r, { name: "Rack tote" });
    const b = await h.tote(r, { name: "Second tote" });
    const [res] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, a.id));
    await t.db.update(site).set({ reservoirId: res!.id }).where(eq(site.systemId, b.id));
    const nid = nodeId("unit", 0xd10000);
    await seedMeta(t, unitMeta(nid));
    await t.db
      .insert(binding)
      .values({ nodeId: nid, entityId: "ph", targetType: "reservoir", targetId: res!.id, role: "ph" });

    const warm = await open("reservoir", res!.id, { at: ago(30) });
    const hot = await open("system", b.id, { metric: "air_c", severity: "critical", at: ago(20) });
    const off = await open("node", nid, { kind: "node_offline", metric: null, at: ago(5) });
    const old = await open("system", a.id, { metric: "humidity_pct", at: ago(40 * 24 * 60) });
    await close(old, ago(31 * 24 * 60));
    const recent = await open("system", a.id, { metric: "air_c", at: ago(3 * 24 * 60) });
    await close(recent, ago(2 * 24 * 60));

    const onB: AlertView[] = await h.ok("GET", `/api/alerts?system_id=${b.id}`);
    expect(onB.map((x) => x.id)).toEqual([hot.id, off.id, warm.id]);
    const onA: AlertView[] = await h.ok("GET", `/api/alerts?system_id=${a.id}`);
    expect(onA.map((x) => x.id)).toEqual([off.id, warm.id, recent.id]);
    expect(onA.find((x) => x.id === warm.id)!.scope).toMatchObject({ type: "reservoir", name: "Rack tote" });
    const openOnly: AlertView[] = await h.ok("GET", `/api/alerts?system_id=${a.id}&open=true`);
    expect(openOnly.map((x) => x.id)).toEqual([off.id, warm.id]);
    const byNode: AlertView[] = await h.ok("GET", `/api/alerts?node_id=${nid}`);
    expect(byNode.map((x) => x.id)).toEqual([off.id]);
  });
});

describe("got it", () => {
  it("marks it seen, by whoever said so; twice is fine; a closed one can't be", async () => {
    const s = await h.tote(await h.room());
    const a = await open("system", s.id, { metric: "air_c" });
    live.length = 0;
    const seen: AlertView = await h.ok("POST", `/api/alerts/${a.id}/ack`);
    expect(seen.acked_at).not.toBeNull();
    expect(live).toContainEqual({ type: "alert", id: a.id, change: "acked", system_ids: [s.id] });
    const acts = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "alert.ack"), eq(activity.entryId, a.id)));
    expect(acts).toHaveLength(1);
    expect(acts[0]!.actorLabel).toBe("You");
    await h.ok("POST", `/api/alerts/${a.id}/ack`);
    expect(
      await t.db
        .select()
        .from(activity)
        .where(and(eq(activity.action, "alert.ack"), eq(activity.entryId, a.id))),
    ).toHaveLength(1);
    await close(a, new Date());
    expect((await h.api("POST", `/api/alerts/${a.id}/ack`)).statusCode).toBe(409);
    expect((await h.api("POST", "/api/alerts/00000000-0000-4000-8000-000000000000/ack")).statusCode).toBe(404);
  });
});

describe("history", () => {
  it("a system's timeline has its alerts opening and clearing", async () => {
    const s = await h.tote(await h.room());
    const a = await open("system", s.id, { metric: "air_c" });
    await close(a, new Date());
    const tl: TimelineEvent[] = await h.ok("GET", `/api/systems/${s.id}/timeline`);
    const mine = tl.filter((e) => e.kind === "alert");
    expect(mine.map((e) => e.data.change).sort()).toEqual(["closed", "opened"]);
    expect(mine[0]!.data).toMatchObject({ kind: "out_of_range", metric: "air_c" });
  });
});
