import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { PotType, TemplateView } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { addMaintenance } from "../src/care/logs.js";
import { activity, node, nodeTemplate, sample } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { nodeId, potFloatMeta, potMeta, potNode, seedMeta } from "./nodeHelpers.js";

// MG: assistant tools for node templates, a pot node's settings and dry-level suggestions.

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const h = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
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
  return res.isError ? { isError: true as const, text } : { isError: false as const, text, json: JSON.parse(text) };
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

let seq = 0;
const tplBody = (extra: object = {}) => ({
  name: `Tpl ${++seq}`,
  icon: "🪴",
  pot_type: "soil_pot",
  ports: { a: "moisture", b: "none" },
  trigger: { mode: "now" },
  button: "watered",
  report_s: 10_800,
  light: null,
  ...extra,
});

/** An adopted battery node on a new pot of `potType`, without a plant. */
async function adopted(potType: PotType) {
  const id = nodeId("pot", 0xf90000);
  await seedMeta(t, potType === "soil_pot" ? potMeta(id) : potFloatMeta(id));
  const sys = await h.pot(await h.room(), { type: potType, name: `Pot ${++seq}` });
  const role = potType === "soil_pot" ? "soil_moisture" : "level_pot";
  await h.ok("POST", `/api/nodes/${id}/adopt`, {
    template: { builtin: potType },
    bindings: [{ entity_id: role, target_type: "system", target_id: sys.id, role }],
  });
  return id;
}
const mine = async () => (await t.db.select().from(activity)).filter((r) => r.actorId === key.id).map((r) => r.action);

describe("node templates over MCP", () => {
  it("lists the new tools and no tool for the suggest_dry_levels setting", async () => {
    const names = (await c.listTools()).tools.map((x) => x.name);
    for (const n of [
      "list_node_templates",
      "create_node_template",
      "update_node_template",
      "delete_node_template",
      "answer_dry_level_suggestion",
    ])
      expect(names).toContain(n);
    expect(names.filter((n) => /suggest_dry|dry_levels/.test(n))).toEqual([]);
  });

  it("list_node_templates shows four built-ins then own ones with pot type, ports, trigger, button, wake and count", async () => {
    const own = await okCall("create_node_template", tplBody({ name: "Windowsill" }));
    const list = (await okCall("list_node_templates", {})) as { templates: TemplateView[] };
    expect(list.templates.slice(0, 4).map((x) => x.key)).toEqual([
      "soil_pot",
      "hydroculture",
      "kratky",
      "water_culture",
    ]);
    expect(list.templates.find((x) => x.id === own.id)).toMatchObject({
      name: "Windowsill",
      pot_type: "soil_pot",
      ports: { a: "moisture", b: "none" },
      trigger: { mode: "now" },
      button: "watered",
      report_s: 10_800,
      node_count: 0,
    });
  });

  it("create refuses a port that doesn't fit and a duplicate name; update says what would change on nodes and changes none", async () => {
    const bad = await call("create_node_template", tplBody({ ports: { a: "float", b: "none" } }));
    expect(bad).toMatchObject({ isError: true });
    const tpl = await okCall("create_node_template", tplBody());
    expect(await call("create_node_template", tplBody({ name: tpl.name.toUpperCase() }))).toMatchObject({
      isError: true,
    });

    const nid = await adopted("soil_pot");
    await okCall("update_node", { node_id: nid, apply_template: { id: tpl.id } });
    const res = await okCall("update_node_template", { template_id: tpl.id, button: "misted", name: "Misty" });
    expect(res.template).toMatchObject({ id: tpl.id, name: "Misty", button: "misted" });
    expect(res.nodes).toEqual([
      expect.objectContaining({
        node_id: nid,
        edited: false,
        changes: [{ field: "button", from: "watered", to: "misted" }],
      }),
    ]);
    expect(res.note).toMatch(/no node was changed/i);
    expect((await okCall("get_node", { node_id: nid })).pot).toMatchObject({ button: "watered" });
    expect(await call("update_node_template", { template_id: "soil_pot", name: "Mine" })).toMatchObject({
      isError: true,
    });
  });

  it("delete asks first, refuses without forms, and leaves nodes with their copy", async () => {
    const tpl = await okCall("create_node_template", tplBody());
    const nid = await adopted("soil_pot");
    await okCall("update_node", { node_id: nid, apply_template: { id: tpl.id } });
    expect(await call("delete_node_template", { template_id: tpl.id })).toMatchObject({
      isError: true,
      text: expect.stringMatching(/can only be done in the app/),
    });
    const prompts: string[] = [];
    expect(await call("delete_node_template", { template_id: tpl.id }, await form("decline", prompts))).toMatchObject({
      isError: true,
      text: expect.stringMatching(/didn't confirm/),
    });
    expect(prompts[0]).toBe(`Delete the template ${tpl.name}? 1 node keeps its own settings.`);
    expect(await t.db.select().from(nodeTemplate).where(sql`id = ${tpl.id}`)).toHaveLength(1);

    await okCall("delete_node_template", { template_id: tpl.id }, await form("accept"));
    expect(await t.db.select().from(nodeTemplate).where(sql`id = ${tpl.id}`)).toHaveLength(0);
    expect((await okCall("get_node", { node_id: nid })).pot).toMatchObject({ button: "watered", template: null });
    expect(await mine()).toEqual(expect.arrayContaining(["node_template.create", "node_template.delete"]));
    expect(await call("delete_node_template", { template_id: "kratky" }, await form("accept"))).toMatchObject({
      isError: true,
    });
  });
});

describe("a node's pot settings over MCP", () => {
  it("update_node sets trigger, button and ports, and applies a template", async () => {
    const nid = await adopted("soil_pot");
    const set = await okCall("update_node", {
      node_id: nid,
      pot_button: "checked",
      pot_trigger: { mode: "after_days", days: 3 },
    });
    expect(set.pot).toMatchObject({ button: "checked", trigger: { mode: "after_days", days: 3 } });
    const tpl = await okCall("create_node_template", tplBody({ button: "misted", trigger: { mode: "now" } }));
    const applied = await okCall("update_node", { node_id: nid, apply_template: { id: tpl.id } });
    expect(applied.pot).toMatchObject({ button: "misted", trigger: { mode: "now" }, template: { edited: false } });
  });

  it("apply to a node on another pot type is refused", async () => {
    const nid = await adopted("soil_pot");
    expect(await call("update_node", { node_id: nid, apply_template: { builtin: "kratky" } })).toMatchObject({
      isError: true,
      text: "This template is for Kratky pots",
    });
  });

  it("applying to several nodes asks first; one node doesn't", async () => {
    const a = await adopted("soil_pot");
    const b = await adopted("soil_pot");
    const tpl = await okCall("create_node_template", tplBody({ button: "fed" }));
    const args = { node_id: a, apply_template_to: [a, b], template: { id: tpl.id } };
    expect(await call("update_node_config", args)).toMatchObject({
      isError: true,
      text: expect.stringMatching(/can only be done in the app/),
    });
    const prompts: string[] = [];
    expect(await call("update_node_config", args, await form("decline", prompts))).toMatchObject({ isError: true });
    expect(prompts).toHaveLength(1);
    expect((await okCall("get_node", { node_id: b })).pot).toMatchObject({ button: "watered" });

    await okCall("update_node_config", args, await form("accept"));
    expect((await okCall("get_node", { node_id: a })).pot).toMatchObject({ button: "fed" });
    expect((await okCall("get_node", { node_id: b })).pot).toMatchObject({ button: "fed" });

    await okCall("update_node_config", { node_id: a, apply_template_to: [a], template: { builtin: "soil_pot" } });
    expect((await okCall("get_node", { node_id: a })).pot).toMatchObject({ button: "watered" });
    expect(await call("update_node_config", { node_id: a, apply_template_to: [a] })).toMatchObject({ isError: true });
  });

  it("get_node and list_nodes show the pot settings", async () => {
    const nid = await adopted("hydroculture");
    const n = await okCall("get_node", { node_id: nid });
    expect(n.pot).toMatchObject({ trigger: expect.any(Object), button: expect.any(String), ports: expect.any(Object) });
    expect(n.pot).toHaveProperty("watch");
    expect((await okCall("list_nodes", {})).nodes.find((x: { id: string }) => x.id === nid)).toBeDefined();
  });
});

describe("pots nobody is watching over MCP", () => {
  it("list_not_watched names the pot and why, and leaves out the watched and the empty ones", async () => {
    const lost = await potNode(t, { potType: "hydroculture", trigger: { mode: "after_days", days: 2 } });
    const ago = new Date(Date.now() - 24 * 3600_000);
    await t.db
      .update(node)
      .set({ name: "Window pot", conn: "asleep", connAt: ago, lastSeenAt: ago, reportS: 10_800 })
      .where(eq(node.id, lost.nodeId));
    const empty = await potNode(t, { potType: "water_culture", plant: false });
    await t.db
      .update(node)
      .set({ conn: "asleep", connAt: ago, lastSeenAt: ago, reportS: 10_800 })
      .where(eq(node.id, empty.nodeId));
    const watched = await potNode(t, { potType: "water_culture" });
    const { pots } = (await okCall("list_not_watched", {})) as {
      pots: { system_id: string; node_name: string | null; reason: string; since: string | null }[];
    };
    const row = pots.find((x) => x.system_id === lost.systemId);
    expect(row).toMatchObject({ node_name: "Window pot", reason: "offline" });
    expect(row?.since).not.toBeNull();
    expect(pots.some((x) => x.system_id === empty.systemId)).toBe(false);
    expect(pots.some((x) => x.system_id === watched.systemId)).toBe(false);
  });
});

describe("dry level over MCP", () => {
  /** From one moment per file, so a time written and the same time expected never fall either side of a second. */
  const BASE = Math.floor(Date.now() / 1000) * 1000;
  const ago = (min: number) => new Date(BASE - min * 60_000);
  async function five(p: Awaited<ReturnType<typeof potNode>>, values: number[]) {
    // The probe has been on this pot for a month (only its readings since then count).
    await t.db.execute(sql`UPDATE binding SET valid_from = now() - interval '30 days' WHERE node_id = ${p.nodeId}`);
    for (const [i, v] of values.entries()) {
      const waterMin = 60 + (values.length - i) * 1440;
      await t.db
        .insert(sample)
        .values({ time: ago(waterMin + 30), nodeId: p.nodeId, entityId: "soil_moisture", value: v, quality: "ok" });
      await withActor(USER, () =>
        t.db.transaction((tx) =>
          addMaintenance(tx, {
            scope_type: "system",
            scope_id: p.systemId,
            kind: "water",
            at: ago(waterMin).toISOString(),
          }),
        ),
      );
    }
  }

  it("get_plant shows dry_level with its suggestion and the newest soil moisture; accept sets the stage override", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    expect((await okCall("get_plant", { id: p.plantId! })).plant.dry_level).toMatchObject({
      pct: 30,
      source: "default",
      suggestion: null,
    });
    expect((await okCall("get_plant", { id: p.plantId! })).plant.soil_moisture).toMatchObject({
      value: null,
      at: null,
    });
    await five(p, [37, 38, 38, 39, 40]);
    const got = (await okCall("get_plant", { id: p.plantId! })).plant;
    expect(got.dry_level).toMatchObject({ suggestion: { pct: 38 } });
    expect(got.soil_moisture).toEqual({
      value: 40,
      unit: "%",
      at: ago(60 + 1440 + 30).toISOString(),
      calibrated: true,
      node_id: p.nodeId,
      entity_id: "soil_moisture",
      source: "node",
      device_id: null,
      device_name: null,
      stale: false,
    });
    const done = await okCall("answer_dry_level_suggestion", { plant_id: p.plantId, answer: "accept" });
    expect(done.dry_level).toMatchObject({ pct: 38, suggestion: null });
    const logged = await mine();
    expect(logged).toContain("plant.dry_level");
    expect(logged).not.toContain("plant.update");
    expect(await call("answer_dry_level_suggestion", { plant_id: p.plantId, answer: "accept" })).toMatchObject({
      isError: true,
    });
  });

  it("update_plant sets the dry level through care_overrides", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const stage = (await okCall("get_plant", { id: p.plantId! })).plant.stage.stage;
    await okCall("update_plant", { plant_id: p.plantId, care_overrides: { [stage]: { dry_pct: 42 } } });
    expect((await okCall("get_plant", { id: p.plantId! })).plant.dry_level).toMatchObject({
      pct: 42,
      source: "plant",
    });
  });

  it("update_plant care_overrides merges per stage and clears a stage with null", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const stage = (await okCall("get_plant", { id: p.plantId! })).plant.stage.stage;
    const other = stage === "flowering" ? "fruiting" : "flowering";
    await okCall("update_plant", { plant_id: p.plantId, care_overrides: { [other]: { dry_pct: 25 } } });
    await okCall("update_plant", { plant_id: p.plantId, care_overrides: { [stage]: { dry_pct: 42 } } });
    const kept = (await okCall("get_plant", { id: p.plantId! })).plant.care_overrides;
    expect(kept).toMatchObject({ [other]: { dry_pct: 25 }, [stage]: { dry_pct: 42 } });
    await okCall("update_plant", { plant_id: p.plantId, care_overrides: { [other]: null } });
    const after = (await okCall("get_plant", { id: p.plantId! })).plant.care_overrides;
    expect(after[other]).toBeUndefined();
    expect(after[stage]).toMatchObject({ dry_pct: 42 });
  });

  it("dismiss hides the suggestion", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await five(p, [37, 38, 38, 39, 40]);
    const done = await okCall("answer_dry_level_suggestion", { plant_id: p.plantId, answer: "dismiss" });
    expect(done.dry_level).toMatchObject({ pct: 30, suggestion: null });
  });
});
