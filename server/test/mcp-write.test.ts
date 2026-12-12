import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, harvest, journalEntry, maintenance, manualReading } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Client;
let key: { id: string; name: string };
const { ok, room, tote, plant } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  const k = await makeKey(t, "Claude Code");
  key = k;
  c = await mcpClient(t, k.token);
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
const byAssistant = (rows: (typeof activity.$inferSelect)[]) =>
  rows.every((r) => r.actorType === "assistant" && r.actorId === key.id && r.actorLabel === "Claude Code");

describe("MCP write tools", () => {
  it("lists the write tools; for photos only add_photo (and list_photos, which reads), and none for settings, notifications or keys", async () => {
    const names = (await c.listTools()).tools.map((x) => x.name);
    for (const n of [
      "log_care",
      "log_reading",
      "log_env_reading",
      "complete_task",
      "snooze_task",
      "add_reminder",
      "add_journal",
      "set_stage",
      "log_harvest",
      "create_location",
      "create_system",
      "add_plants",
      "move_plant",
      "record_leak_test",
    ])
      expect(names).toContain(n);
    expect(names.filter((n) => /photo|settings|notify|key/.test(n))).toEqual(["add_photo", "list_photos"]);
  });

  it("log_care is logged as the assistant and shows via its key", async () => {
    const sys = await tote(await room());
    const rows = await added(() =>
      okCall("log_care", { scope_type: "system", scope_id: sys.id, kind: "top_up", data: { litres: 2 } }),
    );
    expect(rows.map((r) => r.action)).toEqual(["care.log"]);
    expect(byAssistant(rows)).toBe(true);
    const [m] = await t.db.select().from(maintenance).where(eq(maintenance.scopeId, sys.id));
    expect(m!.source).toBe("assistant");
    const events = await ok("GET", `/api/systems/${sys.id}/timeline`);
    const e = events.find((x: { id: string }) => x.id === `maintenance:${m!.id}`);
    expect(e.data.via).toEqual({ type: "assistant", label: "Claude Code" });
  });

  it("a local time is read in the Settings timezone", async () => {
    const sys = await tote(await room());
    await okCall("log_care", { scope_type: "system", scope_id: sys.id, kind: "clean", at: "2026-07-10T09:00" });
    const [m] = await t.db.select().from(maintenance).where(eq(maintenance.scopeId, sys.id));
    expect(m!.time.toISOString()).toBe("2026-07-10T07:00:00.000Z");
    const bad = await call("log_care", { scope_type: "system", scope_id: sys.id, kind: "clean", at: "noonish" });
    expect(bad.isError).toBe(true);
  });

  it("log_reading out of range: the reading as the assistant, the task as the reading check, one group", async () => {
    const sys = await tote(await room());
    await plant({ type: "site", id: sys.sites[0]!.id });
    const rows = await added(() => okCall("log_reading", { scope_type: "system", scope_id: sys.id, ph: 8.4 }));
    const reading = rows.find((r) => r.action === "reading.add")!;
    const task = rows.find((r) => r.action === "task.open")!;
    expect(reading.actorType).toBe("assistant");
    expect(task).toMatchObject({ actorType: "automation", actorLabel: "Reading check" });
    expect(reading.groupId).not.toBeNull();
    expect(task.groupId).toBe(reading.groupId);
    expect(await t.db.select().from(manualReading).where(eq(manualReading.scopeId, sys.id))).not.toHaveLength(0);
  });

  it("reminders: add, snooze and complete", async () => {
    const sys = await tote(await room());
    const r = await okCall("add_reminder", {
      scope_type: "system",
      scope_id: sys.id,
      due: "2026-01-01",
      text: "Check the paper towels",
    });
    expect(byAssistant(await added(() => okCall("snooze_task", { task_id: r.id, days: 1 })))).toBe(true);
    const done = await added(() => okCall("complete_task", { task_id: r.id }));
    expect(done.map((x) => x.action)).toEqual(["task.done"]);
  });

  it("add_plants with new_home makes the room and one pot per plant, in one group", async () => {
    const rows = await added(() =>
      okCall("add_plants", {
        plants: [
          {
            name: "Basil",
            species_id: "capsicum-annuum",
            origin: "bought",
            new_home: { kind: "soil_pot", room_name: "Windowsill room" },
          },
          {
            name: "Mint",
            species_id: "capsicum-annuum",
            origin: "bought",
            new_home: { kind: "soil_pot", room_name: "windowsill room" },
          },
        ],
      }),
    );
    expect(rows.filter((r) => r.action === "location.create")).toHaveLength(1);
    expect(
      rows
        .filter((r) => r.action === "system.create")
        .map((r) => r.targetLabel)
        .sort(),
    ).toEqual(["Basil pot", "Mint pot"]);
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
    expect(byAssistant(rows)).toBe(true);
    const placed = (await ok("GET", "/api/plants")).filter((p: { name: string }) => /^(Basil|Mint)$/.test(p.name));
    expect(placed).toHaveLength(2);
    for (const p of placed) expect(p.placement).toMatchObject({ type: "site" });
    const bad = await call("add_plants", {
      plants: [
        {
          name: "Both",
          species_id: "capsicum-annuum",
          origin: "bought",
          target: { type: "vessel", id: "00000000-0000-4000-8000-000000000000" },
          new_home: { kind: "soil_pot", room_name: "X" },
        },
      ],
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("Give a place or a new home, not both");
  });

  it("plants: add, journal, stage, harvest, move", async () => {
    const a = await room();
    const sys = await tote(a, { name: "Tote" });
    const rows = await added(() =>
      okCall("add_plants", {
        plants: [
          {
            name: "Pepper A",
            species_id: "capsicum-annuum",
            origin: "seed",
            target: { type: "site", id: sys.sites[0]!.id },
          },
          { name: "Pepper B", species_id: "capsicum-annuum", origin: "seed" },
        ],
      }),
    );
    expect(rows.filter((r) => r.action === "plant.create")).toHaveLength(2);
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
    expect(byAssistant(rows)).toBe(true);
    const [pa, pb] = (await ok("GET", "/api/plants"))
      .filter((p: { name: string }) => /^Pepper [AB]$/.test(p.name))
      .sort((x: { name: string }, y: { name: string }) => x.name.localeCompare(y.name));

    await okCall("add_journal", { plant_id: pa.id, text: "First flower" });
    expect(await t.db.select().from(journalEntry).where(eq(journalEntry.plantId, pa.id))).toHaveLength(1);
    await okCall("set_stage", { plant_id: pa.id, stage: "flowering" });
    await okCall("log_harvest", { plant_id: pa.id, count: 3, weight_g: 40 });
    expect(await t.db.select().from(harvest).where(eq(harvest.plantId, pa.id))).toHaveLength(1);
    await okCall("move_plant", { plant_id: pb.id, target: { type: "site", id: sys.sites[1]!.id } });

    // An occupied spot is refused with the app's message and leaves nothing in the log.
    const refused = await added(async () => {
      const r = await call("move_plant", { plant_id: pb.id, target: { type: "site", id: sys.sites[0]!.id } });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/already has Pepper A/);
    });
    expect(refused).toEqual([]);
  });

  it("places: create a room and a system", async () => {
    const r = await okCall("create_location", { name: "Grow tent" });
    const s = await okCall("create_system", {
      location_id: r.id,
      type: "dwc",
      name: "Bucket 1",
      container: { shape: "round_tapered", dims_mm: { top_d: 300, bottom_d: 260, h: 360 }, volume_l: 20 },
      layout: { type: "single" },
    });
    expect(s).toMatchObject({ name: "Bucket 1", status: "commissioning" });
    const dup = await call("create_location", { name: "grow tent" });
    expect(dup).toMatchObject({ isError: true, text: "There's already a room called “grow tent”" });
  });
});
