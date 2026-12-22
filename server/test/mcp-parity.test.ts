import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

// MCP tools that match what the app can already do: vessels, seed batches, species, plant edits,
// ending plants and health issues (request R5).
let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const { ok, room, pot } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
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
  if (res.isError) return { isError: true as const, text };
  return { isError: false as const, text, json: JSON.parse(text) };
};
const okCall = async (name: string, args: Record<string, unknown>) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json;
};
const ids = async () => new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
async function added(fn: () => Promise<unknown>) {
  const before = await ids();
  await fn();
  return (await t.db.select().from(activity)).filter((r) => !before.has(r.id));
}
/** A client that says yes to Rhizel's confirmation forms. */
const yesClient = async () => {
  const y = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
  y.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { confirm: true } }));
  return y;
};
const endWithYes = async (args: Record<string, unknown>) => {
  const res = await (await yesClient()).callTool({ name: "end_plant", arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  if (res.isError) throw new Error(text);
  return JSON.parse(text);
};
const actions = (rows: (typeof activity.$inferSelect)[]) => rows.map((r) => r.action);
const byAssistant = (rows: (typeof activity.$inferSelect)[]) =>
  rows.length > 0 && rows.every((r) => r.actorType === "assistant" && r.actorId === key.id);

describe("MCP parity tools", () => {
  it("lists the new tools", async () => {
    const tools = (await c.listTools()).tools;
    const names = tools.map((x) => x.name);
    for (const n of [
      "create_vessel",
      "update_vessel",
      "sow_batch",
      "record_batch_counts",
      "graduate_seedlings",
      "close_batch",
      "create_species",
      "update_plant",
      "end_plant",
      "bring_back_plant",
      "open_health_issue",
      "resolve_health_issue",
    ])
      expect(names).toContain(n);
  });

  it("vessels: create, rename, move room and archive", async () => {
    const a = await room();
    const b = await room();
    let v!: { id: string };
    const rows = await added(async () => {
      v = await okCall("create_vessel", { location_id: a, name: "Jar 1", kind: "jar", medium: "water" });
    });
    expect(actions(rows)).toEqual(["vessel.create"]);
    expect(byAssistant(rows)).toBe(true);
    const moved = await okCall("update_vessel", { vessel_id: v.id, name: "Kitchen jar", location_id: b });
    expect(moved).toMatchObject({ name: "Kitchen jar", location_id: b, kind: "jar", medium: "water" });
    expect(await okCall("update_vessel", { vessel_id: v.id, status: "archived" })).toMatchObject({
      status: "archived",
    });
  });

  it("seed batches: sow in the past, count, graduate, close", async () => {
    const v = await okCall("create_vessel", { location_id: await room(), name: "Tray", kind: "pot", medium: "soil" });
    const pk = await okCall("add_packet", {
      species_id: "selenicereus-undatus",
      source: "Fruit",
      count_kind: "unknown",
    });
    const batch = await okCall("sow_batch", {
      vessel_id: v.id,
      packet_id: pk.id,
      sown_at: "2026-09-01",
      sown_count: 5,
    });
    expect(batch).toMatchObject({ sown_at: "2026-09-01", sown_count: 5, status: "active" });

    const counted = await okCall("record_batch_counts", {
      batch_id: batch.id,
      sprouted: 3,
      alive: 3,
      at: "2026-09-20T09:00",
    });
    expect(counted.counts).toEqual([{ time: "2026-09-20T07:00:00.000Z", sprouted: 3, alive: 3 }]);
    expect(counted.remaining).toBe(3);

    const rows = await added(async () => {
      const g = await okCall("graduate_seedlings", {
        batch_id: batch.id,
        plants: [
          { name: "Dragon fruit 1", target: null },
          { name: "Dragon fruit 2", target: null },
        ],
      });
      expect(g.plants.map((p: { name: string }) => p.name)).toEqual(["Dragon fruit 1", "Dragon fruit 2"]);
      expect(g.batch.remaining).toBe(1);
    });
    expect(actions(rows).sort()).toEqual(["batch.graduate", "plant.create", "plant.create"]);
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);

    const tooMany = await call("graduate_seedlings", { batch_id: batch.id, plants: [{ name: "a" }, { name: "b" }] });
    expect(tooMany).toMatchObject({ isError: true, text: "Only 1 seedling is left in this batch" });

    expect(await okCall("close_batch", { batch_id: batch.id })).toMatchObject({ status: "done" });
  });

  it("create_species makes a user species the other tools can use", async () => {
    const rows = await added(() =>
      okCall("create_species", {
        id: "ocimum-basilicum",
        names: { common: "Basil", latin: "Ocimum basilicum" },
        kind: "both",
        stages: ["germinating", "seedling", "vegetative"],
        profiles: { default: { ph: [5.5, 6.5] } },
        icon: "herb",
      }),
    );
    expect(actions(rows)).toEqual(["species.create"]);
    expect((await ok("GET", "/api/species/ocimum-basilicum")).source).toBe("user");
    const dup = await call("create_species", {
      id: "ocimum-basilicum",
      names: { common: "Basil" },
      kind: "both",
      stages: ["vegetative"],
      profiles: {},
    });
    expect(dup).toMatchObject({ isError: true, text: 'A species with id "ocimum-basilicum" already exists' });
  });

  it("update_plant edits names, dates and the parent; end_plant can mark a division", async () => {
    const parent = await okCall("add_plants", {
      plants: [{ name: "Parent", species_id: "monstera-deliciosa", origin: "bought", acquired_at: "2026-11-17" }],
    });
    const parentId = parent.plants[0].id;
    const ended = await endWithYes({ plant_id: parentId, status: "divided", at: "2026-11-18T12:00" });
    expect(ended.plant).toMatchObject({ status: "divided", ended_at: "2026-11-18T11:00:00.000Z" });

    const s = await pot(await room());
    const child = await okCall("add_plants", {
      plants: [
        {
          name: "Child",
          species_id: "monstera-deliciosa",
          origin: "division",
          target: { type: "site", id: s.sites[0]!.id },
        },
      ],
    });
    const childId = child.plants[0].id;
    const rows = await added(() =>
      okCall("update_plant", {
        plant_id: childId,
        name: "Monstera 1",
        cultivar: "Thai",
        acquired_at: "2026-11-18",
        parent_plant_id: parentId,
      }),
    );
    expect(actions(rows)).toEqual(["plant.update"]);
    const view = await ok("GET", `/api/plants/${childId}`);
    expect(view).toMatchObject({
      name: "Monstera 1",
      cultivar: "Thai",
      acquired_at: "2026-11-18",
      parent: { id: parentId, status: "divided" },
    });
    const again = await (await yesClient()).callTool({
      name: "end_plant",
      arguments: { plant_id: parentId, status: "dead" },
    });
    expect(again.isError).toBe(true);
    expect((again.content as { text: string }[])[0]!.text).toBe("This plant has ended");
  });

  it("bring_back_plant brings an ended plant back, without asking", async () => {
    const added = await okCall("add_plants", {
      plants: [{ name: "Returner", species_id: "monstera-deliciosa", origin: "bought" }],
    });
    const id = added.plants[0].id;
    await endWithYes({ plant_id: id, status: "lost" });
    const back = await okCall("bring_back_plant", { plant_id: id });
    expect(back.plant).toMatchObject({ status: "alive", placement: null });
    expect(await call("bring_back_plant", { plant_id: id })).toMatchObject({
      isError: true,
      text: "This plant is already back",
    });
  });

  it("health issues: open and resolve, shown by get_plant", async () => {
    const p = await okCall("add_plants", {
      plants: [{ name: "Ficus", species_id: "ficus-microcarpa", origin: "bought" }],
    });
    const plantId = p.plants[0].id;
    const issue = await okCall("open_health_issue", {
      plant_id: plantId,
      kind: "damage",
      name: "Leaf drop, cold draught",
      severity: "medium",
      started_at: "2026-11-20T10:00",
    });
    expect(issue).toMatchObject({ kind: "damage", name: "Leaf drop, cold draught", resolved_at: null });
    const got = await okCall("get_plant", { id: plantId });
    expect(got.open_health_issues.map((i: { id: string }) => i.id)).toEqual([issue.id]);

    const rows = await added(() => okCall("resolve_health_issue", { plant_id: plantId, issue_id: issue.id }));
    expect(actions(rows)).toEqual(["health_issue.resolve"]);
    expect((await okCall("get_plant", { id: plantId })).open_health_issues).toEqual([]);
  });

  it("list_places shows each vessel's active seed batches", async () => {
    const r = await room();
    const v = await okCall("create_vessel", { location_id: r, name: "Seed tray", kind: "pot", medium: "soil" });
    const pk = await okCall("add_packet", { species_id: "capsicum-baccatum", count_kind: "unknown" });
    const b = await okCall("sow_batch", { vessel_id: v.id, packet_id: pk.id, sown_count: 2 });
    const places = await okCall("list_places", {});
    const vessel = places.rooms
      .flatMap((x: { vessels: { id: string }[] }) => x.vessels)
      .find((x: { id: string }) => x.id === v.id);
    expect(vessel.batches).toEqual([
      expect.objectContaining({ id: b.id, species: "Aji pepper", sown_count: 2, remaining: 2 }),
    ]);
  });
});
