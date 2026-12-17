import { randomUUID } from "node:crypto";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careRule, equipment, maintenance, task } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

// MCP tools for upkeep on equipment and aliases on every kind of thing (MZ slice 3).
let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const { ok, room, vessel, tote, plant, tool } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true, nodes: true });
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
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
const form = async (action: "accept" | "decline", prompts: string[] = []) => {
  const y = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
  y.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push((req.params as { message: string }).message);
    return action === "accept" ? { action, content: { confirm: true } } : { action };
  });
  return y;
};

describe("MCP upkeep on equipment", () => {
  it("add_care_rule and update_care_rule accept scope_type equipment", async () => {
    const pen = await tool();
    const rule = await okCall("add_care_rule", {
      scope_type: "equipment",
      scope_id: pen.id,
      kind: "calibrate",
      every_days: 30,
    });
    expect(rule).toMatchObject({ scope_type: "equipment", kind: "calibrate", every_days: 30 });
    const changed = await okCall("update_care_rule", { rule_id: rule.id, every_days: 14 });
    expect(changed).toMatchObject({ every_days: 14 });
    const care = await okCall("get_care", { scope_type: "equipment", scope_id: pen.id });
    expect(care[0].kinds[0]).toMatchObject({ kind: "calibrate", every_days: 14 });
  });

  it("add_care_rule on equipment refuses a water kind with a plain message", async () => {
    const pen = await tool();
    const r = await call("add_care_rule", { scope_type: "equipment", scope_id: pen.id, kind: "water", every_days: 3 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/cleaning, checking, calibrating/);
  });

  it("log_care, get_care, history and whats_due accept scope_type equipment", async () => {
    const pen = await tool();
    const logged = await okCall("log_care", {
      scope_type: "equipment",
      scope_id: pen.id,
      kind: "clean",
      note: "Wiped the tip",
    });
    expect(logged).toBeTruthy();
    const care = await okCall("get_care", { scope_type: "equipment", scope_id: pen.id });
    expect(care).toBeTruthy();
    const hist = await okCall("history", { scope_type: "equipment", scope_id: pen.id });
    expect(hist.events.some((e: { id: string }) => e.id.startsWith("maintenance:"))).toBe(true);
    await okCall("add_reminder", {
      scope_type: "equipment",
      scope_id: pen.id,
      due: "2020-01-01",
      text: "Buy buffer solution",
    });
    const due = await okCall("whats_due", { days: 3 });
    const tasks = JSON.stringify(due);
    expect(tasks).toContain("Buy buffer solution");
  });

  it("complete_task, skip_task and snooze_task work on an equipment task", async () => {
    const pen = await tool();
    const make = async (text: string) => {
      await okCall("add_reminder", { scope_type: "equipment", scope_id: pen.id, due: "2020-01-01", text });
      const rows = await t.db.select().from(task).where(eq(task.scopeId, pen.id));
      return rows.find((r) => r.text === text)!.id;
    };
    const a = await make("Done one");
    const b = await make("Skip one");
    const s = await make("Snooze one");
    expect(await okCall("complete_task", { task_id: a })).toBeTruthy();
    expect(await okCall("skip_task", { task_id: b })).toMatchObject({ skipped: b });
    expect(await okCall("snooze_task", { task_id: s, days: 2 })).toMatchObject({ snoozed: s, days: 2 });
  });

  it("log_reading and delete_reading stay on care scopes: no MCP tool takes reading scope equipment", async () => {
    const pen = await tool();
    const r = await call("log_reading", { scope_type: "equipment", scope_id: pen.id, ph: 7 });
    expect(r.isError).toBe(true);
    const tools = (await c.listTools()).tools;
    const readingTool = tools.find((x) => x.name === "log_reading")!;
    const scopeEnum = (readingTool.inputSchema.properties as Record<string, { enum?: string[] }>).scope_type!.enum;
    expect(scopeEnum).not.toContain("equipment");
    const care = tools.find((x) => x.name === "add_care_rule")!;
    expect((care.inputSchema.properties as Record<string, { enum?: string[] }>).scope_type!.enum).toContain(
      "equipment",
    );
  });

  it("delete_care_log on equipment asks the grower first and deletes only on yes", async () => {
    const pen = await tool();
    await okCall("log_care", { scope_type: "equipment", scope_id: pen.id, kind: "clean" });
    const [m] = await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id));
    const prompts: string[] = [];
    const no = await form("decline", prompts);
    expect((await call("delete_care_log", { id: m!.id }, no)).isError).toBe(true);
    await no.close();
    expect(await t.db.select().from(maintenance).where(eq(maintenance.id, m!.id))).toHaveLength(1);
    const yes = await form("accept", prompts);
    await okCall("delete_care_log", { id: m!.id }, yes);
    await yes.close();
    expect(prompts[0]).toMatch(/^Delete the “clean” log on pH pen from /);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.id, m!.id))).toHaveLength(0);
  });

  it("delete_equipment names readings and singular counts", async () => {
    const r = await room();
    const h = await okCall("add_equipment", { location_id: r, kind: "heater", name: "Mat" });
    await okCall("log_env_reading", { target_type: "equipment", target_id: h.id, metric: "probe_c", value: 24 });
    await okCall("add_care_rule", { scope_type: "equipment", scope_id: h.id, kind: "check", every_days: 30 });
    const prompts: string[] = [];
    const yes = await form("accept", prompts);
    await okCall("delete_equipment", { equipment_id: h.id }, yes);
    await yes.close();
    expect(prompts[0]).toMatch(/Its 1 reminder and 1 reading go too\./);
  });

  it("add_equipment and update_equipment accept kind tool and aliases; list_equipment returns upkeep and aliases", async () => {
    const r = await room();
    const pen = await okCall("add_equipment", {
      location_id: r,
      kind: "tool",
      name: "EC meter",
      aliases: ["Conductivity"],
    });
    expect(pen).toMatchObject({ kind: "tool", aliases: ["Conductivity"] });
    const upd = await okCall("update_equipment", { equipment_id: pen.id, aliases: ["Conductivity", "Blue meter"] });
    expect(upd.aliases).toEqual(["Conductivity", "Blue meter"]);
    await okCall("add_care_rule", { scope_type: "equipment", scope_id: pen.id, kind: "clean", every_days: 7 });
    const list = await okCall("list_equipment", { location_id: r });
    const row = list.find((e: { id: string }) => e.id === pen.id);
    expect(row.aliases).toEqual(["Conductivity", "Blue meter"]);
    expect(row.upkeep).toBeTruthy();
  });

  it("delete_equipment's question names rules, open tasks, logs, readings and photos; declined removes nothing", async () => {
    const r = await room();
    const pen = await tool(r);
    await okCall("add_care_rule", { scope_type: "equipment", scope_id: pen.id, kind: "clean", every_days: 7 });
    await okCall("add_reminder", { scope_type: "equipment", scope_id: pen.id, due: "2020-01-01", text: "Buy buffer" });
    await okCall("log_care", { scope_type: "equipment", scope_id: pen.id, kind: "check" });
    const prompts: string[] = [];
    const no = await form("decline", prompts);
    expect((await call("delete_equipment", { equipment_id: pen.id }, no)).isError).toBe(true);
    await no.close();
    expect(await t.db.select().from(equipment).where(eq(equipment.id, pen.id))).toHaveLength(1);
    expect(await t.db.select().from(careRule).where(eq(careRule.scopeId, pen.id))).toHaveLength(1);
    expect(prompts[0]).toMatch(/Its 1 reminder, 1 open task and 1 log entry go too\./);
    const yes = await form("accept", prompts);
    await okCall("delete_equipment", { equipment_id: pen.id }, yes);
    await yes.close();
    expect(await t.db.select().from(equipment).where(eq(equipment.id, pen.id))).toHaveLength(0);
    expect(await t.db.select().from(careRule).where(eq(careRule.scopeId, pen.id))).toHaveLength(0);
  });
});

describe("MCP aliases", () => {
  it("add_plants takes aliases on each plant", async () => {
    const r = await room();
    const out = await okCall("add_plants", {
      plants: [
        {
          name: "Basil",
          species_id: "capsicum-annuum",
          origin: "bought",
          stage: "vegetative",
          acquired_at: "2026-05-01",
          new_home: { kind: "soil_pot", location_id: r },
          aliases: ["Genovese"],
        },
      ],
    });
    const found = await okCall("find", { query: "genovese", kinds: ["plant"] });
    expect(JSON.stringify(found)).toContain(out.plants[0].id);
  });

  it("every create and update tool for the twelve kinds takes aliases", async () => {
    const tools = (await c.listTools()).tools;
    const props = (name: string) => {
      const tl = tools.find((x) => x.name === name);
      expect(tl, name).toBeTruthy();
      return Object.keys(tl!.inputSchema.properties ?? {});
    };
    const missing = [
      "update_plant",
      "sow_batch",
      "update_batch",
      "create_system",
      "update_system",
      "create_vessel",
      "update_vessel",
      "add_equipment",
      "update_equipment",
      "add_product",
      "update_product",
      "add_packet",
      "update_packet",
      "create_area",
      "update_area",
      "create_location",
      "update_location",
      "create_rack",
      "update_rack",
      "create_species",
      "update_species",
      "update_node",
    ].filter((name) => !props(name).includes("aliases"));
    expect(missing).toEqual([]);
  });

  it("aliases round-trip through the create and update tools", async () => {
    const r = await room();
    await okCall("update_location", { location_id: r, aliases: ["Grow room"] });
    const v = await okCall("create_vessel", {
      location_id: r,
      name: "Tray",
      kind: "cube_tray",
      medium: "rockwool",
      aliases: ["Seed tray"],
    });
    expect(v.aliases).toEqual(["Seed tray"]);
    const bad = await call("update_vessel", { vessel_id: v.id, aliases: ["Tray"] });
    expect(bad.isError).toBe(true);
    const s = await tote(r);
    const p = await plant({ type: "site", id: s.sites[0]!.id });
    await okCall("update_plant", { plant_id: p.id, aliases: ["Green one"] });
    const found = await okCall("find", { query: "green one", kinds: ["plant"] });
    expect(JSON.stringify(found)).toContain(p.id);
  });
});

void randomUUID;
void vessel;
void ok;
