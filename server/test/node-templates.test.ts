import type { NodeView, PotType, TemplateView } from "@rhizel/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, node, nodeConfig } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potFloatMeta, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

// MG design, Node templates: a template is a saved setup; a node keeps its own copy, edits change no node.

let t: TestApp;
const h = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
});
afterAll(async () => {
  await t?.close();
});

let seq = 0;
const uniq = (p: string) => `${p} ${++seq}`;

const soilBody = (extra: object = {}) => ({
  name: uniq("Tpl"),
  icon: "🪴",
  pot_type: "soil_pot",
  ports: { a: "moisture", b: "none" },
  trigger: { mode: "now" },
  button: "watered",
  report_s: 10_800,
  light: null,
  ...extra,
});
const makeTemplate = async (extra: object = {}) =>
  (await h.ok("POST", "/api/node-templates", soilBody(extra), 201)) as TemplateView;

/** A battery pot node on a new pot of `potType`, connected once; not adopted yet. */
async function newNode(potType: PotType) {
  const id = nodeId("pot", 0xf50000);
  await seedMeta(t, potType === "soil_pot" ? potMeta(id) : potFloatMeta(id));
  const sys = await h.pot(await h.room(), { type: potType, name: uniq("Pot") });
  const role = potType === "soil_pot" ? "soil_moisture" : "level_pot";
  const bindings = [{ entity_id: role, target_type: "system", target_id: sys.id, role }];
  return { id, systemId: sys.id, bindings };
}
const adopted = async (potType: PotType, body: object = {}) => {
  const n = await newNode(potType);
  await h.ok("POST", `/api/nodes/${n.id}/adopt`, { bindings: n.bindings, ...body });
  return n;
};
const getNode = async (id: string) => (await h.ok("GET", `/api/nodes/${id}`)) as NodeView;
const list = async () => (await h.ok("GET", "/api/node-templates")) as TemplateView[];
const actions = async () => (await t.db.select({ a: activity.action }).from(activity)).map((r) => r.a);

describe("templates", () => {
  it("lists four built-ins then own templates with node counts", async () => {
    const b = await makeTemplate({ name: "Zebra" });
    const a = await makeTemplate({ name: "Aardvark" });
    await adopted("kratky", { template: { builtin: "kratky" } });
    await adopted("soil_pot", { template: { id: a.id } });
    const all = await list();
    expect(all.slice(0, 4).map((x) => x.key)).toEqual(["soil_pot", "hydroculture", "kratky", "water_culture"]);
    expect(all.slice(0, 4).every((x) => x.builtin && x.id === null)).toBe(true);
    expect(all.find((x) => x.key === "kratky")!.node_count).toBeGreaterThanOrEqual(1);
    const own = all.slice(4).filter((x) => x.id === a.id || x.id === b.id);
    expect(own.map((x) => x.name)).toEqual(["Aardvark", "Zebra"]);
    expect(own.every((x) => !x.builtin && x.key === x.id)).toBe(true);
    expect(own[0]!.node_count).toBe(1);
    expect(own[1]!.node_count).toBe(0);
  });

  it("refuses a pot type change while nodes use the template (409); allows it once none do", async () => {
    const tpl = await makeTemplate();
    const n = await adopted("soil_pot", { template: { id: tpl.id } });
    const floats = { pot_type: "kratky", ports: { a: "float", b: "none" } };
    const res = await h.api("PATCH", `/api/node-templates/${tpl.id}`, floats);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Nodes use this template: its pot type can't change");
    expect(await h.api("PATCH", `/api/node-templates/${tpl.id}`, { name: uniq("Renamed") })).toMatchObject({
      statusCode: 200,
    });
    await t.db.update(node).set({ templateId: null }).where(eq(node.id, n.id));
    expect((await h.api("PATCH", `/api/node-templates/${tpl.id}`, floats)).statusCode).toBe(200);
  });

  it("creates, renames and deletes an own template", async () => {
    const tpl = await makeTemplate();
    expect(tpl).toMatchObject({ builtin: false, pot_type: "soil_pot", button: "watered", report_s: 10_800 });
    const res = await h.ok("PATCH", `/api/node-templates/${tpl.id}`, { name: "Renamed", button: "fed" });
    expect(res.template).toMatchObject({ id: tpl.id, name: "Renamed", button: "fed" });
    expect(res.nodes).toEqual([]);
    await h.ok("DELETE", `/api/node-templates/${tpl.id}`, undefined, 204);
    expect((await list()).find((x) => x.id === tpl.id)).toBeUndefined();
    expect(await actions()).toEqual(
      expect.arrayContaining(["node_template.create", "node_template.update", "node_template.delete"]),
    );
  });

  it("refuses a port that doesn't fit the pot type", async () => {
    const res = await h.api("POST", "/api/node-templates", soilBody({ ports: { a: "float", b: "none" } }));
    expect(res.statusCode).toBe(400);
  });

  it("a built-in can't be edited or deleted (409)", async () => {
    expect((await h.api("PATCH", "/api/node-templates/soil_pot", { name: "Mine" })).statusCode).toBe(409);
    expect((await h.api("DELETE", "/api/node-templates/kratky")).statusCode).toBe(409);
  });

  it("a duplicate name (case-insensitive) is refused", async () => {
    const tpl = await makeTemplate({ name: "Windowsill" });
    expect((await h.api("POST", "/api/node-templates", soilBody({ name: "WINDOWSILL" }))).statusCode).toBe(409);
    const other = await makeTemplate();
    const res = await h.api("PATCH", `/api/node-templates/${other.id}`, { name: "windowsill" });
    expect(res.statusCode).toBe(409);
    // Renaming a template to its own name in another case is fine.
    await h.ok("PATCH", `/api/node-templates/${tpl.id}`, { name: "WindowSill" });
  });

  it("sends raw values for ports, trigger and wake interval; the app puts them into words", async () => {
    const tpl = await makeTemplate();
    const n = await adopted("soil_pot", { template: { id: tpl.id } });
    const res = await h.ok("PATCH", `/api/node-templates/${tpl.id}`, {
      ports: { a: "moisture", b: "soil_temp" },
      trigger: { mode: "after_days", days: 2 },
      report_s: 3600,
    });
    const changes = res.nodes.find((x: { node_id: string }) => x.node_id === n.id).changes;
    expect(changes).toEqual([
      { field: "ports", from: "moisture,none", to: "moisture,soil_temp" },
      { field: "trigger", from: "now", to: "after_days:2" },
      { field: "report_s", from: "10800", to: "3600" },
    ]);
  });

  it("editing a template changes no node and returns which nodes use it with their changes and edited flag", async () => {
    const tpl = await makeTemplate();
    const n1 = await adopted("soil_pot", { template: { id: tpl.id } });
    const n2 = await adopted("soil_pot", { template: { id: tpl.id } });
    await h.ok("PATCH", `/api/nodes/${n2.id}/pot`, { button: "checked" });
    const res = await h.ok("PATCH", `/api/node-templates/${tpl.id}`, { button: "misted" });
    const diff = (id: string) => res.nodes.find((x: { node_id: string }) => x.node_id === id);
    expect(res.nodes).toHaveLength(2);
    expect(diff(n1.id)).toMatchObject({
      edited: false,
      changes: [{ field: "button", from: "watered", to: "misted" }],
    });
    expect(diff(n2.id)).toMatchObject({
      edited: true,
      changes: [{ field: "button", from: "checked", to: "misted" }],
    });
    // Neither node moved; both copies now differ from the template until it is applied.
    expect((await getNode(n1.id)).pot).toMatchObject({ button: "watered", template: { edited: true } });
    expect((await getNode(n2.id)).pot).toMatchObject({ button: "checked", template: { edited: true } });
  });

  it("apply copies ports, trigger, button, wake and light, keeps bindings, republishes the wake interval", async () => {
    const tpl = await makeTemplate({
      name: uniq("Fed"),
      ports: { a: "moisture", b: "soil_temp" },
      button: "fed",
      report_s: 3600,
      light: { enabled: false },
    });
    const n = await adopted("soil_pot");
    const before = await getNode(n.id);
    expect(before.pot).toMatchObject({ template: null, trigger: null });
    const [cfgBefore] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, n.id));

    await h.ok("POST", "/api/node-templates/apply", { template: { id: tpl.id }, node_ids: [n.id] });

    const after = await getNode(n.id);
    expect(after.pot).toMatchObject({
      pot_type: "soil_pot",
      template: { key: tpl.id, name: tpl.name, edited: false },
      ports: { a: "moisture", b: "soil_temp" },
      trigger: { mode: "now" },
      button: "fed",
    });
    expect(after.report_s).toBe(3600);
    expect(after.light_config).toEqual({ enabled: false });
    expect(after.entities.map((e) => e.binding)).toEqual(before.entities.map((e) => e.binding));
    const [cfg] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, n.id));
    expect(cfg!.rev).toBeGreaterThan(cfgBefore!.rev);
    expect((cfg!.desired.intervals as { report_s: number }).report_s).toBe(3600);
    expect(await actions()).toContain("node.apply_template");
  });

  it("apply publishes the config only once it is committed, and nothing when it is refused", async () => {
    const tpl = await makeTemplate({ report_s: 7200 });
    const soil = await adopted("soil_pot");
    const kratky = await adopted("kratky");
    const rt = t.app.nodes!;
    const real = rt.publish;
    const seen: { node: string; rev: number; committed: number | undefined }[] = [];
    rt.publish = async (topic, payload, opts) => {
      const m = /^rhizel\/([^/]+)\/config\/desired$/.exec(topic);
      if (m) {
        // Read on another connection: only what is committed shows.
        const [row] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, m[1]!));
        seen.push({ node: m[1]!, rev: JSON.parse(payload).rev, committed: row?.rev });
      }
      return real(topic, payload, opts);
    };
    try {
      await h.ok("POST", "/api/node-templates/apply", { template: { id: tpl.id }, node_ids: [soil.id] });
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ node: soil.id });
      expect(seen[0]!.committed).toBe(seen[0]!.rev);
      seen.length = 0;
      // The soil node sorts first or second: either way the refused request sends nothing.
      const res = await h.api("POST", "/api/node-templates/apply", {
        template: { id: tpl.id },
        node_ids: [soil.id, kratky.id],
      });
      expect(res.statusCode).toBe(409);
      expect(seen).toHaveLength(0);
    } finally {
      rt.publish = real;
    }
  });

  it("adopt publishes nothing when its transaction rolls back after the config was built", async () => {
    const n = await newNode("soil_pot");
    const rt = t.app.nodes!;
    const real = rt.publish;
    const sent: string[] = [];
    rt.publish = async (topic, payload, opts) => {
      if (topic.includes(n.id)) sent.push(topic);
      return real(topic, payload, opts);
    };
    // The activity row is written after the config: failing it rolls back the whole adopt.
    await t.db.execute(
      sql.raw(`
      CREATE FUNCTION test_fail_adopt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'adopt fails'; END $$;
      CREATE TRIGGER test_fail_adopt BEFORE INSERT ON activity FOR EACH ROW
      WHEN (NEW.action = 'node.adopt' AND NEW.target_id = '${n.id}') EXECUTE FUNCTION test_fail_adopt();`),
    );
    try {
      const res = await h.api("POST", `/api/nodes/${n.id}/adopt`, {
        bindings: n.bindings,
        template: { builtin: "soil_pot" },
      });
      expect(res.statusCode).toBe(500);
      expect(sent).toEqual([]);
      const [row] = await t.db.select().from(node).where(eq(node.id, n.id));
      expect(row).toMatchObject({ status: "waiting", templateKey: null });
    } finally {
      rt.publish = real;
      await t.db.execute(sql.raw("DROP TRIGGER test_fail_adopt ON activity; DROP FUNCTION test_fail_adopt();"));
    }
    // Once it can commit, the config goes out.
    await h.ok("POST", `/api/nodes/${n.id}/adopt`, { bindings: n.bindings, template: { builtin: "soil_pot" } });
  });

  it("apply refuses a node on another pot type, and changes none", async () => {
    const tpl = await makeTemplate();
    const soil = await adopted("soil_pot");
    const kratky = await adopted("kratky");
    const res = await h.api("POST", "/api/node-templates/apply", {
      template: { id: tpl.id },
      node_ids: [soil.id, kratky.id],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/This template is for soil pots/);
    expect((await getNode(soil.id)).pot?.template).toBeNull();
  });

  it("adopting with a template refuses sensors on pots of different types, and changes nothing", async () => {
    const n = await newNode("soil_pot");
    const other = await h.pot(await h.room(), { type: "kratky", name: uniq("Pot") });
    const bindings = [
      ...n.bindings,
      { entity_id: "air_temp", target_type: "system", target_id: other.id, role: "air_temp" },
    ];
    const res = await h.api("POST", `/api/nodes/${n.id}/adopt`, { bindings, template: { builtin: "soil_pot" } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("A pot node's sensors go on pots of one type");
    const [row] = await t.db.select().from(node).where(eq(node.id, n.id));
    expect(row).toMatchObject({ templateKey: null, potPorts: null });
  });

  it("adopting with a template takes the pot type from the pot, not from another system it also reads", async () => {
    const n = await newNode("soil_pot");
    const tote = await h.tote(await h.room());
    // The other system listed first: the pot is still the one the template is checked against.
    const bindings = [
      { entity_id: "air_temp", target_type: "system", target_id: tote.id, role: "air_temp" },
      ...n.bindings,
    ];
    await h.ok("POST", `/api/nodes/${n.id}/adopt`, { bindings, template: { builtin: "soil_pot" } });
    const [row] = await t.db.select().from(node).where(eq(node.id, n.id));
    expect(row).toMatchObject({ templateKey: "soil_pot" });
  });

  it("apply and PATCH pot take the pot type from the node's pot, not from another system it also reads", async () => {
    const n = await newNode("soil_pot");
    // A tote whose id sorts after the pot's: the old lookup (one of the node's systems) landed on it.
    let tote = await h.tote(await h.room());
    while (tote.id < n.systemId) tote = await h.tote(await h.room());
    const bindings = [
      ...n.bindings,
      { entity_id: "air_temp", target_type: "system", target_id: tote.id, role: "air_temp" },
    ];
    await h.ok("POST", `/api/nodes/${n.id}/adopt`, { bindings });
    await h.ok("POST", "/api/node-templates/apply", { template: { builtin: "soil_pot" }, node_ids: [n.id] });
    const res = await h.api("POST", "/api/node-templates/apply", { template: { builtin: "kratky" }, node_ids: [n.id] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/This template is for Kratky pots/);
    const bad = await h.api("PATCH", `/api/nodes/${n.id}/pot`, { ports: { a: "float", b: "none" } });
    expect(bad.json().error.message).toBe("This port doesn't fit a soil pot");
    const v = await getNode(n.id);
    expect(v.pot?.pot_type).toBe("soil_pot");
    expect(v.pot?.watch.reason).not.toBe("not_pot");
  });

  it("adopting with a template sets the node's copy and ref", async () => {
    const n = await adopted("kratky", { template: { builtin: "kratky" } });
    const v = await getNode(n.id);
    expect(v.pot).toMatchObject({
      pot_type: "kratky",
      template: { key: "kratky", name: "Kratky", edited: false },
      ports: { a: "float", b: "water_temp" },
      trigger: { mode: "now" },
      button: "watered",
    });
    expect(v.report_s).toBe(10_800);
    const [row] = await t.db.select().from(node).where(eq(node.id, n.id));
    expect(row).toMatchObject({ templateKey: "kratky", templateId: null, potButton: "watered" });
  });

  it("adopting with custom pot settings keeps them on the node with no template", async () => {
    const n = await adopted("hydroculture", {
      pot: {
        ports: { a: "float", b: "none" },
        trigger: { mode: "after_days", days: 3 },
        button: "checked",
        report_s: 7200,
        light: null,
      },
    });
    const v = await getNode(n.id);
    expect(v.pot).toMatchObject({ template: null, trigger: { mode: "after_days", days: 3 }, button: "checked" });
    expect(v.report_s).toBe(7200);
  });

  it("adopting a kratky node with the soil template is refused", async () => {
    const n = await newNode("kratky");
    const res = await h.api("POST", `/api/nodes/${n.id}/adopt`, {
      bindings: n.bindings,
      template: { builtin: "soil_pot" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/This template is for soil pots/);
  });

  it("PATCH pot on a node on no pot refuses ports that fit no pot; adopting re-checks the stored ports", async () => {
    const n = await newNode("soil_pot");
    const none = await h.api("PATCH", `/api/nodes/${n.id}/pot`, { ports: { a: "moisture", b: "float" } });
    expect(none.statusCode).toBe(409);
    expect(none.json().error.message).toBe("These ports don't fit any one pot");
    await h.ok("PATCH", `/api/nodes/${n.id}/pot`, { ports: { a: "float", b: "none" } });
    const res = await h.api("POST", `/api/nodes/${n.id}/adopt`, { bindings: n.bindings });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("This port doesn't fit a soil pot");
    // Its own fitting settings in the same adopt replace the stored ones.
    await h.ok("POST", `/api/nodes/${n.id}/adopt`, { bindings: n.bindings, template: { builtin: "soil_pot" } });
  });

  it("PATCH pot changes the button at once and marks the node edited", async () => {
    const n = await adopted("soil_pot", { template: { builtin: "soil_pot" } });
    const res = (await h.ok("PATCH", `/api/nodes/${n.id}/pot`, { button: "misted" })) as NodeView;
    expect(res.pot).toMatchObject({ button: "misted", template: { key: "soil_pot", edited: true } });
    expect(await actions()).toContain("node.pot");
    // Back to the template's value: no longer edited.
    const back = (await h.ok("PATCH", `/api/nodes/${n.id}/pot`, { button: "watered" })) as NodeView;
    expect(back.pot?.template?.edited).toBe(false);
  });

  it("PATCH pot refuses a port that doesn't fit the pot, and a usb node", async () => {
    const n = await adopted("soil_pot");
    expect((await h.api("PATCH", `/api/nodes/${n.id}/pot`, { ports: { a: "float", b: "none" } })).statusCode).toBe(409);
    const usb = nodeId("unit", 0xf51000);
    await h.ok("POST", "/api/nodes", { id: usb }, 201);
    await seedMeta(t, unitMeta(usb));
    expect((await h.api("PATCH", `/api/nodes/${usb}/pot`, { button: "fed" })).statusCode).toBe(409);
    expect((await getNode(usb)).pot).toBeNull();
  });

  it("a node update can carry the pot settings too", async () => {
    const n = await adopted("hydroculture");
    const res = (await h.ok("PATCH", `/api/nodes/${n.id}`, {
      pot_trigger: { mode: "after_days", days: 2 },
      pot_button: "nothing",
    })) as NodeView;
    expect(res.pot).toMatchObject({ trigger: { mode: "after_days", days: 2 }, button: "nothing" });
  });

  it("deleting a template leaves its nodes with their copy and no ref", async () => {
    const tpl = await makeTemplate({ button: "fed" });
    const n = await adopted("soil_pot", { template: { id: tpl.id } });
    await h.ok("DELETE", `/api/node-templates/${tpl.id}`, undefined, 204);
    const v = await getNode(n.id);
    expect(v.pot).toMatchObject({ template: null, button: "fed", trigger: { mode: "now" } });
  });
});
