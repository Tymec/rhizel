import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, productContainer, purchaseLine } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
let roomId: string;
const { ok, room, tote, plant } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
  roomId = await room();
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown>, client = c) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  if (res.isError) return { isError: true as const, text };
  return { isError: false as const, text, json: JSON.parse(text) };
};
const okCall = async (name: string, args: Record<string, unknown>, client = c) => {
  const r = await call(name, args, client);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json;
};
const yesClient = async (prompts: string[] = []) => {
  const y = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
  y.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push(req.params.message);
    return { action: "accept", content: { confirm: true } };
  });
  return y;
};
const actions = async (prefix: string) =>
  (await t.db.select().from(activity)).filter((r) => r.action.startsWith(prefix));
const get = async (url: string) => {
  const res = await t.app.inject({ method: "GET", url, headers: { cookie: t.cookie } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const strip = ({ formatted: _f, ...rest }: Record<string, unknown>) => rest;

describe("MCP costs", () => {
  it("purchases: add, get, list, update, delete (asks first), each under the assistant's key", async () => {
    const p = await okCall("add_purchase", {
      bought_on: "2026-11-14",
      shop: "Garden centre",
      lines: [{ what: "Perlite", amount_minor: 18640 }],
    });
    expect(p).toMatchObject({ shop: "Garden centre", total_minor: 18640 });
    expect(await okCall("get_purchase", { purchase_id: p.id })).toMatchObject({ id: p.id });
    const list = await okCall("list_purchases", { from: "2026-11-01", to: "2026-11-30" });
    expect(list.find((x: { id: string }) => x.id === p.id)).toMatchObject({ total_minor: 18640 });
    expect(typeof list[0].total).toBe("string");
    const upd = await okCall("update_purchase", {
      purchase_id: p.id,
      lines: [{ id: p.lines[0].id, what: "Perlite", amount_minor: 20000 }],
    });
    expect(upd.total_minor).toBe(20000);

    const prompts: string[] = [];
    const y = await yesClient(prompts);
    try {
      expect(await call("delete_purchase", { purchase_id: p.id })).toMatchObject({
        isError: true,
        text: expect.stringContaining("can only be done in the app"),
      });
      expect(await okCall("delete_purchase", { purchase_id: p.id }, y)).toMatchObject({ deleted: true });
    } finally {
      await y.close();
    }
    expect(prompts[0]).toMatch(/^Delete the purchase “Garden centre, 14 Nov” \(.*\)\? This can't be undone\.$/);
    expect(prompts[0]).toMatch(/200/);
    expect((await call("get_purchase", { purchase_id: p.id })).isError).toBe(true);
    const rows = await actions("purchase.");
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.every((r) => r.actorType === "assistant" && r.actorId === key.id)).toBe(true);
  });

  it("removing lines or a price asks the grower first", async () => {
    const pl = await plant({ type: "site", id: (await tote(roomId)).sites[0]!.id });
    await okCall("set_price", { type: "plant", id: pl.id, amount_minor: 700 });
    const p = await okCall("add_purchase", {
      bought_on: "2026-11-14",
      shop: "Shop",
      lines: [
        { what: "Perlite", amount_minor: 1000 },
        { what: "Pots", amount_minor: 500 },
      ],
    });
    const keepOne = { purchase_id: p.id, lines: [{ id: p.lines[0].id }] };
    expect(await call("update_purchase", keepOne)).toMatchObject({
      isError: true,
      text: expect.stringContaining("can only be done in the app"),
    });
    expect(await call("set_price", { type: "plant", id: pl.id, amount_minor: null })).toMatchObject({
      isError: true,
      text: expect.stringContaining("can only be done in the app"),
    });
    expect((await okCall("get_purchase", { purchase_id: p.id })).lines).toHaveLength(2);
    expect((await get(`/api/prices/plant/${pl.id}`)).price).not.toBeNull();
    // Keeping every line or adding one never asks.
    expect(
      (
        await okCall("update_purchase", {
          purchase_id: p.id,
          lines: [...p.lines.map((l: { id: string }) => ({ id: l.id })), { what: "Tags", amount_minor: 100 }],
        })
      ).lines,
    ).toHaveLength(3);

    const prompts: string[] = [];
    const y = await yesClient(prompts);
    try {
      expect((await okCall("update_purchase", keepOne, y)).lines).toHaveLength(1);
      expect(await okCall("set_price", { type: "plant", id: pl.id, amount_minor: null }, y)).toEqual({ line: null });
    } finally {
      await y.close();
    }
    expect(prompts[0]).toBe("Remove 2 lines “Pots”, “Tags” from the purchase “Shop”? This can't be undone.");
    expect(prompts[1]).toMatch(
      /^Remove the price of this plant \(.*7.*\)\? Its purchase goes too\. This can't be undone\.$/,
    );
  });

  it("a purchase that changes while the grower is asked is left alone", async () => {
    const p = await okCall("add_purchase", {
      bought_on: "2026-11-14",
      lines: [
        { what: "Perlite", amount_minor: 1000 },
        { what: "Pots", amount_minor: 500 },
      ],
    });
    const y = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
    y.setRequestHandler(ElicitRequestSchema, async () => {
      // The app edits the purchase while the form is open.
      await ok("PATCH", `/api/purchases/${p.id}`, {
        lines: [...p.lines.map((l: { id: string }) => ({ id: l.id })), { what: "Tags", amount_minor: 100 }],
      });
      return { action: "accept", content: { confirm: true } };
    });
    try {
      expect(await call("update_purchase", { purchase_id: p.id, lines: [{ id: p.lines[0].id }] }, y)).toMatchObject({
        isError: true,
        text: expect.stringContaining("changed while the grower was asked"),
      });
    } finally {
      await y.close();
    }
    expect((await okCall("get_purchase", { purchase_id: p.id })).lines).toHaveLength(3);
  });

  it("set_price prices a plant and set_harvest_value / log_harvest value_minor", async () => {
    const pl = await plant({ type: "site", id: (await tote(roomId)).sites[0]!.id });
    const priced = await okCall("set_price", { type: "plant", id: pl.id, amount_minor: 1500, bought_on: "2026-11-10" });
    expect(priced.line).toMatchObject({ amount_minor: 1500, link: { type: "plant", id: pl.id } });
    const [line] = await t.db.select().from(purchaseLine).where(eq(purchaseLine.linkId, pl.id));
    expect(line).toMatchObject({ amountMinor: 1500, linkType: "plant" });
    const before = (await actions("harvest.add")).length;
    const h = await okCall("log_harvest", { plant_id: pl.id, count: 3, value_minor: 900 });
    expect(h).toMatchObject({ value_minor: 900, override_minor: 900, value_from: "override" });
    const added = (await actions("harvest.add")).slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]!.data).toMatchObject({ value_minor: 900 });
    expect((await actions("harvest.update")).length).toBe(0);
    const posted = await ok("POST", `/api/plants/${pl.id}/harvests`, { count: 2, value_minor: 500 }, 201);
    expect(posted).toMatchObject({ value_minor: 500, override_minor: 500 });
    expect(await okCall("set_harvest_value", { plant_id: pl.id, harvest_id: h.id, value_minor: 1200 })).toMatchObject({
      value_minor: 1200,
    });
    expect(await okCall("set_harvest_value", { plant_id: pl.id, harvest_id: h.id, value_minor: null })).toMatchObject({
      value_minor: null,
    });
    expect((await actions("harvest.")).filter((r) => r.actorType === "assistant").length).toBe(3);
    const priceRows = (await actions("purchase.")).filter((r) => r.actorType === "assistant");
    expect(priceRows.some((r) => r.action === "purchase.create")).toBe(true);
  });

  it("energy and market prices: set, list, delete (asks first)", async () => {
    const e = await okCall("set_energy_price", { from_on: "2026-01-01", per_kwh: 0.82 });
    expect(e).toMatchObject({ from_on: "2026-01-01", per_kwh: 0.82 });
    expect((await okCall("list_energy_prices", {})).map((x: { id: string }) => x.id)).toContain(e.id);
    const m = await okCall("set_market_price", { species_id: "capsicum-annuum", from_on: "2026-01-01", per_kg: 20 });
    expect((await okCall("list_market_prices", { species_id: "capsicum-annuum" })).length).toBe(1);
    expect(await call("set_market_price", { species_id: "capsicum-annuum", from_on: "2026-02-01" })).toMatchObject({
      isError: true,
    });
    const prompts: string[] = [];
    const y = await yesClient(prompts);
    try {
      expect(await call("delete_energy_price", { price_id: e.id })).toMatchObject({ isError: true });
      expect(await call("delete_market_price", { species_id: "capsicum-annuum", price_id: m.id })).toMatchObject({
        isError: true,
        text: expect.stringContaining("can only be done in the app"),
      });
      expect(await okCall("delete_energy_price", { price_id: e.id }, y)).toMatchObject({ deleted: e.id });
      expect(await okCall("delete_market_price", { species_id: "capsicum-annuum", price_id: m.id }, y)).toMatchObject({
        deleted: m.id,
      });
    } finally {
      await y.close();
    }
    expect(prompts[0]).toBe("Delete the electricity price from 1 Jan? This can't be undone.");
    expect(prompts[1]).toMatch(/^Delete the .+ price from 1 Jan\? This can't be undone\.$/);
    const rows = [...(await actions("energy_price.")), ...(await actions("market_price."))];
    expect(rows.length).toBe(4);
    expect(rows.every((r) => r.actorType === "assistant" && r.actorId === key.id)).toBe(true);
  });

  it("get_costs equals the summary and the scope card, plus formatted text", async () => {
    await okCall("add_purchase", { bought_on: "2026-11-20", lines: [{ what: "Seeds", amount_minor: 1234 }] });
    const viaTool = await okCall("get_costs", { from: "2026-11-01", to: "2026-11-30" });
    expect(strip(viaTool)).toEqual(await get("/api/costs/summary?from=2026-11-01&to=2026-11-30"));
    expect(typeof viaTool.formatted.spent).toBe("string");
    expect((await okCall("get_costs", {})).from).toBe((await get("/api/costs/summary")).from);

    const pl = await plant({ type: "site", id: (await tote(roomId)).sites[1]!.id });
    const card = await okCall("get_costs", { scope_type: "plant", scope_id: pl.id });
    expect(strip(card)).toEqual(await get(`/api/costs/scope?type=plant&id=${pl.id}`));
    expect(card.formatted.lifetime).toEqual(expect.any(String));
    expect(await call("get_costs", { scope_type: "plant" })).toMatchObject({ isError: true });
    expect(await call("get_costs", { preset: "custom" })).toMatchObject({ isError: true });
  });

  it("find returns a purchase by shop name", async () => {
    const p = await okCall("add_purchase", {
      bought_on: "2026-11-21",
      shop: "DIY store",
      lines: [{ what: "Clay pebbles", amount_minor: 5000 }],
    });
    const found = await okCall("find", { query: "diy", kinds: ["purchase"] });
    expect(found.matches).toEqual([expect.objectContaining({ id: p.id, kind: "purchase" })]);
    const byLine = await okCall("find", { query: "pebbles", kinds: ["purchase"] });
    expect(byLine.matches[0].id).toBe(p.id);
    // Not without asking for purchases, and never by a linked line (named after its thing).
    expect((await okCall("find", { query: "diy" })).matches).toEqual([]);
    const pl = await plant({ type: "site", id: (await tote(roomId)).sites[0]!.id }, { name: "Marlowe" });
    await okCall("set_price", { type: "plant", id: pl.id, amount_minor: 900 });
    expect((await okCall("find", { query: "marlowe" })).matches.map((m: { kind: string }) => m.kind)).toEqual([
      "plant",
    ]);
    expect((await okCall("find", { query: "marlowe", kinds: ["purchase"] })).matches).toEqual([]);
  });

  it("delete_equipment and delete_packet say the price goes too", async () => {
    const e = await ok("POST", "/api/equipment", { location_id: roomId, kind: "light", name: "Panel" }, 201);
    await okCall("set_price", { type: "equipment", id: e.id, amount_minor: 8900 });
    const prompts: string[] = [];
    const y = await yesClient(prompts);
    const pk = await ok("POST", "/api/packets", { species_id: "capsicum-annuum", count_kind: "unknown" }, 201);
    await okCall("set_price", { type: "packet", id: pk.id, amount_minor: 1099 });
    try {
      await okCall("delete_equipment", { equipment_id: e.id }, y);
      await okCall("delete_packet", { packet_id: pk.id }, y);
    } finally {
      await y.close();
    }
    expect(prompts[0]).toMatch(
      /^Delete the equipment “Panel” and its price \(.*89[,.]00.*\)\? This can't be undone\.$/,
    );
    expect(prompts[1]).toMatch(/” and its price \(.*10[,.]99.*\)\? This can't be undone\.$/);
  });

  it("set_container_price and list_unopened price the bottle on the shelf", async () => {
    const prod = await okCall("add_product", {
      name: "Grow",
      product_role: "nutrient",
      unit: "l",
      size: 1,
      price_minor: 3000,
    });
    expect(prod.container.price).toMatchObject({ unit_minor: 3000 });
    const p = await okCall("add_purchase", {
      bought_on: "2026-11-01",
      lines: [{ what: "Grow", amount_minor: 5000, quantity: 2, link: { type: "product", id: prod.id } }],
    });
    const open = await okCall("list_unopened", { product_id: prod.id });
    expect(open).toEqual([expect.objectContaining({ line_id: p.lines[0].id, left: 2, unit_minor: 2500 })]);
    const set = await okCall("set_container_price", {
      product_id: prod.id,
      container_id: prod.container.id,
      purchase_line_id: p.lines[0].id,
    });
    expect(set.container.price).toMatchObject({ line_id: p.lines[0].id, unit_minor: 2500 });
    expect(
      (
        await okCall("set_container_price", {
          product_id: prod.id,
          container_id: prod.container.id,
          purchase_line_id: null,
        })
      ).container.price,
    ).toBeNull();
    expect(await call("set_container_price", { product_id: prod.id, container_id: prod.container.id })).toMatchObject({
      isError: true,
    });
  });

  it("open_new_container takes a price", async () => {
    const prod = await okCall("add_product", { name: "Part B", product_role: "nutrient", unit: "l", size: 1 });
    const r = await okCall("open_new_container", { product_id: prod.id, price_minor: 4000 });
    expect(r).toBeTruthy();
    const containers = await t.db.select().from(productContainer).where(eq(productContainer.productId, prod.id));
    const linked = containers.filter((x) => x.purchaseLineId);
    expect(linked).toHaveLength(1);
    const [pl] = await t.db.select().from(purchaseLine).where(eq(purchaseLine.id, linked[0]!.purchaseLineId!));
    expect(pl).toMatchObject({ amountMinor: 4000 });
  });
});

describe("get_costs for one place", () => {
  it("takes a room or a system, one filter at a time", async () => {
    const system = await tote(roomId, { name: "Filter tote" });
    const r = await okCall("get_costs", { room_id: roomId });
    expect(r.place).toMatchObject({ id: roomId });
    const sys = await okCall("get_costs", { system_id: system.id });
    expect(sys.place).toMatchObject({ id: system.id, name: "Filter tote", room_id: roomId });
    expect((await call("get_costs", { room_id: roomId, system_id: system.id })).isError).toBe(true);
    expect((await call("get_costs", { room_id: "00000000-0000-4000-8000-000000000000" })).isError).toBe(true);
  });
});
