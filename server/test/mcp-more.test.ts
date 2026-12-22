import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { oldBatch } from "./packetHelpers.js";

// Reminders, treatments, health scores, room/rack/system/species edits, skipping a task, and the reads
// that hand out ids for them (get_care, history).
let t: TestApp;
let c: Client;
let key: { id: string; token: string };
const { ok, room, tote, pot, plant, vessel } = careApi(() => t);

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
const byAssistant = (rows: (typeof activity.$inferSelect)[]) =>
  rows.length > 0 && rows.every((r) => r.actorType === "assistant" && r.actorId === key.id);

describe("MCP: more write tools", () => {
  it("care reminders: add one on a vessel, change and turn it off, read them with get_care", async () => {
    const v = await vessel(await room(), { kind: "jar", medium: "water", name: "Jar" });
    const rows = await added(() =>
      okCall("add_care_rule", { scope_type: "vessel", scope_id: v.id, kind: "custom", every_days: 30, text: "Look" }),
    );
    expect(rows.map((r) => r.action)).toEqual(["rule.create"]);
    expect(byAssistant(rows)).toBe(true);

    const care = await okCall("get_care", { scope_type: "vessel", scope_id: v.id });
    const water = care[0].kinds.find((k: { kind: string }) => k.kind === "change_water");
    expect(water.every_days).toBe(5);
    const changed = await okCall("update_care_rule", { rule_id: water.rule_id, every_days: 7 });
    expect(changed).toMatchObject({ kind: "change_water", every_days: 7 });
    expect(await okCall("update_care_rule", { rule_id: water.rule_id, enabled: false })).toMatchObject({
      enabled: false,
    });
  });

  it("treatments and health scores on a plant", async () => {
    const p = await plant(null);
    const issue = await okCall("open_health_issue", { plant_id: p.id, kind: "pest", name: "Scale", severity: "low" });
    const tr = await okCall("add_treatment", {
      plant_id: p.id,
      issue_id: issue.id,
      what: "Wiped off by hand",
      at: "2026-11-20T18:00",
    });
    expect(tr.id).toBeTruthy();
    const score = await okCall("log_health_score", { plant_id: p.id, score: 4 });
    expect(score.id).toBeTruthy();
    const fixed = await okCall("update_health_score", {
      plant_id: p.id,
      id: score.id,
      score: 2,
      at: "2026-11-20T18:00",
    });
    expect(fixed).toMatchObject({ id: score.id, score: 2, time: "2026-11-20T17:00:00.000Z" });
    expect(await okCall("update_health_score", { plant_id: p.id, id: score.id, score: 3 })).toMatchObject({
      score: 3,
      time: fixed.time,
    });
    const got = await okCall("get_plant", { id: p.id });
    expect(got.open_health_issues[0].treatments).toEqual([expect.objectContaining({ what: "Wiped off by hand" })]);
  });

  it("rooms, racks, systems and layouts can be edited", async () => {
    const a = await room();
    const b = await room();
    expect(await okCall("update_location", { location_id: a, name: "Office 2", notes: "North window" })).toMatchObject({
      name: "Office 2",
      notes: "North window",
    });
    const dup = await call("update_location", { location_id: b, name: "office 2" });
    expect(dup).toMatchObject({ isError: true, text: "There's already a room called “office 2”" });

    const rack = await okCall("create_rack", { location_id: a, name: "Shelf", dims_cm: { w: 80, d: 40, h: 160 } });
    expect(await okCall("update_rack", { rack_id: rack.id, location_id: b })).toMatchObject({ location_id: b });

    const sys = await tote(a);
    expect(await okCall("update_system", { system_id: sys.id, name: "Tote 2", notes: "By the window" })).toMatchObject({
      name: "Tote 2",
      notes: "By the window",
    });
    const laid = await okCall("change_layout", {
      system_id: sys.id,
      layout: { type: "grid", rows: 1, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
    });
    expect(laid.sites.filter((s: { status: string }) => s.status === "active")).toHaveLength(3);
  });

  it("update_species changes a species' targets", async () => {
    const sp = await ok("GET", "/api/species/ficus-microcarpa");
    const { source: _s, edited: _e, ...doc } = sp;
    const rows = await added(() =>
      okCall("update_species", { ...doc, profiles: { ...doc.profiles, default: { water_every_days: [5, 8] } } }),
    );
    expect(rows.map((r) => r.action)).toEqual(["species.update"]);
    const after = await ok("GET", "/api/species/ficus-microcarpa");
    expect(after).toMatchObject({ edited: true, profiles: { default: { water_every_days: [5, 8] } } });
  });

  it("skip_task moves a task to its next time without logging care", async () => {
    const s = await pot(await room());
    await plant({ type: "site", id: s.sites[0]!.id }, { species_id: "monstera-deliciosa", stage: "growing" });
    const r = await okCall("add_reminder", { scope_type: "system", scope_id: s.id, due: "2026-01-01", text: "Look" });
    const rows = await added(() => okCall("skip_task", { task_id: r.id }));
    expect(rows.map((x) => x.action)).toEqual(["task.skip"]);
  });

  it("history lists a plant's events with ids, newest first", async () => {
    const p = await plant(null);
    await okCall("add_journal", { plant_id: p.id, text: "First", at: "2026-11-01T10:00" });
    await okCall("add_journal", { plant_id: p.id, text: "Second", at: "2026-11-02T10:00" });
    const h = await okCall("history", { scope_type: "plant", scope_id: p.id, limit: 2 });
    expect(h.events.map((e: { kind: string; data: { text?: string } }) => [e.kind, e.data.text])).toEqual([
      ["journal", "Second"],
      ["journal", "First"],
    ]);
    expect(h.events[0].id).toMatch(/^journal:/);
  });

  it("settling in: a repot starts it, get_plant shows it, set_recovery extends and ends it; tracking edits", async () => {
    const s = await pot(await room());
    const p = await plant({ type: "site", id: s.sites[0]!.id }, { species_id: "monstera-deliciosa", stage: "growing" });
    const logged = await okCall("log_care", { scope_type: "plant", scope_id: p.id, kind: "repot" });
    expect(logged.settling_in).toMatch(/settling in/i);
    const got = await okCall("get_plant", { id: p.id });
    expect(got.plant).toMatchObject({ modifiers: ["settling"], recovery: { day: 1, days: 35, reason: "repot" } });
    const ext = await okCall("set_recovery", { plant_id: p.id, action: "extend", days: 7 });
    expect(ext.recovery.days).toBe(42);
    const rows = await added(() => okCall("set_recovery", { plant_id: p.id, action: "end" }));
    expect(rows.map((r) => r.action)).toEqual(["plant.recovery_end"]);
    expect(byAssistant(rows)).toBe(true);
    const shown = await okCall("update_plant", { plant_id: p.id, tracking: "display" });
    expect(shown).toMatchObject({ tracking: "display", modifiers: ["display"] });
  });

  it("list_places counts growing plants and display plants apart", async () => {
    const r = await room();
    const v = await vessel(r, { kind: "glass", medium: "water", name: "Display glass" });
    await plant(
      { type: "vessel", id: v.id },
      { name: "Leaf", tracking: "display", species_id: "monstera-deliciosa", stage: "growing" },
    );
    await plant({ type: "vessel", id: v.id }, { name: "Cut", species_id: "monstera-deliciosa", stage: "rooting" });
    const places = await okCall("list_places", {});
    const found = places.rooms
      .flatMap((x: { vessels: { id: string }[] }) => x.vessels)
      .find((x: { id: string }) => x.id === v.id);
    expect(found).toMatchObject({ plants: 1, display_plants: 1 });
  });

  it("update_health_issue and update_batch correct what was entered", async () => {
    const p = await plant(null);
    const issue = await okCall("open_health_issue", {
      plant_id: p.id,
      kind: "damage",
      name: "Leaf drop",
      severity: "low",
    });
    const fixed = await okCall("update_health_issue", {
      plant_id: p.id,
      issue_id: issue.id,
      started_at: "2026-11-01T12:00",
      severity: "medium",
    });
    expect(fixed).toMatchObject({ started_at: "2026-11-01T11:00:00.000Z", severity: "medium" });

    const v = await vessel(await room(), { kind: "pot", medium: "soil" });
    // A batch from before packets: its free-text source can still be corrected.
    const b = { id: await oldBatch(t, { vessel_id: v.id, species_id: "selenicereus-undatus", sown_count: 3 }) };
    const rows = await added(() =>
      okCall("update_batch", { batch_id: b.id, sown_count: 30, seed_source: "From a fruit" }),
    );
    expect(rows.map((r) => r.action)).toEqual(["batch.update"]);
    expect(byAssistant(rows)).toBe(true);
  });
});
