import { randomUUID } from "node:crypto";
import { addDays, PRODUCT_MESSAGES, todayIn } from "@rhizel/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withActor } from "../src/activity/context.js";
import { activity, maintenance, productContainer, productUse } from "../src/db/schema.js";
import { appendLogUse, setLogUses, timelineUses } from "../src/gear/uses.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { packetFor } from "./packetHelpers.js";

let t: TestApp;
const { api, ok, room, tote, plant, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type P = { id: string; name: string; container: { id: string } };
const uniq = (p: string) => `${p} ${randomUUID().slice(0, 8)}`;
const product = (name: string, extra: object = {}): Promise<P> =>
  ok("POST", "/api/products", { name: uniq(name), product_role: "nutrient", unit: "l", size: 1, ...extra }, 201);
const usesOf = (where: { maintenanceId?: string; treatmentId?: string; productId?: string }) =>
  t.db
    .select()
    .from(productUse)
    .where(
      and(
        where.maintenanceId ? eq(productUse.maintenanceId, where.maintenanceId) : undefined,
        where.treatmentId ? eq(productUse.treatmentId, where.treatmentId) : undefined,
        where.productId ? eq(productUse.productId, where.productId) : undefined,
      ),
    );
const lastActivity = async (action: string) =>
  (await t.db.select().from(activity).where(eq(activity.action, action)).orderBy(desc(activity.time)).limit(1))[0]!;
const change = (scope: { type: string; id: string }, uses: object[], extra: object = {}) =>
  ok(
    "POST",
    "/api/maintenance",
    { scope_type: scope.type, scope_id: scope.id, kind: "reservoir_change", data: { litres: 10 }, uses, ...extra },
    201,
  ) as Promise<{ id: string }>;

describe("uses on care logs", () => {
  it("a reservoir change writes its uses on the system, context care, and lists them in care.log", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const b = await product("Part B");
    const m = await change({ type: "system", id: sys.id }, [
      { product_id: a.id, amount: 40 },
      { product_id: b.id, amount: 40 },
    ]);
    const rows = await usesOf({ maintenanceId: m.id });
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toMatchObject({ targetType: "system", targetId: sys.id, context: "care" });
    expect((await lastActivity("care.log")).data).toMatchObject({
      uses: [
        { product: a.name, amount: 40, unit: "ml" },
        { product: b.name, amount: 40, unit: "ml" },
      ],
    });
  });

  it("a care.log without uses has no uses key", async () => {
    const sys = await tote(await room());
    await change({ type: "system", id: sys.id }, []);
    expect((await lastActivity("care.log")).data).not.toHaveProperty("uses");
  });

  it("a reservoir kind logged on a plant lands its uses on the plant's system", async () => {
    const sys = await tote(await room());
    const p = await plant({ type: "site", id: sys.sites[0]!.id });
    const a = await product("Part A");
    const m = await change({ type: "plant", id: p.id }, [{ product_id: a.id, amount: 30 }]);
    expect((await usesOf({ maintenanceId: m.id }))[0]).toMatchObject({ targetType: "system", targetId: sys.id });
  });

  it("undoing the log takes its uses with it and % left goes back up", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const m = await change({ type: "system", id: sys.id }, [{ product_id: a.id, amount: 400 }]);
    expect((await ok("GET", `/api/products/${a.id}`)).left_pct).toBe(60);
    await ok("DELETE", `/api/maintenance/${m.id}`, undefined, 204);
    expect(await usesOf({ productId: a.id })).toHaveLength(0);
    expect((await ok("GET", `/api/products/${a.id}`)).left_pct).toBe(100);
  });

  it("the same queued log sent twice writes its uses once", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const key = randomUUID();
    const send = () =>
      t.app.inject({
        method: "POST",
        url: "/api/maintenance",
        headers: { cookie: t.cookie, "idempotency-key": key },
        payload: {
          scope_type: "system",
          scope_id: sys.id,
          kind: "reservoir_change",
          uses: [{ product_id: a.id, amount: 40 }],
        },
      });
    expect((await send()).statusCode).toBe(201);
    expect((await send()).statusCode).toBe(201);
    expect(await usesOf({ productId: a.id })).toHaveLength(1);
  });

  it("a task done with uses writes them", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const rule = await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "system", scope_id: sys.id, kind: "custom", every_days: 7, text: uniq("Feed") },
      201,
    );
    const done = await ok("POST", `/api/tasks/rule:${rule.id}/done`, { uses: [{ product_id: a.id, amount: 15 }] }, 201);
    const rows = await usesOf({ maintenanceId: done.maintenance_id });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 15, targetType: "system", targetId: sys.id, context: "care" });
    expect((await lastActivity("task.done")).data).toMatchObject({ uses: [{ product: a.name, amount: 15 }] });
  });

  it("an archived product fails the whole write: nothing is saved", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const old = await product("Old Bloom");
    await ok("POST", `/api/products/${old.id}/archive`);
    const res = await api("POST", "/api/maintenance", {
      scope_type: "system",
      scope_id: sys.id,
      kind: "reservoir_change",
      uses: [
        { product_id: a.id, amount: 40 },
        { product_id: old.id, amount: 40 },
      ],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain(old.name);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.scopeId, sys.id))).toHaveLength(0);
    expect(await usesOf({ productId: a.id })).toHaveLength(0);
  });

  it("an unknown product is refused with 400", async () => {
    const sys = await tote(await room());
    const res = await api("POST", "/api/maintenance", {
      scope_type: "system",
      scope_id: sys.id,
      kind: "clean",
      uses: [{ product_id: randomUUID(), amount: 5 }],
    });
    expect(res.statusCode).toBe(400);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.scopeId, sys.id))).toHaveLength(0);
  });

  it("a use dated before a second container opened keeps the first container", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    await t.db.update(productContainer).set({ openedOn: "2020-01-01" }).where(eq(productContainer.id, a.container.id));
    const today = todayIn(await zone());
    const second = await ok("POST", `/api/products/${a.id}/containers`, { opened_on: addDays(today, -1) });
    const old = await change({ type: "system", id: sys.id }, [{ product_id: a.id, amount: 10 }], {
      at: new Date(Date.now() - 4 * 86_400_000).toISOString(),
    });
    const now = await change({ type: "system", id: sys.id }, [{ product_id: a.id, amount: 10 }]);
    expect((await usesOf({ maintenanceId: old.id }))[0]!.containerId).toBe(a.container.id);
    expect((await usesOf({ maintenanceId: now.id }))[0]!.containerId).toBe(second.container.id);
  });

  it("the timeline's maintenance item lists its uses", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const m = await change({ type: "system", id: sys.id }, [{ product_id: a.id, amount: 40 }]);
    await ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "clean" }, 201);
    const events = (await ok("GET", `/api/systems/${sys.id}/timeline`)) as { id: string; kind: string; data: any }[];
    const item = events.find((e) => e.id === `maintenance:${m.id}`)!;
    expect(item.data.uses).toEqual([{ product_id: a.id, product_name: a.name, amount: 40, unit: "ml" }]);
    const clean = events.find((e) => e.kind === "maintenance" && e.data.kind === "clean")!;
    expect(clean.data.uses).toEqual([]);
  });
});

const zone = async () => (await ok("GET", "/api/settings")).timezone as string;

describe("order of the uses on a log", () => {
  it("comes back in the order given, and an append keeps it and goes last", async () => {
    const sys = await tote(await room());
    // Names sort the other way round, so shelf or name order would give a different answer.
    const z = await product("Zinc");
    const m = await product("Magnesium");
    const a = await product("Part A");
    const c = await product("Calcium");
    const log = await change({ type: "system", id: sys.id }, [
      { product_id: z.id, amount: 1 },
      { product_id: m.id, amount: 2 },
      { product_id: a.id, amount: 3 },
    ]);
    const stored = async () =>
      (await usesOf({ maintenanceId: log.id }).orderBy(asc(productUse.createdAt), asc(productUse.id))).map(
        (u) => u.productId,
      );
    expect(await stored()).toEqual([z.id, m.id, a.id]);
    const timeline = async () => {
      const rows = await timelineUses(t.db, { maintenance: [log.id] });
      return rows.get(log.id)!.map((u) => u.product_id);
    };
    expect(await timeline()).toEqual([z.id, m.id, a.id]);

    const after = await withActor({ type: "assistant", id: null, label: "Test key" }, () =>
      appendLogUse(t.db, { maintenance_id: log.id, product_id: c.id, amount: 4 }),
    );
    expect(after.map((u) => u.product_id)).toEqual([z.id, m.id, a.id, c.id]);
    expect(await stored()).toEqual([z.id, m.id, a.id, c.id]);
    expect(await timeline()).toEqual([z.id, m.id, a.id, c.id]);
  });
});

describe("editing an amount on a log", () => {
  it("keeps the line in its place", async () => {
    const sys = await tote(await room());
    const z = await product("Zinc");
    const m = await product("Magnesium");
    const a = await product("Part A");
    const log = await change({ type: "system", id: sys.id }, [
      { product_id: z.id, amount: 1 },
      { product_id: m.id, amount: 2 },
      { product_id: a.id, amount: 3 },
    ]);
    const set = await ok("PUT", "/api/uses", {
      maintenance_id: log.id,
      uses: [
        { product_id: z.id, amount: 1 },
        { product_id: m.id, amount: 5 },
        { product_id: a.id, amount: 3 },
      ],
    });
    expect(set.map((u: { product_id: string; amount: number }) => [u.product_id, u.amount])).toEqual([
      [z.id, 1],
      [m.id, 5],
      [a.id, 3],
    ]);
    const rows = await timelineUses(t.db, { maintenance: [log.id] });
    expect(rows.get(log.id)!.map((u) => u.product_id)).toEqual([z.id, m.id, a.id]);
  });
});

describe("a finished product already on a log", () => {
  it("doesn't block saving the same set or appending a line; a new finished product is still refused", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const b = await product("Part B");
    const c = await product("Cal-Mag");
    const old = await product("Old bloom");
    const log = await change({ type: "system", id: sys.id }, [
      { product_id: a.id, amount: 40 },
      { product_id: b.id, amount: 30 },
    ]);
    const rows = async () =>
      (await usesOf({ maintenanceId: log.id }).orderBy(asc(productUse.createdAt), asc(productUse.id))).map((u) => ({
        id: u.id,
        productId: u.productId,
        containerId: u.containerId,
        amount: u.amount,
      }));
    const before = await rows();
    await ok("POST", `/api/products/${a.id}/archive`);

    // The same set: nothing changes, and the rows keep their ids and containers.
    const same = await ok("PUT", "/api/uses", {
      maintenance_id: log.id,
      uses: [
        { product_id: a.id, amount: 40 },
        { product_id: b.id, amount: 30 },
      ],
    });
    expect(same.map((u: { id: string }) => u.id)).toEqual(before.map((r) => r.id));
    expect(await rows()).toEqual(before);

    // A changed amount on another product: only that row is rewritten; the finished one stays as it was.
    await ok("PUT", "/api/uses", {
      maintenance_id: log.id,
      uses: [
        { product_id: a.id, amount: 40 },
        { product_id: b.id, amount: 35 },
      ],
    });
    const changed = await rows();
    expect(changed[0]).toEqual(before[0]);
    expect(changed[1]).toMatchObject({ productId: b.id, amount: 35 });

    // An append adds one line and leaves the rest untouched.
    const asKey = <T>(fn: () => Promise<T>) => withActor({ type: "assistant", id: null, label: "Test key" }, fn);
    const appended = await asKey(() => appendLogUse(t.db, { maintenance_id: log.id, product_id: c.id, amount: 5 }));
    expect(appended.map((u) => u.product_id)).toEqual([a.id, b.id, c.id]);
    expect((await rows()).slice(0, 2)).toEqual(changed);

    await ok("POST", `/api/products/${old.id}/archive`);
    const refused = await api("PUT", "/api/uses", {
      maintenance_id: log.id,
      uses: [
        { product_id: a.id, amount: 40 },
        { product_id: old.id, amount: 10 },
      ],
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.message).toBe(PRODUCT_MESSAGES.finished(old.name));
    await expect(
      asKey(() => appendLogUse(t.db, { maintenance_id: log.id, product_id: old.id, amount: 1 })),
    ).rejects.toThrow(PRODUCT_MESSAGES.finished(old.name));
    expect(await rows()).toHaveLength(3);
  });
});

describe("finished products on a log edit", () => {
  it("a changed line or an append of a finished product is refused; removing it is fine", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const b = await product("Part B");
    const log = await change({ type: "system", id: sys.id }, [
      { product_id: a.id, amount: 40 },
      { product_id: b.id, amount: 30 },
    ]);
    await ok("POST", `/api/products/${a.id}/archive`);
    const raised = await api("PUT", "/api/uses", {
      maintenance_id: log.id,
      uses: [
        { product_id: a.id, amount: 50 },
        { product_id: b.id, amount: 30 },
      ],
    });
    expect(raised.statusCode).toBe(400);
    expect(raised.json().error.message).toBe(PRODUCT_MESSAGES.finished(a.name));
    const twice = await api("PUT", "/api/uses", {
      maintenance_id: log.id,
      uses: [
        { product_id: a.id, amount: 40 },
        { product_id: a.id, amount: 40 },
        { product_id: b.id, amount: 30 },
      ],
    });
    expect(twice.statusCode).toBe(400);
    await expect(appendLogUse(t.db, { maintenance_id: log.id, product_id: a.id, amount: 1 })).rejects.toThrow(
      PRODUCT_MESSAGES.finished(a.name),
    );
    expect(
      await ok("PUT", "/api/uses", { maintenance_id: log.id, uses: [{ product_id: b.id, amount: 30 }] }),
    ).toHaveLength(1);
  });
});

describe("litres on a log edit", () => {
  it("only nutrient kinds keep litres; a clean ignores them", async () => {
    const sys = await tote(await room());
    const hocl = await product("HOCl", { product_role: "sanitiser", unit: "ml", size: 1000 });
    const m = await ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "clean" }, 201);
    await ok("PUT", "/api/uses", { maintenance_id: m.id, litres: 5, uses: [{ product_id: hocl.id, amount: 20 }] });
    const [row] = await t.db.select().from(maintenance).where(eq(maintenance.id, m.id));
    expect(row!.data).not.toHaveProperty("litres");
  });
});

describe("what a log edit records", () => {
  it("a PUT that changes nothing records no use.set", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const log = await change({ type: "system", id: sys.id }, [{ product_id: a.id, amount: 40 }]);
    const count = async () =>
      (
        await t.db
          .select()
          .from(activity)
          .where(and(eq(activity.action, "use.set"), eq(activity.targetId, sys.id)))
      ).length;
    await ok("PUT", "/api/uses", { maintenance_id: log.id, uses: [{ product_id: a.id, amount: 40 }] });
    expect(await count()).toBe(0);
    await ok("PUT", "/api/uses", { maintenance_id: log.id, uses: [{ product_id: a.id, amount: 45 }] });
    expect(await count()).toBe(1);
  });

  it("litres go on a care log's data; a treatment ignores them", async () => {
    const v = await vessel(await room());
    const feed = await product("Feed");
    const m = await ok("POST", "/api/maintenance", { scope_type: "vessel", scope_id: v.id, kind: "fertilize" }, 201);
    await ok("PUT", "/api/uses", { maintenance_id: m.id, litres: 3, uses: [{ product_id: feed.id, amount: 9 }] });
    const [row] = await t.db.select().from(maintenance).where(eq(maintenance.id, m.id));
    expect(row!.data).toMatchObject({ litres: 3 });
    expect(await ok("GET", `/api/dose?scope_type=vessel&scope_id=${v.id}&kind=fertilize`)).toMatchObject({
      litres: 3,
      items: [{ product_id: feed.id, amount: 9 }],
    });
    // Litres alone changed: recorded as an edit too.
    await ok("PUT", "/api/uses", { maintenance_id: m.id, litres: 4, uses: [{ product_id: feed.id, amount: 9 }] });
    const [again] = await t.db.select().from(maintenance).where(eq(maintenance.id, m.id));
    expect(again!.data).toMatchObject({ litres: 4 });
    expect((await lastActivity("use.set")).data).toMatchObject({ litres: 4 });

    const p = await plant(null);
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Mites", severity: "low" },
      201,
    );
    const tr = await ok("POST", `/api/plants/${p.id}/health-issues/${issue.id}/treatments`, { what: "Spray" }, 201);
    expect(
      await ok("PUT", "/api/uses", { treatment_id: tr.id, litres: 2, uses: [{ product_id: feed.id, amount: 1 }] }),
    ).toHaveLength(1);
    expect((await api("PUT", "/api/uses", { maintenance_id: m.id, litres: 0, uses: [] })).statusCode).toBe(400);
  });
});

describe("uses on treatments, setup and sowing", () => {
  it("a treatment's uses point at it and go when it's deleted", async () => {
    const sys = await tote(await room());
    const p = await plant({ type: "site", id: sys.sites[0]!.id });
    const neem = await product("Neem", { product_role: "pest", unit: "ml", size: 250 });
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low" },
      201,
    );
    const tr = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues/${issue.id}/treatments`,
      { what: "Neem spray", uses: [{ product_id: neem.id, amount: 5 }] },
      201,
    );
    const rows = await usesOf({ treatmentId: tr.id });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ targetType: "plant", targetId: p.id, context: "treatment" });
    expect((await lastActivity("treatment.add")).data).toMatchObject({ uses: [{ product: neem.name, amount: 5 }] });
    const events = (await ok("GET", `/api/plants/${p.id}/timeline`)) as { id: string; data: any }[];
    expect(events.find((e) => e.id === `treatment:${tr.id}`)!.data.uses).toEqual([
      { product_id: neem.id, product_name: neem.name, amount: 5, unit: "ml" },
    ]);
    await ok("DELETE", `/api/plants/${p.id}/health-issues/${issue.id}/treatments/${tr.id}`, undefined, 204);
    expect(await usesOf({ productId: neem.id })).toHaveLength(0);
  });

  it("a new system's uses are setup uses on it", async () => {
    const pebbles = await product("Clay pebbles", { product_role: "medium", unit: "kg", size: 10 });
    const sys = await tote(await room(), { uses: [{ product_id: pebbles.id, amount: 3000 }] });
    const rows = await usesOf({ productId: pebbles.id });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ targetType: "system", targetId: sys.id, context: "setup", maintenanceId: null });
    expect((await lastActivity("system.create")).data).toMatchObject({
      uses: [{ product: pebbles.name, amount: 3000, unit: "g" }],
    });
  });

  it("a sowing's uses are on the batch", async () => {
    const wool = await product("Rockwool cubes", { product_role: "medium", unit: "pcs", size: 50 });
    const v = await vessel(await room());
    const packet = await packetFor(t, "capsicum-annuum");
    const batch = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: packet, sown_count: 6, uses: [{ product_id: wool.id, amount: 6 }] },
      201,
    );
    const rows = await usesOf({ productId: wool.id });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ targetType: "batch", targetId: batch.id, context: "sowing" });
    expect((await lastActivity("batch.create")).data).toMatchObject({ uses: [{ product: wool.name, amount: 6 }] });
    expect((await ok("GET", `/api/products/${wool.id}`)).left_pcs).toBe(44);
  });

  it("today's sowing uses now; a back-dated one uses noon of its day", async () => {
    const wool = await product("Rockwool cubes", { product_role: "medium", unit: "pcs", size: 50 });
    const v = await vessel(await room());
    const packet = await packetFor(t, "capsicum-annuum");
    const tz = await zone();
    const before = Date.now();
    await ok(
      "POST",
      "/api/seed-batches",
      {
        vessel_id: v.id,
        packet_id: packet,
        sown_count: 2,
        sown_at: todayIn(tz),
        uses: [{ product_id: wool.id, amount: 2 }],
      },
      201,
    );
    const [today] = await usesOf({ productId: wool.id });
    expect(today!.time.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(today!.time.getTime()).toBeLessThanOrEqual(Date.now());
    const past = addDays(todayIn(tz), -3);
    const other = await product("Plugs", { product_role: "medium", unit: "pcs", size: 50 });
    await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: packet, sown_count: 2, sown_at: past, uses: [{ product_id: other.id, amount: 2 }] },
      201,
    );
    const [old] = await usesOf({ productId: other.id });
    expect(todayIn(tz, old!.time)).toBe(past);
    expect(old!.time.getTime()).toBeLessThan(before - 86_400_000);
  });

  it("a sowing dated ahead uses now, not the future; a changed sowing day moves its uses and their container", async () => {
    const wool = await product("Rockwool cubes", { product_role: "medium", unit: "pcs", size: 50 });
    const v = await vessel(await room());
    const packet = await packetFor(t, "capsicum-annuum");
    const ahead = addDays(todayIn("UTC"), 2);
    const before = Date.now();
    const batch = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: packet, sown_count: 6, sown_at: ahead, uses: [{ product_id: wool.id, amount: 6 }] },
      201,
    );
    const [first] = await usesOf({ productId: wool.id });
    expect(first!.time.getTime()).toBeLessThanOrEqual(Date.now());
    expect(first!.time.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const older = await ok("POST", `/api/products/${wool.id}/containers`, { size: 100, opened_on: "2026-01-01" });
    expect(older.container.id).toBe(wool.container.id);
    await ok("PATCH", `/api/seed-batches/${batch.id}`, { sown_at: "2026-02-01" });
    const [moved] = await usesOf({ productId: wool.id });
    expect(moved!.id).toBe(first!.id);
    expect(moved!.time.toISOString().slice(0, 10)).toBe("2026-02-01");
    expect(moved!.containerId).not.toBe(wool.container.id);
  });

  it("an archived product in a new system's uses saves no system", async () => {
    const old = await product("Old pebbles", { product_role: "medium", unit: "kg", size: 10 });
    await ok("POST", `/api/products/${old.id}/archive`);
    const r = await room();
    const res = await api("POST", "/api/systems", {
      location_id: r,
      type: "dwc",
      name: "Tote",
      container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 18 },
      layout: { type: "single" },
      uses: [{ product_id: old.id, amount: 100 }],
    });
    expect(res.statusCode).toBe(400);
    const systems = (await ok("GET", "/api/systems")) as { location_id: string }[];
    expect(systems.filter((s) => s.location_id === r)).toHaveLength(0);
  });
});

describe("uses on their own", () => {
  it("PUT replaces a log's uses; [] clears them", async () => {
    const sys = await tote(await room());
    const hocl = await product("HOCl", { product_role: "sanitiser", unit: "ml", size: 1000 });
    const m = await ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "clean" }, 201);
    const set = await ok("PUT", "/api/uses", { maintenance_id: m.id, uses: [{ product_id: hocl.id, amount: 20 }] });
    expect(set).toHaveLength(1);
    expect(set[0]).toMatchObject({
      product_id: hocl.id,
      amount: 20,
      context: "care",
      target: { type: "system", id: sys.id },
      log: { type: "maintenance", id: m.id, kind: "clean" },
    });
    expect((await lastActivity("use.set")).data).toMatchObject({ uses: [{ product: hocl.name, amount: 20 }] });
    await ok("PUT", "/api/uses", { maintenance_id: m.id, uses: [{ product_id: hocl.id, amount: 25 }] });
    expect(await usesOf({ maintenanceId: m.id })).toMatchObject([{ amount: 25 }]);
    expect(await ok("PUT", "/api/uses", { maintenance_id: m.id, uses: [] })).toEqual([]);
    expect(await usesOf({ maintenanceId: m.id })).toHaveLength(0);
  });

  it("PUT on a treatment and on a missing log", async () => {
    const p = await plant(null);
    const neem = await product("Neem", { product_role: "pest", unit: "ml", size: 250 });
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Mites", severity: "low" },
      201,
    );
    const tr = await ok("POST", `/api/plants/${p.id}/health-issues/${issue.id}/treatments`, { what: "Spray" }, 201);
    const set = await ok("PUT", "/api/uses", { treatment_id: tr.id, uses: [{ product_id: neem.id, amount: 3 }] });
    expect(set[0]).toMatchObject({ context: "treatment", target: { type: "plant", id: p.id } });
    expect((await api("PUT", "/api/uses", { maintenance_id: randomUUID(), uses: [] })).statusCode).toBe(404);
    expect((await api("PUT", "/api/uses", { uses: [] })).statusCode).toBe(400);
  });

  it("POST logs a standalone use; GET lists newest first; DELETE removes it", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const first = await ok(
      "POST",
      "/api/uses",
      {
        product_id: a.id,
        amount: 5,
        target_type: "system",
        target_id: sys.id,
        at: new Date(Date.now() - 3_600_000).toISOString(),
      },
      201,
    );
    expect(first).toMatchObject({ context: "other", log: null, target: { type: "system", id: sys.id, name: "Tote" } });
    expect((await lastActivity("use.log")).data).toMatchObject({ product: a.name, amount: 5, unit: "ml" });
    const second = await ok(
      "POST",
      "/api/uses",
      { product_id: a.id, amount: 7, target_type: "system", target_id: sys.id, note: "spill" },
      201,
    );
    const list = await ok("GET", `/api/uses?target_type=system&target_id=${sys.id}`);
    expect(list.map((u: { id: string }) => u.id)).toEqual([second.id, first.id]);
    expect(await ok("GET", `/api/uses?target_type=system&target_id=${sys.id}&limit=1`)).toHaveLength(1);
    expect(await ok("DELETE", `/api/uses/${first.id}`)).toEqual({ deleted: true });
    expect((await lastActivity("use.delete")).data).toMatchObject({ product: a.name, amount: 5 });
    expect((await api("DELETE", `/api/uses/${first.id}`)).statusCode).toBe(404);
    const ids = (await usesOf({ productId: a.id })).map((u) => u.id);
    expect(ids).toEqual([second.id]);
  });

  it("POST refuses an unknown target and an archived product", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const base = { product_id: a.id, amount: 5, target_type: "system", target_id: randomUUID() };
    expect((await api("POST", "/api/uses", base)).statusCode).toBe(404);
    await ok("POST", `/api/products/${a.id}/archive`);
    expect((await api("POST", "/api/uses", { ...base, target_id: sys.id })).statusCode).toBe(400);
    expect(
      await t.db
        .select()
        .from(productUse)
        .where(inArray(productUse.productId, [a.id])),
    ).toHaveLength(0);
  });

  it("two PUTs on one treatment at once end with one set", async () => {
    const p = await plant(null);
    const neem = await product("Neem", { product_role: "pest", unit: "ml", size: 250 });
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low" },
      201,
    );
    const tr = await ok("POST", `/api/plants/${p.id}/health-issues/${issue.id}/treatments`, { what: "Spray" }, 201);
    const body = { treatment_id: tr.id, uses: [{ product_id: neem.id, amount: 4 }] };
    const res = await Promise.all([api("PUT", "/api/uses", body), api("PUT", "/api/uses", body)]);
    expect(res.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(await usesOf({ treatmentId: tr.id })).toMatchObject([{ productId: neem.id, amount: 4 }]);
  });

  it("uses set by an assistant don't make the grower's log 'via assistant'", async () => {
    const sys = await tote(await room());
    const hocl = await product("HOCl", { product_role: "sanitiser", unit: "ml", size: 1000 });
    const m = await ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "clean" }, 201);
    await withActor({ type: "assistant", id: null, label: "Test key" }, () =>
      setLogUses(t.db, { maintenance_id: m.id, uses: [{ product_id: hocl.id, amount: 20 }] }),
    );
    const row = await lastActivity("use.set");
    expect(row.entryType).toBeNull();
    expect(row.data).toMatchObject({ log: { type: "maintenance", id: m.id } });
    const events = (await ok("GET", `/api/systems/${sys.id}/timeline`)) as { id: string; data: any }[];
    const item = events.find((e) => e.id === `maintenance:${m.id}`)!;
    expect(item.data.uses).toHaveLength(1);
    expect(item.data).not.toHaveProperty("via");
  });

  it("a reading task refuses uses and saves nothing", async () => {
    const sys = await tote(await room());
    const a = await product("Part A");
    const rules = (await ok("GET", `/api/care/rules?scope_type=system&scope_id=${sys.id}`)) as {
      id: string;
      kind: string;
    }[];
    const rule = rules.find((r) => r.kind === "reading")!;
    const res = await api("POST", `/api/tasks/rule:${rule.id}/done`, {
      reading: { ph: 6 },
      uses: [{ product_id: a.id, amount: 5 }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe(PRODUCT_MESSAGES.noUsesOnReading);
    expect(await ok("GET", `/api/readings/latest?scope_type=system&scope_id=${sys.id}`)).toEqual({});
  });
});
