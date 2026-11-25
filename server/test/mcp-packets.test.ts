import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
let tray: string;
const { ok, room, vessel } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
  tray = (await vessel(await room())).id;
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
const addHabanada = (extra: object = {}) =>
  okCall("add_packet", {
    species_id: "capsicum-chinense",
    cultivar: "Habanada",
    source: "Seed swap",
    count_kind: "exact",
    count: 8,
    ...extra,
  });

describe("MCP seed packets", () => {
  it("adds a packet that find can see", async () => {
    const p = await addHabanada();
    expect(p).toMatchObject({ cultivar: "Habanada", count: 8 });
    const found = await okCall("find", { query: "Habanada", kinds: ["packet"] });
    expect(found.matches ?? found).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: p.id, kind: "packet", name: "Habanada" })]),
    );
  });

  it("sows from a packet and refuses more than is left", async () => {
    const p = await addHabanada();
    const b = await okCall("sow_batch", { vessel_id: tray, packet_id: p.id, sown_count: 6 });
    expect(b).toMatchObject({ packet_id: p.id, species_id: "capsicum-chinense", cultivar: "Habanada" });
    const over = await call("sow_batch", { vessel_id: tray, packet_id: p.id, sown_count: 3 });
    expect(over.isError).toBe(true);
    expect(over.text).toContain("Only 2 left in this packet");
    expect((await okCall("get_packet", { packet_id: p.id })).batch_list).toHaveLength(1);
  });

  it("lists packets in use, and used up ones when asked", async () => {
    const p = await addHabanada({ cultivar: "Lemon Drop" });
    await okCall("use_up_packet", { packet_id: p.id });
    expect((await okCall("list_packets", {})).some((x: { id: string }) => x.id === p.id)).toBe(false);
    expect((await okCall("list_packets", { include_used_up: true })).some((x: { id: string }) => x.id === p.id)).toBe(
      true,
    );
    expect(await okCall("restore_packet", { packet_id: p.id })).toMatchObject({ used_up: false });
  });

  it("recounts a packet", async () => {
    const p = await addHabanada();
    expect(await okCall("update_packet", { packet_id: p.id, count: 5 })).toMatchObject({ count: 5 });
  });

  it("links a batch sown before packets", async () => {
    const p = await addHabanada();
    const old = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: tray, species_id: "capsicum-chinense", sown_count: 4 },
      201,
    );
    expect(await okCall("update_batch", { batch_id: old.id, packet_id: p.id })).toMatchObject({
      packet_id: p.id,
      packet_taken: 0,
    });
  });

  it("deletes only with the grower's yes", async () => {
    const p = await addHabanada();
    const refused = await call("delete_packet", { packet_id: p.id });
    expect(refused.isError).toBe(true);
    expect(await okCall("delete_packet", { packet_id: p.id }, await yesClient())).toMatchObject({ deleted: true });
  });

  it("keeps a species' seed life when update_species leaves it out", async () => {
    const sp = await okCall("get_species", { id: "solanum-lycopersicum" });
    const { source: _s, edited: _e, seed_life_years: _l, ...doc } = sp;
    expect(await okCall("update_species", { ...doc, names: { common: "Tomato" } })).toMatchObject({
      seed_life_years: 5,
    });
    expect(
      await okCall("create_species", {
        id: "alcea-rosea",
        names: { common: "Hollyhock" },
        kind: "soil",
        stages: ["seedling"],
        seed_life_years: 4,
      }),
    ).toMatchObject({ seed_life_years: 4 });
  });

  it("logs every change under the assistant's key", async () => {
    const rows = (await t.db.select().from(activity)).filter((r) => r.action.startsWith("packet."));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.actorType === "assistant" && r.actorId === key.id)).toBe(true);
  });
});
