import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listPurchases } from "../src/costs/purchases.js";
import { activity, productContainer, purchase, purchaseLine, seedBatch } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, plant, vessel } = careApi(() => t);
let roomId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
});
afterAll(() => t?.close());

const uniq = (p: string) => `${p} ${randomUUID().slice(0, 8)}`;
const product = (extra: object = {}) =>
  ok("POST", "/api/products", { name: uniq("Part A"), product_role: "nutrient", unit: "l", size: 5, ...extra }, 201);
const packet = async () =>
  (await ok("POST", "/api/packets", { species_id: "capsicum-annuum", count_kind: "exact", count: 10 }, 201))
    .id as string;
const equip = async () =>
  (await ok("POST", "/api/equipment", { location_id: roomId, kind: "light", name: uniq("Light"), watts: 40 }, 201))
    .id as string;

describe("purchases", () => {
  it("creates a many-line purchase with splits and links", async () => {
    const [a, b, c] = [
      await plant({ type: "vessel", id: await vesselId() }, { name: "Plant A" }),
      await plant({ type: "vessel", id: await vesselId() }, { name: "Plant B" }),
      await plant({ type: "vessel", id: await vesselId() }, { name: "Plant C" }),
    ];
    const [p1, p2, p3] = [await product(), await product(), await product()];
    const targets = [a, b, c].map((x) => ({ type: "plant", id: x.id }));
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-20",
        shop: "Garden centre",
        lines: [
          { what: "Soil", amount_minor: 4000, split: { mode: "even", targets } },
          {
            what: "Pots",
            amount_minor: 5400,
            split: {
              mode: "ratio",
              targets: [
                { ...targets[0], typed: 2 },
                { ...targets[1], typed: 1 },
                { ...targets[2], typed: 1 },
              ],
            },
          },
          { what: "Part A", amount_minor: 3000, quantity: 2, link: { type: "product", id: p1.id } },
          { what: "Part B", amount_minor: 2000, link: { type: "product", id: p2.id } },
          { what: "Part C", amount_minor: 1240, link: { type: "product", id: p3.id } },
          { what: "Bag", amount_minor: 3000 },
        ],
      },
      201,
    );
    expect(p.total_minor).toBe(18640);
    expect(p.lines).toHaveLength(6);
    const ratio = p.lines[1].split.targets.map((x: { share_minor: number }) => x.share_minor);
    expect(ratio).toEqual([2700, 1350, 1350]);
    const even = p.lines[0].split.targets.map((x: { share_minor: number }) => x.share_minor);
    expect(even).toEqual([1334, 1333, 1333]);
    expect(p.lines[2]).toMatchObject({ kind: "shelf", link: { type: "product", name: p1.name } });
    expect(p.lines[5]).toMatchObject({ kind: "other", link: null, split: null });
    const got = await ok("GET", `/api/purchases/${p.id}`);
    expect(got.lines[1].split.targets.map((x: { name: string }) => x.name)).toEqual(["Plant A", "Plant B", "Plant C"]);
    const list = await ok("GET", "/api/purchases?preset=all");
    expect(list.find((x: { id: string }) => x.id === p.id)).toMatchObject({
      lines: 6,
      total_minor: 18640,
      has_receipt: false,
    });
  });

  it("refuses splits that don't add up, with plain messages", async () => {
    const x = await plant({ type: "vessel", id: await vesselId() });
    const y = await plant({ type: "vessel", id: await vesselId() });
    const bad = async (mode: string, typed: number[], message: string) => {
      const res = await api("POST", "/api/purchases", {
        bought_on: "2026-11-20",
        lines: [
          {
            what: "Soil",
            amount_minor: 1000,
            split: { mode, targets: [x, y].map((p, i) => ({ type: "plant", id: p.id, typed: typed[i] })) },
          },
        ],
      });
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json().error.message).toBe(message);
    };
    await bad("percent", [50, 30], "Percentages have to add up to 100");
    await bad("amount", [500, 400], "The amounts have to add up to the line");
    await bad("ratio", [0, 0], "Give at least one share above 0");
  });

  it("names a link or split target that doesn't exist", async () => {
    const res = await api("POST", "/api/purchases", {
      bought_on: "2026-11-20",
      lines: [{ what: "x", amount_minor: 1, link: { type: "packet", id: randomUUID() } }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("That packet doesn't exist");
    const arch = await product();
    await ok("POST", `/api/products/${arch.id}/archive`);
    expect(
      (
        await api("POST", "/api/purchases", {
          bought_on: "2026-11-20",
          lines: [{ what: "x", amount_minor: 1, link: { type: "product", id: arch.id } }],
        })
      ).statusCode,
    ).toBe(400);
    const split = await api("POST", "/api/purchases", {
      bought_on: "2026-11-20",
      lines: [{ what: "x", amount_minor: 1, split: { mode: "even", targets: [{ type: "room", id: randomUUID() }] } }],
    });
    expect(split.statusCode).toBe(400);
  });

  it("a second line on the same packet is a 409", async () => {
    const pk = await packet();
    const line = { what: "Seeds", amount_minor: 500, link: { type: "packet", id: pk } };
    await ok("POST", "/api/purchases", { bought_on: "2026-11-01", lines: [line] }, 201);
    expect((await api("POST", "/api/purchases", { bought_on: "2026-11-02", lines: [line] })).statusCode).toBe(409);
    expect(
      (await api("POST", "/api/purchases", { bought_on: "2026-11-02", lines: [line, { ...line, what: "again" }] }))
        .statusCode,
    ).toBe(409);
  });

  it("patch replaces lines, keeping those that send their id", async () => {
    const pr = await product();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-01",
        lines: [
          { what: "A", amount_minor: 100, link: { type: "product", id: pr.id } },
          { what: "B", amount_minor: 200 },
        ],
      },
      201,
    );
    const keep = p.lines[0].id;
    const patched = await ok("PATCH", `/api/purchases/${p.id}`, {
      shop: "Shop",
      lines: [
        { id: keep, what: "A2", amount_minor: 150, link: { type: "product", id: pr.id } },
        { what: "C", amount_minor: 5 },
      ],
    });
    expect(patched.shop).toBe("Shop");
    expect(patched.lines.map((l: { what: string }) => l.what)).toEqual(["A2", "C"]);
    expect(patched.lines[0].id).toBe(keep);
    expect(patched.total_minor).toBe(155);
    const foreign = await api("PATCH", `/api/purchases/${p.id}`, {
      lines: [{ id: randomUUID(), what: "Z", amount_minor: 1 }],
    });
    expect(foreign.statusCode).toBe(400);
  });

  it("lists split targets by name", async () => {
    const mkPlant = async (name: string) => plant({ type: "vessel", id: await vesselId() }, { name });
    const [z, a, m] = [await mkPlant("Zinnia"), await mkPlant("Aster"), await mkPlant("Mint")];
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-02",
        lines: [
          {
            what: "Soil",
            amount_minor: 300,
            split: { mode: "even", targets: [z, a, m].map((x) => ({ type: "plant", id: x.id })) },
          },
        ],
      },
      201,
    );
    expect(p.lines[0].split.targets.map((x: { name: string }) => x.name)).toEqual(["Aster", "Mint", "Zinnia"]);
  });

  it("editing a purchase whose product was archived later still works", async () => {
    const pr = await product();
    const p = await ok(
      "POST",
      "/api/purchases",
      { bought_on: "2026-11-02", lines: [{ what: "A", amount_minor: 100, link: { type: "product", id: pr.id } }] },
      201,
    );
    await ok("POST", `/api/products/${pr.id}/archive`);
    const line = p.lines[0];
    const res = await api("PATCH", `/api/purchases/${p.id}`, {
      shop: "New shop",
      lines: [{ id: line.id, what: "A", amount_minor: 100, link: { type: "product", id: pr.id } }],
    });
    expect(res.statusCode, res.body).toBe(200);
  });

  it("a packet link can move to a new line or swap between lines", async () => {
    const [k1, k2] = [await packet(), await packet()];
    const link = (id: string) => ({ type: "packet", id });
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-02",
        lines: [
          { what: "One", amount_minor: 100, link: link(k1) },
          { what: "Two", amount_minor: 200, link: link(k2) },
        ],
      },
      201,
    );
    const [l1, l2] = p.lines;
    const swapped = await ok("PATCH", `/api/purchases/${p.id}`, {
      lines: [
        { id: l1.id, what: "One", amount_minor: 100, link: link(k2) },
        { id: l2.id, what: "Two", amount_minor: 200, link: link(k1) },
      ],
    });
    expect(swapped.lines.map((l: { link: { id: string } }) => l.link.id)).toEqual([k2, k1]);
    const moved = await ok("PATCH", `/api/purchases/${p.id}`, {
      lines: [
        { id: l1.id, what: "One", amount_minor: 100, link: null },
        { id: l2.id, what: "Two", amount_minor: 200, link: null },
        { what: "New", amount_minor: 5, link: link(k2) },
      ],
    });
    expect(moved.lines[2].link.id).toBe(k2);
  });

  it("a line with open bottles keeps its product and enough quantity", async () => {
    const pr = await product();
    const other = await product();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-02",
        lines: [{ what: "A", amount_minor: 400, quantity: 2, link: { type: "product", id: pr.id } }],
      },
      201,
    );
    const id = p.lines[0].id;
    await ok("POST", `/api/products/${pr.id}/containers`, { purchase_line_id: id });
    await ok("POST", `/api/products/${pr.id}/containers`, { purchase_line_id: id });
    const msg = "Bottles from this line are already open; change their price on the product page first";
    for (const lines of [
      [{ id, what: "A", amount_minor: 400, quantity: 2, link: { type: "product", id: other.id } }],
      [{ id, what: "A", amount_minor: 400, quantity: 2, link: null }],
      [{ id, what: "A", amount_minor: 400, quantity: 1, link: { type: "product", id: pr.id } }],
      // Dropping the line would strip the price from those bottles' uses.
      [{ what: "B", amount_minor: 400 }],
    ]) {
      const res = await api("PATCH", `/api/purchases/${p.id}`, { lines });
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().error.message).toBe(msg);
    }
    const okRes = await api("PATCH", `/api/purchases/${p.id}`, {
      lines: [{ id, what: "A", amount_minor: 900, quantity: 3, link: { type: "product", id: pr.id } }],
    });
    expect(okRes.statusCode, okRes.body).toBe(200);
  });

  it("a medium's bags are called bags in the refusal", async () => {
    const soil = await product({ product_role: "medium", unit: "l", size: 20 });
    const p = await ok(
      "POST",
      "/api/purchases",
      { bought_on: "2026-11-02", lines: [{ what: "Soil", amount_minor: 900, link: { type: "product", id: soil.id } }] },
      201,
    );
    await ok("POST", `/api/products/${soil.id}/containers`, { purchase_line_id: p.lines[0].id });
    const res = await api("PATCH", `/api/purchases/${p.id}`, { lines: [{ what: "Other", amount_minor: 1 }] });
    expect(res.json().error.message).toBe(
      "Bags from this line are already open; change their price on the product page first",
    );
  });

  it("a kept line keeps the fields a patch leaves out", async () => {
    const pr = await product();
    const x = await plant({ type: "vessel", id: await vesselId() });
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-02",
        lines: [
          { what: "Part A", amount_minor: 900, quantity: 3, link: { type: "product", id: pr.id } },
          {
            what: "Pots",
            amount_minor: 600,
            split: { mode: "ratio", targets: [{ type: "plant", id: x.id, typed: 2 }] },
          },
        ],
      },
      201,
    );
    const [a, b] = p.lines;
    const got = await ok("PATCH", `/api/purchases/${p.id}`, {
      lines: [
        { id: a.id, amount_minor: 1200 },
        { id: b.id, what: "Big pots" },
      ],
    });
    expect(got.lines[0]).toMatchObject({ what: "Part A", amount_minor: 1200, quantity: 3, link: { id: pr.id } });
    expect(got.lines[1]).toMatchObject({ what: "Big pots", amount_minor: 600, split: { mode: "ratio" } });
    expect(got.lines[1].split.targets[0]).toMatchObject({ id: x.id, typed: 2, share_minor: 600 });
    // null clears; a link on top of a kept split is refused.
    const cleared = await ok("PATCH", `/api/purchases/${p.id}`, { lines: [{ id: a.id, link: null }, { id: b.id }] });
    expect(cleared.lines[0]).toMatchObject({ link: null, kind: "other" });
    const both = await api("PATCH", `/api/purchases/${p.id}`, {
      lines: [{ id: b.id, link: { type: "product", id: pr.id } }],
    });
    expect(both.statusCode).toBe(400);
  });

  it("refuses a day after today", async () => {
    const future = "2999-01-01";
    const made = await api("POST", "/api/purchases", { bought_on: future, lines: [{ what: "x", amount_minor: 1 }] });
    expect(made.statusCode).toBe(400);
    expect(made.json().error.message).toBe("The day can't be after today");
    const p = await ok(
      "POST",
      "/api/purchases",
      { bought_on: "2026-11-02", lines: [{ what: "x", amount_minor: 1 }] },
      201,
    );
    expect((await api("PATCH", `/api/purchases/${p.id}`, { bought_on: future })).statusCode).toBe(400);
    expect(
      (await api("PUT", `/api/prices/packet/${await packet()}`, { amount_minor: 1, bought_on: future })).statusCode,
    ).toBe(400);
  });

  it("a deleted target shows as Deleted and doesn't block editing; a product on a purchase can't be deleted", async () => {
    const gone = (await ok("POST", "/api/locations", { name: uniq("Shed") }, 201)).id as string;
    const pr = await product();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-02",
        lines: [
          { what: "Film", amount_minor: 500, split: { mode: "even", targets: [{ type: "room", id: gone }] } },
          { what: "Part A", amount_minor: 500, link: { type: "product", id: pr.id } },
        ],
      },
      201,
    );
    await ok("DELETE", `/api/locations/${gone}`, undefined, 204);
    const got = await ok("GET", `/api/purchases/${p.id}`);
    expect(got.lines[0].split.targets[0].name).toBe("Deleted");
    const res = await api("PATCH", `/api/purchases/${p.id}`, {
      shop: "Shop",
      lines: [{ id: got.lines[0].id, amount_minor: 700 }, { id: got.lines[1].id }],
    });
    expect(res.statusCode, res.body).toBe(200);
    const del = await api("DELETE", `/api/products/${pr.id}`);
    expect(del.statusCode).toBe(409);
    expect(del.json().error.message).toBe("This product is on a purchase; archive it instead");
  });

  it("says each split target's room, and where the lines went", async () => {
    const x = await plant({ type: "vessel", id: await vesselId() }, { name: "Monstera A" });
    const y = await plant({ type: "vessel", id: await vesselId() }, { name: "Monstera B" });
    const pk = await packet();
    const pr = await product();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-03",
        lines: [
          {
            what: "Pots",
            amount_minor: 500,
            split: { mode: "even", targets: [x, y].map((q) => ({ type: "plant", id: q.id })) },
          },
          { what: "Seeds", amount_minor: 100, link: { type: "packet", id: pk } },
          { what: "Part A", amount_minor: 100, link: { type: "product", id: pr.id } },
          { what: "Bag", amount_minor: 100 },
        ],
      },
      201,
    );
    const rooms = await ok("GET", "/api/locations");
    const name = rooms.find((l: { id: string }) => l.id === roomId).name;
    expect(p.lines[0].split.targets.map((q: { room: string }) => q.room)).toEqual([name, name]);
    const item = (await ok("GET", "/api/purchases?from=2026-11-03&to=2026-11-03")).find(
      (q: { id: string }) => q.id === p.id,
    );
    expect(item.where).toEqual({ names: ["Monstera A", "Monstera B"], packets: 1, shelf: 1, equipment: 0, general: 1 });
  });

  it("lists in a fixed number of queries however many packets", async () => {
    let n = 0;
    const counting = new Proxy(t.db, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv);
        if (prop !== "select") return v;
        return (...args: unknown[]) => {
          n++;
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const range = { from: "2030-01-01", to: "2030-01-31" };
    const run = async () => {
      n = 0;
      await listPurchases(counting, range);
      return n;
    };
    const add = async () =>
      t.db.transaction(async (tx) => {
        const [pu] = await tx.insert(purchase).values({ boughtOn: "2030-01-05" }).returning();
        await tx.insert(purchaseLine).values({
          purchaseId: pu!.id,
          position: 0,
          what: "Seeds",
          amountMinor: 1,
          linkType: "packet",
          linkId: await packet(),
        });
      });
    await add();
    const one = await run();
    for (let i = 0; i < 4; i++) await add();
    expect(await run()).toBe(one);
  });

  it("lists newest first within a range", async () => {
    const mk = (bought_on: string) =>
      ok("POST", "/api/purchases", { bought_on, shop: uniq("S"), lines: [{ what: "x", amount_minor: 1 }] }, 201);
    const old = await mk("2020-01-05");
    const newer = await mk("2020-02-05");
    const got = await ok("GET", "/api/purchases?from=2020-01-01&to=2020-12-31");
    const ids = got.map((x: { id: string }) => x.id);
    expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(old.id));
    expect((await ok("GET", "/api/purchases?from=2020-02-01&to=2020-12-31")).map((x: { id: string }) => x.id)).toEqual([
      newer.id,
    ]);
    expect((await api("GET", "/api/purchases?preset=custom")).statusCode).toBe(400);
  });
});

describe("price fields", () => {
  it("sets, edits and removes a packet's price", async () => {
    const pk = await packet();
    const a = await ok("PUT", `/api/prices/packet/${pk}`, { amount_minor: 1099 });
    expect(a.line).toMatchObject({ amount_minor: 1099, link: { type: "packet", id: pk }, kind: "plants_seeds" });
    expect((await ok("GET", `/api/prices/packet/${pk}`)).price).toMatchObject({ amount_minor: 1099 });
    const before = (await t.db.select().from(purchase)).length;
    const b = await ok("PUT", `/api/prices/packet/${pk}`, {
      amount_minor: 1299,
      shop: "Seed shop",
      bought_on: "2026-10-10",
    });
    expect(b.line.amount_minor).toBe(1299);
    expect((await t.db.select().from(purchase)).length).toBe(before);
    const got = await ok("GET", `/api/prices/packet/${pk}`);
    expect(got.price).toMatchObject({ amount_minor: 1299, bought_on: "2026-10-10" });
    expect((await ok("PUT", `/api/prices/packet/${pk}`, { amount_minor: null })).line).toBeNull();
    expect((await ok("GET", `/api/prices/packet/${pk}`)).price).toBeNull();
    expect((await t.db.select().from(purchase)).length).toBe(before - 1);
  });

  it("records only what changed", async () => {
    const pk = await packet();
    await ok("PUT", `/api/prices/packet/${pk}`, { amount_minor: 500, bought_on: "2026-10-01" });
    const pid = (await ok("GET", `/api/prices/packet/${pk}`)).price.purchase_id as string;
    const updates = async () =>
      (await t.db.select().from(activity)).filter((r) => r.action === "purchase.update" && r.targetId === pid);
    await ok("PUT", `/api/prices/packet/${pk}`, { amount_minor: 500 });
    expect(await updates()).toHaveLength(0);
    await ok("PUT", `/api/prices/packet/${pk}`, { amount_minor: 500, bought_on: "2026-10-02", shop: "Seed shop" });
    const [row] = await updates();
    expect((row!.data as { changes: object }).changes).toEqual({
      bought_on: ["2026-10-01", "2026-10-02"],
      shop: [null, "Seed shop"],
    });
  });

  it("a price sharing its purchase with other lines can't move that purchase's day or shop", async () => {
    const pk = await packet();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-10-01",
        shop: "Garden centre",
        lines: [
          { what: "Seeds", amount_minor: 500, link: { type: "packet", id: pk } },
          { what: "Soil", amount_minor: 900 },
        ],
      },
      201,
    );
    const moved = await api("PUT", `/api/prices/packet/${pk}`, { amount_minor: 500, bought_on: "2026-10-05" });
    expect(moved.statusCode).toBe(409);
    expect(moved.json().error.message).toMatch(/other lines/);
    expect((await api("PUT", `/api/prices/packet/${pk}`, { amount_minor: 500, shop: "Other" })).statusCode).toBe(409);
    // The amount alone, or the same day and shop, still saves.
    expect(
      (await ok("PUT", `/api/prices/packet/${pk}`, { amount_minor: 600, bought_on: "2026-10-01" })).line.amount_minor,
    ).toBe(600);
    expect(await ok("GET", `/api/purchases/${p.id}`)).toMatchObject({
      bought_on: "2026-10-01",
      shop: "Garden centre",
      total_minor: 1500,
    });
  });

  it("defaults the day from the thing", async () => {
    const e = await equip();
    await ok("PATCH", `/api/equipment/${e}`, { in_use_since: "2026-03-03" });
    await ok("PUT", `/api/prices/equipment/${e}`, { amount_minor: 5000 });
    expect((await ok("GET", `/api/prices/equipment/${e}`)).price.bought_on).toBe("2026-03-03");
    const pl = await plant(null, { acquired_at: "2026-02-02" });
    await ok("PUT", `/api/prices/plant/${pl.id}`, { amount_minor: 900 });
    expect((await ok("GET", `/api/prices/plant/${pl.id}`)).price.bought_on).toBe("2026-02-02");
    expect((await api("PUT", `/api/prices/packet/${randomUUID()}`, { amount_minor: 1 })).statusCode).toBe(400);
  });

  it("deleting a packet or equipment removes its line (and the empty purchase)", async () => {
    const pk = await packet();
    const e = await equip();
    const l = await ok("PUT", `/api/prices/packet/${pk}`, { amount_minor: 100 });
    await ok("PUT", `/api/prices/equipment/${e}`, { amount_minor: 200 });
    const pid = (await ok("GET", `/api/prices/packet/${pk}`)).price.purchase_id as string;
    await ok("DELETE", `/api/packets/${pk}`);
    expect(await t.db.select().from(purchaseLine).where(eq(purchaseLine.id, l.line.id))).toHaveLength(0);
    expect(await t.db.select().from(purchase).where(eq(purchase.id, pid))).toHaveLength(0);
    const eid = (await ok("GET", `/api/prices/equipment/${e}`)).price.purchase_id as string;
    await ok("DELETE", `/api/equipment/${e}`);
    expect(await t.db.select().from(purchase).where(eq(purchase.id, eid))).toHaveLength(0);
  });

  it("deleting a thing keeps the rest of a shared purchase", async () => {
    const pk = await packet();
    const e = await equip();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-01",
        lines: [
          { what: "Seeds", amount_minor: 100, link: { type: "packet", id: pk } },
          { what: "Lamp", amount_minor: 900, link: { type: "equipment", id: e } },
        ],
      },
      201,
    );
    await ok("DELETE", `/api/packets/${pk}`);
    const left = await ok("GET", `/api/purchases/${p.id}`);
    expect(left.lines.map((l: { what: string }) => l.what)).toEqual(["Lamp"]);
  });
});

describe("unopened and containers", () => {
  const withLine = async (quantity = 2) => {
    const pr = await product();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-01",
        shop: "Hydro shop",
        lines: [{ what: "Part A", amount_minor: 4000, quantity, link: { type: "product", id: pr.id } }],
      },
      201,
    );
    return { pr, p, line: p.lines[0].id as string };
  };

  it("counts what's left to open", async () => {
    const { pr, line } = await withLine();
    expect(await ok("GET", `/api/products/${pr.id}/unopened`)).toEqual([
      expect.objectContaining({
        line_id: line,
        left: 2,
        unit_minor: 2000,
        shop: "Hydro shop",
        bought_on: "2026-11-01",
      }),
    ]);
    await ok("POST", `/api/products/${pr.id}/containers`, { purchase_line_id: line });
    expect((await ok("GET", `/api/products/${pr.id}/unopened`))[0].left).toBe(1);
    // the default takes the oldest unopened line
    await ok("POST", `/api/products/${pr.id}/containers`, {});
    expect(await ok("GET", `/api/products/${pr.id}/unopened`)).toEqual([]);
    const cs = await t.db.select().from(productContainer).where(eq(productContainer.productId, pr.id));
    expect(cs.filter((c) => c.purchaseLineId === line)).toHaveLength(2);
  });

  it("a line with nothing left, or another product's, is refused; null means no price", async () => {
    const { pr, line } = await withLine(1);
    const other = await product();
    expect((await api("POST", `/api/products/${other.id}/containers`, { purchase_line_id: line })).statusCode).toBe(
      400,
    );
    await ok("POST", `/api/products/${pr.id}/containers`, { purchase_line_id: line });
    expect((await api("POST", `/api/products/${pr.id}/containers`, { purchase_line_id: line })).statusCode).toBe(400);
    const { pr: pr2, line: l2 } = await withLine(1);
    await ok("POST", `/api/products/${pr2.id}/containers`, { purchase_line_id: null });
    expect((await ok("GET", `/api/products/${pr2.id}/unopened`))[0].line_id).toBe(l2);
  });

  it("opening with a price makes a purchase; deleting it unlinks the container", async () => {
    const pr = await product();
    await ok("POST", `/api/products/${pr.id}/containers`, { price_minor: 8900 });
    const [c] = (await t.db.select().from(productContainer).where(eq(productContainer.productId, pr.id))).filter(
      (x) => x.purchaseLineId,
    );
    expect(c).toBeDefined();
    const [ln] = await t.db.select().from(purchaseLine).where(eq(purchaseLine.id, c!.purchaseLineId!));
    expect(ln).toMatchObject({ amountMinor: 8900, quantity: 1, linkType: "product", linkId: pr.id });
    await ok("DELETE", `/api/purchases/${ln!.purchaseId}`);
    const [after] = await t.db.select().from(productContainer).where(eq(productContainer.id, c!.id));
    expect(after!.purchaseLineId).toBeNull();
    expect(await t.db.select().from(purchase).where(eq(purchase.id, ln!.purchaseId))).toHaveLength(0);
  });
});

describe("a container's price", () => {
  it("a new product can come with a price, or take a general line from an earlier purchase", async () => {
    const typed = await product({ price_minor: 4500 });
    expect(typed.container.price).toMatchObject({ unit_minor: 4500, shop: null });
    const p = await ok(
      "POST",
      "/api/purchases",
      { bought_on: "2026-11-01", shop: "Hydro shop", lines: [{ what: "Part B 5 l", amount_minor: 8900, quantity: 2 }] },
      201,
    );
    const fromLine = await product({ purchase_line_id: p.lines[0].id });
    expect(fromLine.container.price).toMatchObject({
      line_id: p.lines[0].id,
      purchase_id: p.id,
      bought_on: "2026-11-01",
      shop: "Hydro shop",
      unit_minor: 4450,
    });
    expect((await ok("GET", `/api/purchases/${p.id}`)).lines[0]).toMatchObject({
      kind: "shelf",
      link: { id: fromLine.id },
    });
    expect((await ok("GET", `/api/products/${fromLine.id}/unopened`))[0].left).toBe(1);
    // A line already linked can't be taken.
    expect(
      (
        await api("POST", "/api/products", {
          name: "X",
          product_role: "nutrient",
          unit: "l",
          size: 1,
          purchase_line_id: p.lines[0].id,
        })
      ).statusCode,
    ).toBe(400);
    expect((await product()).container.price).toBeNull();
  });

  it("the bottle on the shelf gets, changes or loses its price", async () => {
    const pr = await product();
    const cid = pr.container.id as string;
    const url = `/api/products/${pr.id}/containers/${cid}`;
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-01",
        shop: "Hydro shop",
        lines: [{ what: "Part A", amount_minor: 8000, quantity: 1, link: { type: "product", id: pr.id } }],
      },
      201,
    );
    const line = p.lines[0].id as string;
    const set = await ok("PATCH", url, { purchase_line_id: line });
    expect(set.container.price).toMatchObject({ line_id: line, unit_minor: 8000, shop: "Hydro shop" });
    // The next bottle no longer takes that line by default.
    expect(await ok("GET", `/api/products/${pr.id}/unopened`)).toEqual([]);
    // Same line again: nothing changes.
    expect((await ok("PATCH", url, { purchase_line_id: line })).container.price.line_id).toBe(line);
    const typed = await ok("PATCH", url, { price_minor: 7000 });
    expect(typed.container.price).toMatchObject({ unit_minor: 7000, bought_on: pr.container.opened_on });
    expect((await ok("GET", `/api/products/${pr.id}`)).containers[0].price.unit_minor).toBe(7000);
    // The first line is free again.
    expect((await ok("GET", `/api/products/${pr.id}/unopened`)).map((l: { line_id: string }) => l.line_id)).toContain(
      line,
    );
    expect((await ok("PATCH", url, { purchase_line_id: null })).container.price).toBeNull();
    // Another product's line, both or neither: refused.
    const other = await product({ price_minor: 100 });
    expect((await api("PATCH", url, { purchase_line_id: other.container.price.line_id })).statusCode).toBe(400);
    expect((await api("PATCH", url, { purchase_line_id: line, price_minor: 1 })).statusCode).toBe(400);
    expect((await api("PATCH", url, {})).statusCode).toBe(400);
    expect(
      (await api("PATCH", `/api/products/${pr.id}/containers/${randomUUID()}`, { price_minor: 1 })).statusCode,
    ).toBe(404);
    const acts = (await t.db.select().from(activity)).filter(
      (r) => r.action === "product.update" && r.targetId === pr.id,
    );
    expect(acts.map((r) => (r.data as { changes: { price: unknown } }).changes.price)).toEqual([
      [null, 8000],
      [8000, 7000],
      [7000, null],
    ]);
  });
});

describe("a typed container price", () => {
  const ofProduct = async (id: string) =>
    (await t.db.select().from(purchaseLine).where(eq(purchaseLine.linkId, id))).map((l) => l.amountMinor);

  it("retyped, it changes the one purchase the app made (no double count); its day stays", async () => {
    const pr = await product();
    const url = `/api/products/${pr.id}/containers/${pr.container.id}`;
    await ok("PATCH", url, { price_minor: 8900 });
    const [first] = await t.db.select().from(purchaseLine).where(eq(purchaseLine.linkId, pr.id));
    const [p1] = await t.db.select().from(purchase).where(eq(purchase.id, first!.purchaseId));
    const again = await ok("PATCH", url, { price_minor: 9800 });
    expect(again.container.price).toMatchObject({ unit_minor: 9800, line_id: first!.id });
    expect(await ofProduct(pr.id)).toEqual([9800]);
    const [p2] = await t.db.select().from(purchase).where(eq(purchase.id, first!.purchaseId));
    expect(p2!.boughtOn).toBe(p1!.boughtOn);
    expect(await ok("GET", `/api/products/${pr.id}/unopened`)).toEqual([]);
  });

  it("No price after a typed price removes that purchase", async () => {
    const pr = await product();
    const url = `/api/products/${pr.id}/containers/${pr.container.id}`;
    await ok("PATCH", url, { price_minor: 8900 });
    const [line] = await t.db.select().from(purchaseLine).where(eq(purchaseLine.linkId, pr.id));
    expect((await ok("PATCH", url, { purchase_line_id: null })).container.price).toBeNull();
    expect(await t.db.select().from(purchase).where(eq(purchase.id, line!.purchaseId))).toHaveLength(0);
    expect(await ofProduct(pr.id)).toEqual([]);
  });

  it("a typed price made when adding the product goes when a receipt line replaces it", async () => {
    const pr = await product({ price_minor: 4000 });
    const auto = pr.container.price.purchase_id as string;
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-01",
        lines: [{ what: "Part A", amount_minor: 5000, link: { type: "product", id: pr.id } }],
      },
      201,
    );
    const url = `/api/products/${pr.id}/containers/${pr.container.id}`;
    await ok("PATCH", url, { purchase_line_id: p.lines[0].id });
    expect(await t.db.select().from(purchase).where(eq(purchase.id, auto))).toHaveLength(0);
  });

  it("a grower's own receipt line swapped out stays, and is unopened again", async () => {
    const pr = await product();
    const p = await ok(
      "POST",
      "/api/purchases",
      {
        bought_on: "2026-11-01",
        lines: [{ what: "Part A", amount_minor: 8000, link: { type: "product", id: pr.id } }],
      },
      201,
    );
    const url = `/api/products/${pr.id}/containers/${pr.container.id}`;
    await ok("PATCH", url, { purchase_line_id: p.lines[0].id });
    await ok("PATCH", url, { price_minor: 7000 });
    expect((await ok("GET", `/api/purchases/${p.id}`)).total_minor).toBe(8000);
    expect((await ok("GET", `/api/products/${pr.id}/unopened`)).map((l: { line_id: string }) => l.line_id)).toEqual([
      p.lines[0].id,
    ]);
    await ok("PATCH", url, { purchase_line_id: null });
    expect((await ok("GET", `/api/purchases/${p.id}`)).total_minor).toBe(8000);
  });

  it("a new product taking a general line logs it on the purchase", async () => {
    const p = await ok(
      "POST",
      "/api/purchases",
      { bought_on: "2026-11-01", shop: uniq("Shop"), lines: [{ what: "Feed", amount_minor: 900 }] },
      201,
    );
    const pr = await product({ purchase_line_id: p.lines[0].id });
    const rows = (await t.db.select().from(activity)).filter(
      (r) => r.action === "purchase.update" && r.targetId === p.id,
    );
    expect(rows).toHaveLength(1);
    expect((rows[0]!.data as { changes: object }).changes).toEqual({ link: [null, { type: "product", id: pr.id }] });
  });
});

describe("receipts", () => {
  it("uploads to a purchase and goes with it", async () => {
    const p = await ok(
      "POST",
      "/api/purchases",
      { bought_on: "2026-11-01", lines: [{ what: "x", amount_minor: 1 }] },
      201,
    );
    const data = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#aaa" } })
      .jpeg()
      .toBuffer();
    const boundary = "----rc";
    const part = (k: string, v: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;
    const payload = Buffer.concat([
      Buffer.from(part("owner_type", "purchase") + part("owner_id", p.id)),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="r.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await t.app.inject({
      method: "POST",
      url: "/api/photos",
      headers: { cookie: t.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(res.statusCode, res.body).toBe(201);
    const photoId = res.json().id as string;
    expect((await ok("GET", `/api/purchases/${p.id}`)).receipts).toEqual([{ id: photoId }]);
    const files = async () => (await readdir(t.photoDir, { recursive: true })).filter((f) => f.includes(photoId));
    expect(await files()).toHaveLength(2);
    await ok("DELETE", `/api/purchases/${p.id}`);
    expect(await files()).toHaveLength(0);
    expect((await api("GET", `/api/photos/${photoId}/full`)).statusCode).toBe(404);
    const [entry] = await t.db.select().from(activity).where(eq(activity.targetId, p.id));
    expect(entry).toBeDefined();
  });
});

describe("batch done_at", () => {
  it("is set when done and cleared on reopen", async () => {
    const v = await vesselId();
    const b = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v, packet_id: await packet(), sown_at: "2026-03-01", sown_count: 5 },
      201,
    );
    const doneAt = async () => (await t.db.select().from(seedBatch).where(eq(seedBatch.id, b.id)))[0]!.doneAt;
    expect(await doneAt()).toBeNull();
    await ok("PATCH", `/api/seed-batches/${b.id}`, { status: "done" });
    expect(await doneAt()).toBeInstanceOf(Date);
    await ok("PATCH", `/api/seed-batches/${b.id}`, { status: "active" });
    expect(await doneAt()).toBeNull();
    const c = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v, packet_id: await packet(), sown_at: "2026-03-01", sown_count: 5 },
      201,
    );
    await ok("POST", `/api/seed-batches/${c.id}/graduate`, { plants: [], given_away: 5, done: true });
    expect((await t.db.select().from(seedBatch).where(eq(seedBatch.id, c.id)))[0]!.doneAt).toBeInstanceOf(Date);
  });
});

async function vesselId() {
  return (await vessel(roomId)).id;
}
