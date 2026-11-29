import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { nowIn } from "@rhizel/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
const { ok, room, tote, plant } = careApi(() => t);
let ids: { a: string; b: string; sys: string; p: string };

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  const a = await room("Bedroom");
  const b = await room("Spare");
  await t.db.execute(`update location set name = 'Bedroom' where id = '${b}'`);
  const sys = await tote(a, { name: "Pepper tote" });
  const p = await plant({ type: "site", id: sys.sites[0]!.id }, { name: "Habanero" });
  await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.0 }, 201);
  ids = { a, b, sys: sys.id, p: p.id };
  c = await mcpClient(t, (await makeKey(t, "Claude Code")).token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as { type: string; text: string }[])[0]!.text;
  return { isError: res.isError === true, text, json: () => JSON.parse(text) };
};

describe("MCP read tools", () => {
  it("lists the six read tools, all read-only", async () => {
    const { tools } = await c.listTools();
    const read = ["whats_due", "find", "get_plant", "get_system", "list_places", "recent_activity"];
    for (const n of read) expect(tools.find((x) => x.name === n)?.annotations?.readOnlyHint, n).toBe(true);
  });

  it("whats_due gives the local time and timezone and tasks by room", async () => {
    const r = (await call("whats_due", { days: 30 })).json();
    expect(r.timezone).toBe("Europe/Warsaw");
    expect(r.now.slice(0, 13)).toBe(nowIn("Europe/Warsaw").slice(0, 13));
    const all = [...r.overdue, ...r.today, ...r.upcoming];
    expect(all.some((g: { room: string }) => g.room === "Bedroom")).toBe(true);
  });

  it("find returns both rooms called Bedroom", async () => {
    const r = (await call("find", { query: "bedroom", kinds: ["room"] })).json();
    expect(r.matches.map((m: { id: string }) => m.id).sort()).toEqual([ids.a, ids.b].sort());
  });

  it("get_plant and get_system", async () => {
    const p = (await call("get_plant", { id: ids.p })).json();
    expect(p.plant).toMatchObject({ id: ids.p, name: "Habanero" });
    expect(p).toHaveProperty("care");
    const s = (await call("get_system", { id: ids.sys })).json();
    expect(s.system).toMatchObject({ id: ids.sys, status: "commissioning" });
    expect(s.plants).toEqual([expect.objectContaining({ plant_id: ids.p, plant: "Habanero" })]);
    expect(s.latest_readings.ph.value).toBe(6);
    expect(s.targets.map((x: { metric: string }) => x.metric)).toContain("ph");
  });

  it("list_places nests systems under rooms with plant counts", async () => {
    const r = (await call("list_places")).json();
    const bedroom = r.rooms.find((x: { id: string }) => x.id === ids.a);
    expect(bedroom.systems).toEqual([expect.objectContaining({ id: ids.sys, plants: 1 })]);
  });

  it("recent_activity shows who did what", async () => {
    const r = (await call("recent_activity", { limit: 5 })).json();
    expect(r.entries[0]).toMatchObject({ who: "grower" });
    expect(r.entries.length).toBeGreaterThan(0);
  });

  it("an unknown id is a readable refusal", async () => {
    const r = await call("get_plant", { id: "00000000-0000-4000-8000-000000000000" });
    expect(r.isError).toBe(true);
    expect(r.text).toBe("No such plant");
  });
});
