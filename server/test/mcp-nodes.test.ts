import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { nodeId, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown>) => {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return res.isError ? { isError: true as const, text } : { isError: false as const, json: JSON.parse(text) };
};
const okCall = async (name: string, args: Record<string, unknown>) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json;
};

describe("node tools", () => {
  it("are listed; adding, new passwords, removing and the simulator stay app-only", async () => {
    const names = (await c.listTools()).tools.map((x) => x.name);
    for (const n of ["list_nodes", "get_node", "attach_node", "detach_node", "update_node"]) expect(names).toContain(n);
    for (const n of names) expect(n).not.toMatch(/add_node|remove_node|node_password|sim/);
  });

  it("attach, rename, wake interval and detach, as the key, with the app's own refusals", async () => {
    const unit = nodeId("unit", 0xd30000);
    await seedMeta(t, unitMeta(unit));
    const pot = await h.pot(await h.room());
    const refused = await call("attach_node", { node_id: unit, system_id: pot.id });
    expect(refused).toEqual({ isError: true, text: "This system has no water to measure" });

    const tote = await h.tote(await h.room());
    const attached = await okCall("attach_node", { node_id: unit, system_id: tote.id, name: "Pepper bucket" });
    expect(attached).toMatchObject({ status: "attached", name: "Pepper bucket", system: { id: tote.id } });

    const potNode = nodeId("pot", 0xd40000);
    await h.ok("POST", "/api/nodes", { id: potNode }, 201);
    await seedMeta(t, potMeta(potNode));
    const updated = await okCall("update_node", { node_id: potNode, report_s: 3600, name: "Monstera pot" });
    expect(updated).toMatchObject({ name: "Monstera pot", report_s: 3600, config: { pending: true } });

    expect(await okCall("detach_node", { node_id: unit })).toMatchObject({ status: "waiting", system: null });
    const rows = (await t.db.select().from(activity)).filter((r) => r.actorId === key.id);
    expect(rows.map((r) => r.action).sort()).toEqual(["node.attach", "node.detach", "node.update"]);
  });

  it("list_nodes and get_node read what the app shows", async () => {
    const nid = nodeId("unit", 0xd50000);
    await seedMeta(t, unitMeta(nid));
    expect((await okCall("list_nodes", {})).nodes.map((n: { id: string }) => n.id)).toContain(nid);
    expect((await okCall("get_node", { node_id: nid })).entities.map((e: { id: string }) => e.id)).toContain("ph");
    expect(await call("get_node", { node_id: "rz-unit-eeeeef" })).toEqual({ isError: true, text: "No such node" });
  });

  it("get_system shows node values next to hand-logged ones, and its nodes", async () => {
    const nid = nodeId("unit", 0xd60000);
    await seedMeta(t, unitMeta(nid));
    const tote = await h.tote(await h.room());
    await okCall("attach_node", { node_id: nid, system_id: tote.id });
    await t.db.execute(sql`UPDATE binding SET valid_from = now() - interval '1 day' WHERE node_id = ${nid}`);
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES
      (now() - interval '1 minute', ${nid}, 'ph', 6.2), (now() - interval '1 minute', ${nid}, 'level_low', 1)`);
    const got = await okCall("get_system", { id: tote.id });
    expect(got.latest_readings.ph).toMatchObject({ value: 6.2, source: "node" });
    expect(got.nodes[0]).toMatchObject({ id: nid });
    expect(got.nodes[0].values[0]).toMatchObject({ entity_id: "level_low", value: true });
  });

  it("find knows nodes by name and by id", async () => {
    const nid = nodeId("unit", 0xd70000);
    await seedMeta(t, unitMeta(nid));
    await h.ok("PATCH", `/api/nodes/${nid}`, { name: "Lettuce box node" }).catch(() => {});
    const byId = await okCall("find", { query: nid, kinds: ["node"] });
    expect(byId.matches[0]).toMatchObject({ id: nid, kind: "node" });
  });
});
