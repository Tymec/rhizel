import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
        shop: "Castorama",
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
        { id: l1.id, what: "One", amount_minor: 100 },
        { id: l2.id, what: "Two", amount_minor: 200 },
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
    const msg = "Bottles from this line are already open; remove their price first";
    for (const line of [
      { id, what: "A", amount_minor: 400, quantity: 2, link: { type: "product", id: other.id } },
      { id, what: "A", amount_minor: 400, quantity: 2 },
      { id, what: "A", amount_minor: 400, quantity: 1, link: { type: "product", id: pr.id } },
    ]) {
      const res = await api("PATCH", `/api/purchases/${p.id}`, { lines: [line] });
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().error.message).toBe(msg);
    }
    const okRes = await api("PATCH", `/api/purchases/${p.id}`, {
      lines: [{ id, what: "A", amount_minor: 900, quantity: 3, link: { type: "product", id: pr.id } }],
    });
    expect(okRes.statusCode, okRes.body).toBe(200);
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
