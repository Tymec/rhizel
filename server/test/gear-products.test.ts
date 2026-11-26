import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, productContainer, productUse } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const uniq = (p: string) => `${p} ${randomUUID().slice(0, 8)}`;
const make = (extra: object = {}) =>
  ok("POST", "/api/products", { name: uniq("Part A"), product_role: "nutrient", unit: "l", size: 5, ...extra }, 201);
const use = async (p: { id: string; container: { id: string } }, amount: number, targetId: string = randomUUID()) => {
  await t.db.insert(productUse).values({
    productId: p.id,
    containerId: p.container.id,
    amount,
    time: new Date(),
    targetType: "system",
    targetId,
    context: "care",
  });
};

describe("products", () => {
  it("creates with one container opened today", async () => {
    const p = await make();
    expect(p).toMatchObject({ left_pct: 100, used_small: 0, left_pcs: null, container: { size: 5 } });
    expect(p.container.opened_on).toMatch(/^\d{4}-\d\d-\d\d$/);
    const d = await ok("GET", `/api/products/${p.id}`);
    expect(d.containers).toHaveLength(1);
    expect(d.recent_uses).toEqual([]);
  });

  it("uses lower left_pct", async () => {
    const p = await make();
    await use(p, 1500);
    expect((await ok("GET", `/api/products/${p.id}`)).left_pct).toBe(70);
  });

  it("a new container resets to 100 and old uses keep theirs", async () => {
    const p = await make();
    await use(p, 1500);
    const q = await ok("POST", `/api/products/${p.id}/containers`, {});
    expect(q.left_pct).toBe(100);
    expect(q.container.size).toBe(5);
    const d = await ok("GET", `/api/products/${p.id}`);
    expect(d.containers).toHaveLength(2);
    const rows = await t.db.select().from(productUse).where(eq(productUse.productId, p.id));
    expect(rows[0]!.containerId).toBe(p.container.id);
  });

  it("opening with a size and a day; the open container is the latest on or before today", async () => {
    const p = await make();
    const q = await ok("POST", `/api/products/${p.id}/containers`, { size: 10, opened_on: "2020-01-01" });
    // an older day does not become the open one
    expect(q.container.id).toBe(p.container.id);
    const d = await ok("GET", `/api/products/${p.id}`);
    expect(d.containers).toHaveLength(2);
  });

  it("a back-dated container takes the uses logged on or after its day from an older container", async () => {
    const p = await make();
    await t.db.update(productContainer).set({ openedOn: "2026-01-01" }).where(eq(productContainer.id, p.container.id));
    const at = async (iso: string) => {
      const [row] = await t.db
        .insert(productUse)
        .values({
          productId: p.id,
          containerId: p.container.id,
          amount: 100,
          time: new Date(iso),
          targetType: "system",
          targetId: randomUUID(),
          context: "care",
        })
        .returning();
      return row!.id;
    };
    const early = await at("2026-01-15T12:00:00Z");
    const later = await at("2026-03-01T12:00:00Z");
    const now = await at(new Date().toISOString());
    const q = await ok("POST", `/api/products/${p.id}/containers`, { opened_on: "2026-02-01" });
    expect(q.container.id).not.toBe(p.container.id);
    expect(q.used_small).toBe(200);
    const rows = await t.db.select().from(productUse).where(eq(productUse.productId, p.id));
    const on = (id: string) => rows.find((r) => r.id === id)!.containerId;
    expect(on(early)).toBe(p.container.id);
    expect(on(later)).toBe(q.container.id);
    expect(on(now)).toBe(q.container.id);
  });

  it("a product whose containers are gone still lists, with no amount left", async () => {
    const p = await make();
    await t.db.delete(productContainer).where(eq(productContainer.productId, p.id));
    const list = await ok("GET", "/api/products");
    expect(list.find((x: { id: string }) => x.id === p.id)).toMatchObject({
      container: null,
      left_pct: null,
      left_pcs: null,
      used_small: 0,
    });
    expect(await ok("GET", `/api/products/${p.id}`)).toMatchObject({ container: null, containers: [] });
    // Opening a new one needs its size then; an edit with a size opens one too.
    expect((await api("POST", `/api/products/${p.id}/containers`, {})).statusCode).toBe(400);
    expect(await ok("PATCH", `/api/products/${p.id}`, { name: uniq("Fixed") })).toMatchObject({ container: null });
    expect(await ok("PATCH", `/api/products/${p.id}`, { size: 3 })).toMatchObject({
      left_pct: 100,
      container: { size: 3 },
    });
  });

  it("an unused product's change from kg to ml records its size unchanged", async () => {
    const p = await make({ unit: "kg", size: 2, product_role: "medium" });
    await ok("PATCH", `/api/products/${p.id}`, { unit: "ml", name: uniq("Renamed") });
    const [entry] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "product.update"), eq(activity.targetId, p.id)));
    expect((entry!.data as { changes: Record<string, unknown> }).changes.size).toBeUndefined();
    expect((await ok("GET", `/api/products/${p.id}`)).container.size).toBe(2);
  });

  it("pcs products count pieces", async () => {
    const p = await make({ unit: "pcs", size: 50, product_role: "medium" });
    await use(p, 18);
    const d = await ok("GET", `/api/products/${p.id}`);
    expect(d.left_pcs).toBe(32);
  });

  it("a unit change that changes the small unit is refused once used", async () => {
    const p = await make();
    await use(p, 10);
    expect((await api("PATCH", `/api/products/${p.id}`, { unit: "kg" })).statusCode).toBe(409);
    expect((await ok("PATCH", `/api/products/${p.id}`, { unit: "ml", size: 5000 })).unit).toBe("ml");
  });

  it("l to ml keeps the amount left", async () => {
    const p = await make();
    await use(p, 1500);
    const q = await ok("PATCH", `/api/products/${p.id}`, { unit: "ml" });
    expect(q).toMatchObject({ unit: "ml", left_pct: 70, container: { size: 5000 } });
  });

  it("size edits the open container", async () => {
    const p = await make();
    const q = await ok("PATCH", `/api/products/${p.id}`, { size: 8 });
    expect(q.container).toMatchObject({ id: p.container.id, size: 8 });
  });

  it("delete refuses a used product; an unused one goes with its containers", async () => {
    const used = await make();
    await use(used, 5);
    expect((await api("DELETE", `/api/products/${used.id}`)).statusCode).toBe(409);
    const free = await make();
    expect(await ok("DELETE", `/api/products/${free.id}`)).toEqual({ deleted: true });
    expect((await api("GET", `/api/products/${free.id}`)).statusCode).toBe(404);
    expect(await t.db.select().from(productContainer).where(eq(productContainer.productId, free.id))).toHaveLength(0);
  });

  it("archive hides it from the default list; restore brings it back", async () => {
    const p = await make();
    const a = await ok("POST", `/api/products/${p.id}/archive`);
    expect(a.archived_at).toBeTruthy();
    const ids = async (q = "") => (await ok("GET", `/api/products${q}`)).map((x: { id: string }) => x.id);
    expect(await ids()).not.toContain(p.id);
    expect(await ids("?include_archived=true")).toContain(p.id);
    expect(await ids("?include_archived=false")).not.toContain(p.id);
    await ok("POST", `/api/products/${p.id}/restore`);
    expect(await ids()).toContain(p.id);
    // archived products can still be patched
    await ok("POST", `/api/products/${p.id}/archive`);
    expect((await ok("PATCH", `/api/products/${p.id}`, { notes: "x" })).notes).toBe("x");
  });

  it("lists by role order, then name", async () => {
    const tag = uniq("ord");
    for (const [name, product_role] of [
      ["Zed", "medium"],
      ["Bee", "supplement"],
      ["Beta", "nutrient"],
      ["Alpha", "nutrient"],
      ["Aaa", "supplement"],
    ] as const)
      await make({ name: `${tag} ${name}`, product_role });
    const mine = (await ok("GET", "/api/products")).filter((p: { name: string }) => p.name.startsWith(tag));
    expect(mine.map((p: { name: string }) => p.name.slice(tag.length + 1))).toEqual([
      "Alpha",
      "Beta",
      "Aaa",
      "Bee",
      "Zed",
    ]);
  });

  it("detail has the newest uses with target names and a log link", async () => {
    const p = await make();
    const sys = await tote(await room());
    await use(p, 3, sys.id);
    const d = await ok("GET", `/api/products/${p.id}`);
    expect(d.recent_uses[0]).toMatchObject({
      product_id: p.id,
      amount: 3,
      unit: "ml",
      target: { type: "system", id: sys.id, name: "Tote" },
      context: "care",
      log: null,
    });
  });
});
