import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { UNDO_MESSAGES as M } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { packetFor } from "./packetHelpers.js";

// The assistant's undo: ids from the reading tools, one question to the grower, the same rules as the app.
let t: TestApp;
let token: string;
let c: Client;
const { ok, room, tote, vessel } = careApi(() => t);
const asked: string[] = [];
const opened: Client[] = [];
/** Runs while the grower looks at the form. */
let meanwhile: () => Promise<unknown> = async () => {};

const client = async (answer?: ElicitResult) => {
  const x = await mcpClient(t, token, answer ? { capabilities: { capabilities: { elicitation: {} } } } : {});
  if (answer)
    x.setRequestHandler(ElicitRequestSchema, async (req) => {
      asked.push(req.params.message);
      await meanwhile();
      return answer;
    });
  opened.push(x);
  return x;
};
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  token = (await makeKey(t, "Claude Code")).token;
  c = await client({ action: "accept", content: { confirm: true } });
});
afterAll(async () => {
  for (const x of opened) await x.close().catch(() => {});
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown>, on = c) => {
  const res = await on.callTool({ name, arguments: args });
  return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
};
const okCall = async (name: string, args: Record<string, unknown>) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return JSON.parse(r.text);
};
const newPlant = async (name: string) =>
  (await ok("POST", "/api/plants", { name, species_id: "capsicum-annuum", origin: "bought" }, 201)).id as string;
const stageOf = async (id: string) => (await ok("GET", `/api/plants/${id}`)).stage.stage;
const rows = () => t.db.select().from(activity);
/** The newest entry, as the assistant reads it. */
const newest = async () => (await okCall("recent_activity", { limit: 1 })).entries[0];

describe("undo (MCP)", () => {
  it("reads the id, asks the grower with what changes, and undoes with the reason", async () => {
    const id = await newPlant("Basil 1");
    const before = await stageOf(id);
    await okCall("set_stage", { plant_id: id, stage: "flowering", reason: "It has buds" });
    const entry = await newest();
    expect(entry).toMatchObject({ action: "plant.stage", undo: { can: true, together: 1 } });
    expect((await okCall("history", { scope_type: "plant", scope_id: id })).undoable[0]).toMatchObject({
      entry_id: entry.id,
      action: "plant.stage",
    });

    const done = await okCall("undo", { entry_id: entry.id, reason: "Wrong plant" });
    expect(asked.at(-1)).toMatch(/^Undo this change\?\nWhat will change:\n- .*Basil 1/);
    expect(done).toMatchObject({ can: 1, entries: [{ undoes: entry.id }] });
    expect(await stageOf(id)).toBe(before);
    const row = (await rows()).find((r) => r.id === done.entries[0].id)!;
    expect(row).toMatchObject({ action: "change.undo", actorType: "assistant", reason: { text: "Wrong plant" } });

    // The reading tools say so afterwards.
    const { entries } = await okCall("recent_activity", { limit: 2 });
    expect(entries[0]).toMatchObject({ undoes: { id: entry.id, action: "plant.stage" } });
    expect(entries[1]).toMatchObject({ id: entry.id, undone: { entry_id: done.entries[0].id } });
    const { undoable } = await okCall("history", { scope_type: "plant", scope_id: id });
    expect(undoable.map((u: { entry_id: string }) => u.entry_id)).not.toContain(entry.id);
  });

  it("the grower's own change can be undone too", async () => {
    const id = await newPlant("Basil 2");
    await ok("POST", `/api/plants/${id}/stage`, { stage: "flowering" });
    await okCall("undo", { entry_id: (await newest()).id });
    expect(await stageOf(id)).not.toBe("flowering");
  });

  it("one call is one group: all undoes what can go back and names what can't", async () => {
    const plants = ["Mint 1", "Mint 2"].map((name) => ({ name, species_id: "capsicum-annuum", origin: "bought" }));
    await okCall("add_plants", { plants });
    const made = (await rows()).filter((r) => r.action === "plant.create" && /^Mint/.test(String(r.targetLabel)));
    expect(made).toHaveLength(2);
    expect(made[0]!.groupId).toEqual(expect.any(String));
    expect(made[1]!.groupId).toBe(made[0]!.groupId);
    const kept = made.find((r) => r.targetLabel === "Mint 2")!;
    await ok("POST", `/api/plants/${kept.targetId}/journal`, { text: "Smells good" }, 201);

    const done = await okCall("undo", { entry_id: made[0]!.id, all: true });
    expect(asked.at(-1)).toMatch(/Can't be undone:\n- Mint 2 has 1 note since it was added\./);
    expect(done.can).toBe(1);
    const blocked = done.parts.find((p: { can: boolean }) => !p.can);
    expect(blocked).toMatchObject({ target: { label: "Mint 2" }, blocked: { why: expect.stringContaining("Mint 2") } });
    const names = (await ok("GET", "/api/plants")).map((p: { name: string }) => p.name);
    expect(names).toContain("Mint 2");
    expect(names).not.toContain("Mint 1");
  });

  it("two calls are two groups", async () => {
    const before = new Set((await rows()).map((r) => r.id));
    await okCall("create_location", { name: "Attic" });
    await okCall("create_location", { name: "Cellar" });
    const groups = (await rows()).filter((r) => !before.has(r.id)).map((r) => r.groupId);
    expect(groups).toEqual([expect.any(String), expect.any(String)]);
    expect(new Set(groups).size).toBe(2);
  });

  it("refuses without asking when nothing can be undone", async () => {
    const id = await newPlant("Basil 3");
    await okCall("set_stage", { plant_id: id, stage: "flowering" });
    const stage = (await newest()).id;
    const undone = await okCall("undo", { entry_id: stage });
    await okCall("create_location", { name: "Shed" });
    const other = (await newest()).id;
    const n = asked.length;
    expect(await call("undo", { entry_id: stage })).toEqual({
      isError: true,
      text: expect.stringContaining(M.already),
    });
    expect((await call("undo", { entry_id: undone.entries[0].id })).text).toContain(M.isUndo);
    expect((await call("undo", { entry_id: other })).text).toContain("can't be undone");
    expect((await call("undo", { entry_id: crypto.randomUUID() })).isError).toBe(true);
    expect(asked).toHaveLength(n);
  });

  it("decline, a no, or a client without forms changes nothing", async () => {
    const id = await newPlant("Basil 4");
    await okCall("set_stage", { plant_id: id, stage: "flowering" });
    const { id: entry_id } = await newest();
    for (const answer of [
      { action: "decline" } as const,
      { action: "accept", content: { confirm: false } } as const,
      undefined,
    ])
      expect((await call("undo", { entry_id }, await client(answer))).isError).toBe(true);
    expect(await stageOf(id)).toBe("flowering");
    const [row] = await t.db.select().from(activity).where(eq(activity.id, entry_id));
    expect(row!.undoneBy).toBeNull();
  });

  it("undoes nothing when things changed while the grower looked at the form", async () => {
    const plants = ["Sage 1", "Sage 2"].map((name) => ({ name, species_id: "capsicum-annuum", origin: "bought" }));
    await okCall("add_plants", { plants });
    const made = (await rows()).filter((r) => r.action === "plant.create" && /^Sage/.test(String(r.targetLabel)));
    meanwhile = () => ok("POST", `/api/plants/${made[0]!.targetId}/journal`, { text: "New leaf" }, 201);
    const r = await call("undo", { entry_id: made[0]!.id, all: true });
    meanwhile = async () => {};
    expect(r).toEqual({ isError: true, text: expect.stringContaining(M.moved) });
    expect((await ok("GET", "/api/plants")).filter((p: { name: string }) => /^Sage/.test(p.name))).toHaveLength(2);
  });

  it("get_batch gives the entry of a count", async () => {
    const loc = await room();
    await tote(loc);
    const v = await vessel(loc);
    const packet = await packetFor(t, "capsicum-annuum");
    const batch = await ok("POST", "/api/seed-batches", { vessel_id: v.id, packet_id: packet, sown_count: 6 }, 201);
    await okCall("record_batch_counts", { batch_id: batch.id, sprouted: 4, alive: 4 });
    const { undoable } = await okCall("get_batch", { batch_id: batch.id });
    expect(undoable).toEqual([expect.objectContaining({ action: "batch.count" })]);
    await okCall("undo", { entry_id: undoable[0].entry_id });
    expect((await okCall("get_batch", { batch_id: batch.id })).undoable).toEqual([]);
  });
});
