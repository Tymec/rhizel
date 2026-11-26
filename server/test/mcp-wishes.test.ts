import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, plant, wish } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const opened: Client[] = [];
const asked: string[] = [];

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
  opened.push(c);
});
afterAll(async () => {
  for (const x of opened) await x.close().catch(() => {});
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
const elicit = async (answer?: ElicitResult) => {
  const x = await mcpClient(t, key.token, answer ? { capabilities: { capabilities: { elicitation: {} } } } : {});
  if (answer)
    x.setRequestHandler(ElicitRequestSchema, async (req) => {
      asked.push(req.params.message);
      return answer;
    });
  opened.push(x);
  return x;
};
const addWish = (extra: object = {}) =>
  okCall("add_wish", { species_id: "capsicum-chinense", cultivar: "Habanada", ...extra });
const rows = async () => (await t.db.select().from(activity)).filter((r) => r.action.startsWith("wish."));

describe("MCP wishlist", () => {
  it("adds, lists, updates a wish", async () => {
    const w = await addWish({ source: "Seed swap", from_month: "2099-03" });
    expect(w).toMatchObject({ cultivar: "Habanada", form: "seeds", from_month: "2099-03", ready: false });
    const w2 = await okCall("add_wish", { species_text: "Some rare aroid", form: "cutting" });
    expect(w2).toMatchObject({ species_text: "Some rare aroid", form: "cutting" });
    const list = await okCall("list_wishes", {});
    expect(list.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([w.id, w2.id]));
    const u = await okCall("update_wish", { wish_id: w.id, notes: "Sweet", from_month: null });
    expect(u).toMatchObject({ notes: "Sweet", from_month: null });
    expect((await call("update_wish", { wish_id: w.id, cultivar: null, species_id: null })).isError).toBe(true);
    expect((await call("add_wish", {})).isError).toBe(true);
  });

  it("refuses a bad month with the shared rule's message", async () => {
    const r = await call("add_wish", { species_text: "Fig", from_month: "2027-13" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Use YYYY-MM");
  });

  it("refuses year 0000 readably, not with the database's error", async () => {
    for (const r of [
      await call("add_wish", { species_text: "Fig", from_month: "0000-03" }),
      await call("update_wish", { wish_id: (await addWish()).id, from_month: "0000-03" }),
    ]) {
      expect(r.isError).toBe(true);
      expect(r.text).toContain("Use YYYY-MM");
      expect(r.text).not.toContain("Failed query");
    }
  });

  it("got_wish with neither id says to give exactly one, with no stray colon", async () => {
    const w = await addWish();
    const r = await call("got_wish", { wish_id: w.id });
    expect(r).toMatchObject({ isError: true, text: "Give exactly one of packet_id or plant_id" });
  });

  it("list_wishes gives each wish its name, and include_got lists got ones last", async () => {
    const open = await addWish({ cultivar: "Open one" });
    const written = await okCall("add_wish", { species_text: "Moon flower" });
    const done = await addWish({ cultivar: "Done one" });
    const p = await okCall("add_packet", { species_id: "capsicum-chinense", count_kind: "unknown" });
    await okCall("got_wish", { wish_id: done.id, packet_id: p.id });
    const byId = (l: { id: string }[], id: string) => l.find((x) => x.id === id);

    const plain = await okCall("list_wishes", {});
    expect(byId(plain, open.id)).toMatchObject({ name: "Open one" });
    expect(byId(plain, written.id)).toMatchObject({ name: "Moon flower" });
    expect(byId(plain, done.id)).toBeUndefined();
    const species = await okCall("add_wish", { species_id: "capsicum-chinense" });
    expect(species.name).not.toBe("capsicum-chinense");
    expect(species.name).toBeTruthy();

    const all: { id: string; got_at: string | null }[] = await okCall("list_wishes", { include_got: true });
    expect(byId(all, done.id)).toMatchObject({ name: "Done one", got_packet_id: p.id });
    const firstGot = all.findIndex((x) => x.got_at);
    expect(firstGot).toBe(all.filter((x) => !x.got_at).length);
  });

  it("put_back_wish restores a written species that got linked", async () => {
    const w = await okCall("add_wish", { species_text: "Spider lily" });
    await okCall("add_packet", { species_id: "capsicum-chinense", count_kind: "unknown", wish_id: w.id });
    const got = (await okCall("list_wishes", { include_got: true })).find((x: { id: string }) => x.id === w.id);
    expect(got).toMatchObject({ species_id: "capsicum-chinense", species_text: null });
    const back = await okCall("put_back_wish", { wish_id: w.id });
    expect(back).toMatchObject({ species_id: null, species_text: "Spider lily", name: "Spider lily" });
  });

  it("add_packet with wish_id groups packet.create and wish.got", async () => {
    const w = await addWish({ cultivar: "Grouped" });
    const p = await okCall("add_packet", { species_id: "capsicum-chinense", count_kind: "unknown", wish_id: w.id });
    const all = await t.db.select().from(activity);
    const create = all.find((r) => r.action === "packet.create" && r.targetId === p.id)!;
    const got = all.find((r) => r.action === "wish.got" && r.targetId === w.id)!;
    expect(create.groupId).not.toBeNull();
    expect(got.groupId).toBe(create.groupId);
  });

  it("update_wish with only species_id links a written species", async () => {
    const w = await okCall("add_wish", { species_text: "Dwarf fig", form: "plant" });
    const u = await okCall("update_wish", { wish_id: w.id, species_id: "capsicum-annuum" });
    expect(u).toMatchObject({ species_id: "capsicum-annuum", species_text: null });
  });

  it("got_wish links a packet, hides it from the list, and put_back_wish undoes it", async () => {
    const w = await addWish({ cultivar: "Lemon Drop" });
    const p = await okCall("add_packet", { species_id: "capsicum-chinense", count_kind: "unknown" });
    const got = await okCall("got_wish", { wish_id: w.id, packet_id: p.id });
    expect(got).toMatchObject({ got_packet_id: p.id });
    expect(got.got_at).not.toBeNull();
    expect((await okCall("list_wishes", {})).some((x: { id: string }) => x.id === w.id)).toBe(false);
    expect((await okCall("list_wishes", { include_got: true })).some((x: { id: string }) => x.id === w.id)).toBe(true);
    expect((await call("got_wish", { wish_id: w.id, packet_id: p.id })).isError).toBe(true);
    const back = await okCall("put_back_wish", { wish_id: w.id });
    expect(back).toMatchObject({ got_at: null, got_packet_id: null });
    expect((await call("put_back_wish", { wish_id: w.id })).isError).toBe(true);
    expect((await call("got_wish", { wish_id: w.id })).isError).toBe(true);
  });

  it("add_packet with wish_id marks the wish got", async () => {
    const w = await addWish({ cultivar: "Jalapeno" });
    const p = await okCall("add_packet", { species_id: "capsicum-chinense", count_kind: "unknown", wish_id: w.id });
    const list = await okCall("list_wishes", { include_got: true });
    expect(list.find((x: { id: string }) => x.id === w.id)).toMatchObject({ got_packet_id: p.id });
  });

  it("add_plants with wish_id marks a plant wish got; two plants on one wish roll everything back", async () => {
    const w = await addWish({ form: "plant", cultivar: "Cherry" });
    const made = await okCall("add_plants", {
      plants: [{ name: "Cherry", species_id: "capsicum-annuum", origin: "bought", stage: "fruiting", wish_id: w.id }],
    });
    const list = await okCall("list_wishes", { include_got: true });
    expect(list.find((x: { id: string }) => x.id === w.id)).toMatchObject({ got_plant_id: made.plants[0].id });

    const w2 = await addWish({ form: "plant", cultivar: "Twin" });
    const before = (await t.db.select({ id: plant.id }).from(plant)).length;
    const one = { species_id: "capsicum-annuum", origin: "bought", stage: "fruiting", wish_id: w2.id };
    const r = await call("add_plants", {
      plants: [
        { name: "A", ...one },
        { name: "B", ...one },
      ],
    });
    expect(r.isError).toBe(true);
    expect((await t.db.select({ id: plant.id }).from(plant)).length).toBe(before);
    const after = (await okCall("list_wishes", {})).find((x: { id: string }) => x.id === w2.id);
    expect(after).toMatchObject({ got_at: null });
  });

  it("remove_wish asks first: no leaves the row, yes deletes it", async () => {
    const w = await addWish({ cultivar: "Doomed" });
    for (const x of [
      await elicit({ action: "decline" }),
      await elicit({ action: "accept", content: { confirm: false } }),
      await elicit(),
    ]) {
      expect((await call("remove_wish", { wish_id: w.id }, x)).isError).toBe(true);
    }
    expect(await t.db.select().from(wish)).toEqual(expect.arrayContaining([expect.objectContaining({ id: w.id })]));
    const r = await call(
      "remove_wish",
      { wish_id: w.id },
      await elicit({ action: "accept", content: { confirm: true } }),
    );
    expect(r.isError, r.text).toBe(false);
    expect(asked.at(-1)).toBe("Remove the wish “Doomed”? This can't be undone.");
    expect((await t.db.select().from(wish)).some((x) => x.id === w.id)).toBe(false);
    const sp = await addWish({ cultivar: undefined });
    await call("remove_wish", { wish_id: sp.id }, await elicit({ action: "accept", content: { confirm: true } }));
    expect(asked.at(-1)).toMatch(/^Remove the wish “.+”\? This can't be undone\.$/);
    expect(asked.at(-1)).not.toContain("capsicum-chinense");
  });

  it("logs every change under the assistant's key", async () => {
    const r = await rows();
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => x.actorType === "assistant" && x.actorId === key.id)).toBe(true);
  });
});
