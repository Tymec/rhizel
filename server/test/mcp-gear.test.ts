import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, productUse } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { packetFor } from "./packetHelpers.js";

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
let roomId: string;
let sysId: string;
const { ok, room, tote, pot, plant, vessel } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
  roomId = await room();
  sysId = (await tote(roomId)).id;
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
const yesClient = async () => {
  const y = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
  y.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { confirm: true } }));
  return y;
};
const uniq = () => Math.random().toString(36).slice(2, 8);
const addProduct = (extra: object = {}) =>
  okCall("add_product", { name: `Part A ${uniq()}`, product_role: "nutrient", unit: "l", size: 1, ...extra });
const actions = async (prefix: string) =>
  (await t.db.select().from(activity)).filter((r) => r.action.startsWith(prefix));

describe("MCP gear", () => {
  it("equipment: add, update, list, retire, restore, delete, each under the assistant's key", async () => {
    const e = await okCall("add_equipment", {
      location_id: roomId,
      kind: "light",
      name: "LED panel",
      watts: 100,
      serves: [{ type: "system", id: sysId }],
    });
    expect(e).toMatchObject({ name: "LED panel", power: "fixed" });
    expect(await okCall("update_equipment", { equipment_id: e.id, hours_per_day: 16 })).toMatchObject({
      power: "fixed",
      hours_per_day: 16,
    });
    const byRoom = await okCall("list_equipment", { location_id: roomId });
    expect(byRoom.map((x: { id: string }) => x.id)).toContain(e.id);
    const byTarget = await okCall("list_equipment", { target_type: "system", target_id: sysId });
    expect(byTarget.map((x: { id: string }) => x.id)).toContain(e.id);
    expect(await call("list_equipment", { target_type: "system" })).toMatchObject({ isError: true });
    const y = await yesClient();
    try {
      // Retiring asks the grower first, like a delete.
      expect(await call("retire_equipment", { equipment_id: e.id })).toMatchObject({ isError: true });
      expect(await okCall("retire_equipment", { equipment_id: e.id }, y)).toMatchObject({ status: "retired" });
      const withRetired = await okCall("list_equipment", { location_id: roomId, include_retired: true });
      expect(withRetired.map((x: { id: string }) => x.id)).toContain(e.id);
      expect(await okCall("restore_equipment", { equipment_id: e.id })).toMatchObject({ status: "active" });
      const elsewhere = await room();
      expect(await okCall("update_equipment", { equipment_id: e.id, location_id: elsewhere })).toMatchObject({
        location_id: elsewhere,
        serves: [],
      });
      expect(await okCall("delete_equipment", { equipment_id: e.id }, y)).toMatchObject({ deleted: true });
    } finally {
      await y.close();
    }
    const rows = await actions("equipment.");
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.every((r) => r.actorType === "assistant" && r.actorId === key.id)).toBe(true);
  });

  it("products: add, update, open a new container, archive, restore, list, get", async () => {
    const p = await addProduct({ dose_per_l: 2 });
    expect(p).toMatchObject({ unit: "l", left_pct: 100 });
    expect(await okCall("update_product", { product_id: p.id, dose_per_l: 3 })).toMatchObject({ dose_per_l: 3 });
    expect(await okCall("open_new_container", { product_id: p.id, size: 2 })).toMatchObject({
      container: { size: 2 },
    });
    expect(await okCall("archive_product", { product_id: p.id })).toMatchObject({ archived_at: expect.any(String) });
    const shelf = await okCall("list_products", {});
    expect(shelf.map((x: { id: string }) => x.id)).not.toContain(p.id);
    const all = await okCall("list_products", { include_archived: true });
    expect(all.map((x: { id: string }) => x.id)).toContain(p.id);
    expect(await okCall("restore_product", { product_id: p.id })).toMatchObject({ archived_at: null });
    expect(await okCall("get_product", { product_id: p.id })).toMatchObject({
      id: p.id,
      containers: expect.any(Array),
    });
    const rows = await actions("product.");
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.every((r) => r.actorType === "assistant" && r.actorId === key.id)).toBe(true);
  });

  it("log_care with uses writes them; % left follows", async () => {
    const p = await addProduct();
    await okCall("log_care", {
      scope_type: "system",
      scope_id: sysId,
      kind: "reservoir_change",
      data: { litres: 10 },
      uses: [{ product_id: p.id, amount: 300 }],
    });
    expect(await t.db.select().from(productUse).where(eq(productUse.productId, p.id))).toHaveLength(1);
    expect(await okCall("get_product", { product_id: p.id })).toMatchObject({ used_small: 300, left_pct: 70 });
  });

  it("create_system, sow_batch, add_treatment and complete_task accept uses", async () => {
    const p = await addProduct({ product_role: "pest" });
    const made = await okCall("create_system", {
      location_id: roomId,
      type: "dwc",
      name: "Tote 2",
      container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 18 },
      layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
      uses: [{ product_id: p.id, amount: 5 }],
    });
    expect(made.id).toBeTruthy();
    expect(await t.db.select().from(productUse).where(eq(productUse.productId, p.id))).toHaveLength(1);
    for (const tool of ["log_care", "create_system", "add_treatment", "sow_batch", "complete_task"]) {
      const listed = (await c.listTools()).tools.find((x) => x.name === tool)!;
      expect(Object.keys((listed.inputSchema as { properties: object }).properties), tool).toContain("uses");
    }

    const used = async (target_type: string, target_id: string) =>
      (await okCall("list_uses", { target_type, target_id })).map((u: { product_id: string }) => u.product_id);
    const line = [{ product_id: p.id, amount: 3 }];

    const tray = (await vessel(roomId)).id;
    const sown = await okCall("sow_batch", {
      vessel_id: tray,
      packet_id: await packetFor(t, "capsicum-annuum"),
      sown_at: "2026-11-20",
      sown_count: 3,
      uses: line,
    });
    expect(await used("batch", sown.id)).toEqual([p.id]);

    const pl = await plant({ type: "vessel", id: tray });
    const issue = await ok(
      "POST",
      `/api/plants/${pl.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low" },
      201,
    );
    await okCall("add_treatment", { plant_id: pl.id, issue_id: issue.id, what: "Neem spray", uses: line });
    expect(await used("plant", pl.id)).toEqual([p.id]);

    const task = await okCall("add_reminder", {
      scope_type: "system",
      scope_id: sysId,
      due: "2026-01-01",
      text: "Dose the tote",
    });
    await okCall("complete_task", { task_id: task.id, uses: line });
    expect(await used("system", sysId)).toContain(p.id);
  });

  it("suggest_dose matches GET /api/dose", async () => {
    const a = await addProduct({ dose_per_l: 2 });
    await okCall("log_care", {
      scope_type: "system",
      scope_id: sysId,
      kind: "reservoir_change",
      data: { litres: 18 },
      uses: [{ product_id: a.id, amount: 36 }],
    });
    const viaMcp = await okCall("suggest_dose", { scope_type: "system", scope_id: sysId, litres: 20 });
    const viaApi = await ok("GET", `/api/dose?scope_type=system&scope_id=${sysId}&litres=20`);
    expect(viaMcp).toEqual(viaApi);
    expect(viaMcp.items.length).toBeGreaterThan(0);
  });

  it("find returns a product and an equipment row; archived and retired ones come with their status, ranked lower", async () => {
    const name = `Zetaflor ${uniq()}`;
    const p = await addProduct({ name });
    const e = await okCall("add_equipment", { location_id: roomId, kind: "fan", name: `Zetafan ${uniq()}` });
    const found = await okCall("find", { query: "Zeta" });
    expect(found.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: p.id, kind: "product", name }),
        expect.objectContaining({ id: e.id, kind: "equipment" }),
      ]),
    );
    await okCall("archive_product", { product_id: p.id });
    const y = await yesClient();
    try {
      await okCall("retire_equipment", { equipment_id: e.id }, y);
    } finally {
      await y.close();
    }
    const live = await addProduct({ name: `${name} 2` });
    const after = await okCall("find", { query: "Zeta", kinds: ["product", "equipment"] });
    expect(after.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: p.id, kind: "product", status: "archived" }),
        expect.objectContaining({ id: e.id, kind: "equipment", status: "retired" }),
      ]),
    );
    const ids = after.matches.map((m: { id: string }) => m.id);
    expect(after.matches.find((m: { id: string }) => m.id === live.id).status).toBeUndefined();
    expect(ids.indexOf(live.id)).toBeLessThan(ids.indexOf(p.id));
  });

  it("log_usage alone, on a log keeping earlier uses, and delete_usage", async () => {
    const a = await addProduct();
    const b = await addProduct({ name: `Cal-Mag ${uniq()}`, product_role: "supplement" });
    const useRows = async (action: string) =>
      (await actions("use.")).filter((r) => r.action === action && r.actorType === "assistant" && r.actorId === key.id);
    const logged = (await useRows("use.log")).length;
    const alone = await okCall("log_usage", {
      product_id: a.id,
      amount: 40,
      target_type: "system",
      target_id: sysId,
    });
    expect(alone).toMatchObject({ amount: 40, unit: "ml" });
    expect(await useRows("use.log")).toHaveLength(logged + 1);
    expect(await call("log_usage", { product_id: a.id, amount: 5 })).toMatchObject({ isError: true });

    const m = await okCall("log_care", {
      scope_type: "system",
      scope_id: sysId,
      kind: "reservoir_change",
      data: { litres: 10 },
      uses: [{ product_id: a.id, amount: 10 }],
    });
    const sets = (await useRows("use.set")).length;
    await okCall("log_usage", { product_id: b.id, amount: 7, maintenance_id: m.id });
    expect(await useRows("use.set")).toHaveLength(sets + 1);
    const rows = await t.db.select().from(productUse).where(eq(productUse.maintenanceId, m.id));
    expect(rows.map((r) => [r.productId, r.amount]).sort()).toEqual(
      [
        [a.id, 10],
        [b.id, 7],
      ].sort(),
    );

    const refused = await call("delete_usage", { use_id: alone.id });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toContain("can't show the grower a confirmation form");
    const y = await yesClient();
    try {
      expect(await okCall("delete_usage", { use_id: alone.id }, y)).toEqual({ deleted: true });
    } finally {
      await y.close();
    }
    expect(await t.db.select().from(productUse).where(eq(productUse.id, alone.id))).toHaveLength(0);
    expect((await useRows("use.delete")).length).toBeGreaterThanOrEqual(1);
  });

  it("set_log_uses replaces a care log's uses with its litres, or a treatment's, as the assistant", async () => {
    const a = await addProduct();
    const b = await addProduct({ name: `Cal-Mag ${uniq()}`, product_role: "supplement" });
    const v = await vessel(roomId);
    const m = await okCall("log_care", {
      scope_type: "vessel",
      scope_id: v.id,
      kind: "fertilize",
      uses: [{ product_id: a.id, amount: 10 }],
    });
    const set = await okCall("set_log_uses", {
      maintenance_id: m.id,
      litres: 2,
      uses: [
        { product_id: a.id, amount: 12 },
        { product_id: b.id, amount: 3 },
      ],
    });
    expect(set.map((u: { product_id: string; amount: number }) => [u.product_id, u.amount])).toEqual([
      [a.id, 12],
      [b.id, 3],
    ]);
    const entry = (await actions("use.set")).find(
      (r) => r.actorType === "assistant" && r.actorId === key.id && (r.data as { log: { id: string } }).log.id === m.id,
    );
    expect(entry?.data).toMatchObject({ litres: 2, uses: [{ amount: 12 }, { amount: 3 }] });
    expect(await okCall("suggest_dose", { scope_type: "vessel", scope_id: v.id, kind: "fertilize" })).toMatchObject({
      litres: 2,
    });
    expect(await okCall("set_log_uses", { maintenance_id: m.id, uses: [] })).toEqual([]);
    expect(await call("set_log_uses", { uses: [] })).toMatchObject({ isError: true });

    const p = await plant(null);
    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Mites", severity: "low" },
      201,
    );
    const tr = await ok("POST", `/api/plants/${p.id}/health-issues/${issue.id}/treatments`, { what: "Spray" }, 201);
    const onTr = await okCall("set_log_uses", { treatment_id: tr.id, uses: [{ product_id: a.id, amount: 2 }] });
    expect(onTr[0]).toMatchObject({ context: "treatment", log: { type: "treatment", id: tr.id } });
  });

  it("suggest_dose with a kind matches GET /api/dose with it", async () => {
    const potted = await pot(roomId);
    const pl = await plant({ type: "site", id: potted.sites[0]!.id });
    const feed = await addProduct();
    await okCall("log_care", {
      scope_type: "plant",
      scope_id: pl.id,
      kind: "fertilize",
      uses: [{ product_id: feed.id, amount: 4 }],
    });
    const viaMcp = await okCall("suggest_dose", { scope_type: "plant", scope_id: pl.id, kind: "fertilize" });
    expect(viaMcp).toEqual(await ok("GET", `/api/dose?scope_type=plant&scope_id=${pl.id}&kind=fertilize`));
    expect(viaMcp.items).toMatchObject([{ product_id: feed.id, amount: 4 }]);
  });

  it("two log_usage appends on one log at once keep both lines", async () => {
    const a = await addProduct();
    const b = await addProduct();
    const m = await okCall("log_care", { scope_type: "system", scope_id: sysId, kind: "clean" });
    await Promise.all([
      okCall("log_usage", { product_id: a.id, amount: 4, maintenance_id: m.id }),
      okCall("log_usage", { product_id: b.id, amount: 6, maintenance_id: m.id }),
    ]);
    const rows = await t.db.select().from(productUse).where(eq(productUse.maintenanceId, m.id));
    expect(rows.map((r) => [r.productId, r.amount]).sort()).toEqual(
      [
        [a.id, 4],
        [b.id, 6],
      ].sort(),
    );
  });

  it("delete_product without forms refuses with NO_FORMS; with a yes-client deletes an unused one", async () => {
    const p = await addProduct();
    const r = await call("delete_product", { product_id: p.id });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toContain("can't show the grower a confirmation form");
    const y = await yesClient();
    try {
      expect(await okCall("delete_product", { product_id: p.id }, y)).toMatchObject({ deleted: true });
    } finally {
      await y.close();
    }
    expect(await call("get_product", { product_id: p.id })).toMatchObject({ isError: true });
  });
});
