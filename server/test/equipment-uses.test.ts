import { randomUUID } from "node:crypto";
import { todayIn } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scopeMoney } from "../src/costs/scope.js";
import { costSummary } from "../src/costs/summary.js";
import { activity, product, productContainer, productUse, purchase, purchaseLine } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tool } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const today = () => todayIn("UTC");
/** A 1 l product bought for 10,00: 100 ml costs 1,00. */
async function priced(name = `Cleaner ${randomUUID().slice(0, 6)}`) {
  const [p] = await t.db.insert(product).values({ name, productRole: "sanitiser", unit: "l" }).returning();
  const [pur] = await t.db.insert(purchase).values({ boughtOn: "2026-01-02" }).returning();
  const [line] = await t.db
    .insert(purchaseLine)
    .values({
      purchaseId: pur!.id,
      position: 0,
      what: name,
      amountMinor: 1000,
      linkType: "product",
      linkId: p!.id,
    })
    .returning();
  await t.db
    .insert(productContainer)
    .values({ productId: p!.id, size: 1, openedOn: "2026-01-02", purchaseLineId: line!.id });
  return { id: p!.id, name };
}
const useOn = (equipmentId: string, productId: string, amount = 100) =>
  ok("POST", "/api/uses", { target_type: "equipment", target_id: equipmentId, product_id: productId, amount }, 201);
const roomMonth = async (roomId: string) =>
  (await scopeMoney(t.db, t.app.config, { type: "room", id: roomId }, today())).lifetime_minor;

describe("product use on equipment", () => {
  it("a product used on equipment is recorded with target_type equipment", async () => {
    const pen = await tool();
    const p = await priced();
    const use = (await useOn(pen.id, p.id)) as { id: string };
    const [row] = await t.db.select().from(productUse).where(eq(productUse.id, use.id));
    expect(row).toMatchObject({ targetType: "equipment", targetId: pen.id, context: "other" });
    const [act] = await t.db.select().from(activity).where(eq(activity.action, "use.log"));
    expect(act).toBeTruthy();
  });

  it("its cost lands on the equipment's room", async () => {
    const r = await room("Bench room");
    const pen = await tool(r);
    const p = await priced();
    await useOn(pen.id, p.id);
    expect(await roomMonth(r)).toBe(100);
    // No other room sees it.
    expect(await roomMonth(await room())).toBe(0);
  });

  it("the use shows the equipment name in the uses list", async () => {
    const pen = await tool(undefined, { name: "Bench meter" });
    const p = await priced();
    await useOn(pen.id, p.id);
    const list = (await ok("GET", `/api/uses?target_type=equipment&target_id=${pen.id}`)) as {
      target: { type: string; id: string; name: string };
    }[];
    expect(list).toHaveLength(1);
    expect(list[0]!.target).toEqual({ type: "equipment", id: pen.id, name: "Bench meter" });
  });

  it("a use on equipment is refused when the equipment does not exist", async () => {
    const p = await priced();
    const res = await api("POST", "/api/uses", {
      target_type: "equipment",
      target_id: randomUUID(),
      product_id: p.id,
      amount: 10,
    });
    expect(res.statusCode).toBe(404);
  });

  it("a use on equipment moves its room when the equipment moves", async () => {
    const a = await room("Room A");
    const b = await room("Room B");
    const pen = await tool(a);
    const p = await priced();
    await useOn(pen.id, p.id);
    expect(await roomMonth(a)).toBe(100);
    await ok("PATCH", `/api/equipment/${pen.id}`, { location_id: b });
    expect(await roomMonth(a)).toBe(0);
    expect(await roomMonth(b)).toBe(100);
  });

  it("the per-room cost report counts a use on equipment once", async () => {
    const r = await room("Once room");
    const pen = await tool(r);
    const p = await priced();
    await useOn(pen.id, p.id, 250);
    const money = await scopeMoney(t.db, t.app.config, { type: "room", id: r }, today());
    expect(money.lifetime_minor).toBe(250);
    expect(money.parts.reduce((a, x) => a + x.minor, 0)).toBe(250);
    // The summary's total does not double it either.
    const s = await costSummary(t.db, t.app.config, { from: "2026-01-01", to: today() });
    expect(s.by_room.reduce((a, x) => a + x.minor, 0)).toBe(s.spent_minor);
  });
});
