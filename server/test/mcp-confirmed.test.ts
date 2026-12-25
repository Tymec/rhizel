import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, harvest, journalEntry, location, maintenance, manualReading } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { packetFor } from "./packetHelpers.js";

// Deletes and retiring over MCP happen only after the grower says yes in an elicitation form; a client
// without elicitation is refused (no quoted-words fallback: the model could write them itself).
let t: TestApp;
let token: string;
const { ok, room, tote, plant } = careApi(() => t);
const opened: Client[] = [];
const asked: string[] = [];

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  token = (await makeKey(t, "Claude Code")).token;
});
afterAll(async () => {
  for (const x of opened) await x.close().catch(() => {});
  await t?.close();
});

async function client(answer?: ElicitResult) {
  const c = await mcpClient(t, token, answer ? { capabilities: { capabilities: { elicitation: {} } } } : {});
  if (answer)
    c.setRequestHandler(ElicitRequestSchema, async (req) => {
      asked.push(req.params.message);
      return answer;
    });
  opened.push(c);
  return c;
}
const yes = () => client({ action: "accept", content: { confirm: true } });
const callOn = async (c: Client, name: string, args: Record<string, unknown>) => {
  const res = await c.callTool({ name, arguments: args });
  return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
};
const count = async () => (await t.db.select({ id: activity.id }).from(activity)).length;

describe("confirmed MCP tools", () => {
  it("are all marked destructive; restore is not", async () => {
    const tools = (await (await client()).listTools()).tools;
    const destructive = tools.filter((x) => x.annotations?.destructiveHint).map((x) => x.name);
    expect(destructive.sort()).toEqual(
      [
        "delete_area",
        "delete_care_log",
        "delete_equipment",
        "delete_external_device",
        "delete_guide",
        "delete_harvest",
        "delete_health_score",
        "delete_journal_entry",
        "delete_location",
        "delete_node_template",
        "delete_packet",
        "delete_market_price",
        "delete_energy_price",
        "delete_product",
        "delete_purchase",
        "delete_reading",
        "delete_treatment",
        "remove_wish",
        "delete_usage",
        "end_plant",
        "retire_equipment",
        "retire_system",
        "undo",
        "undo_graduation",
        "update_external_device",
      ].sort(),
    );
    expect(tools.map((x) => x.name)).toContain("restore_journal_entry");
    expect(tools.map((x) => x.name).filter((n) => /photo|settings|notify|key/.test(n))).toEqual([
      "add_photo",
      "list_photos",
    ]);
  });

  it("a yes deletes a care log and the form names it", async () => {
    const sys = await tote(await room());
    const m = await ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "clean" }, 201);
    const r = await callOn(await yes(), "delete_care_log", { id: m.id });
    expect(r.isError, r.text).toBe(false);
    expect(asked.at(-1)).toMatch(/Delete the “clean” log on Tote from \d+ \w+\? This can't be undone\./);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.id, m.id))).toEqual([]);
    const [e] = await t.db.select().from(activity).where(eq(activity.action, "care.delete"));
    expect(e).toMatchObject({ actorType: "assistant" });
  });

  it("decline, cancel, a no, or a client without forms deletes nothing", async () => {
    const sys = await tote(await room());
    const reading = await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6 }, 201);
    const before = await count();
    for (const c of [
      await client({ action: "decline" }),
      await client({ action: "cancel" }),
      await client({ action: "accept", content: { confirm: false } }),
      await client(),
    ]) {
      const r = await callOn(c, "delete_reading", { id: reading.entry_id });
      expect(r.isError).toBe(true);
    }
    expect(await t.db.select().from(manualReading).where(eq(manualReading.entryId, reading.entry_id))).not.toEqual([]);
    expect(await count()).toBe(before);
    const without = await callOn(await client(), "delete_reading", { id: reading.entry_id });
    expect(without.text).toMatch(/only be done in the app/);
  });

  it("ending a plant resolves its open health issues", async () => {
    const p = await plant(null);
    const body = { kind: "pest", name: "Aphids", severity: "low" };
    await ok("POST", `/api/plants/${p.id}/health-issues`, body, 201);
    const r = await callOn(await yes(), "end_plant", { plant_id: p.id, status: "lost" });
    expect(r.isError, r.text).toBe(false);
    const [issue] = await ok("GET", `/api/plants/${p.id}/health-issues`);
    expect(issue).toMatchObject({ resolved_at: expect.any(String), note: "plant ended" });
    expect((await ok("GET", `/api/plants/${p.id}`)).open_issues).toBe(0);
  });

  it("an issue opened on an ended plant comes back resolved", async () => {
    const p = await plant(null);
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    const args = { plant_id: p.id, kind: "pest", name: "Gnats", severity: "low" };
    const r = await callOn(await client(), "open_health_issue", args);
    expect(r.isError, r.text).toBe(false);
    expect(JSON.parse(r.text)).toMatchObject({ resolved_at: expect.any(String), note: "plant ended" });
  });

  it("the delete-reading form rounds the values it names", async () => {
    const sys = await tote(await room());
    const body = { scope_type: "system", scope_id: sys.id, water_c: 18.821, ec: 1.45678 };
    const reading = await ok("POST", "/api/readings", body, 201);
    await callOn(await yes(), "delete_reading", { id: reading.entry_id });
    expect(asked.at(-1)).toMatch(/water °C 18\.8(,| on )/);
    expect(asked.at(-1)).toMatch(/EC 1\.46(,| on )/);
  });

  it("a yes deletes a reading, a harvest, a score, a treatment; journal entries delete and restore", async () => {
    const p = await plant(null);
    const sys = await tote(await room());
    const c = await yes();
    const reading = await ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ec: 1.2 }, 201);
    expect((await callOn(c, "delete_reading", { id: reading.entry_id })).isError).toBe(false);

    const h = await ok("POST", `/api/plants/${p.id}/harvests`, { count: 2 }, 201);
    expect((await callOn(c, "delete_harvest", { plant_id: p.id, id: h.id })).isError).toBe(false);
    expect(await t.db.select().from(harvest).where(eq(harvest.id, h.id))).toEqual([]);

    const s = await ok("POST", `/api/plants/${p.id}/health-scores`, { score: 3 }, 201);
    expect((await callOn(c, "delete_health_score", { plant_id: p.id, id: s.id })).isError).toBe(false);

    const issue = await ok(
      "POST",
      `/api/plants/${p.id}/health-issues`,
      { kind: "pest", name: "Aphids", severity: "low" },
      201,
    );
    const tr = await ok("POST", `/api/plants/${p.id}/health-issues/${issue.id}/treatments`, { what: "Soap" }, 201);
    const del = await callOn(c, "delete_treatment", { plant_id: p.id, issue_id: issue.id, id: tr.id });
    expect(del.isError, del.text).toBe(false);

    const j = await ok("POST", `/api/plants/${p.id}/journal`, { text: "Oops" }, 201);
    expect((await callOn(c, "delete_journal_entry", { plant_id: p.id, id: j.id })).isError).toBe(false);
    const [gone] = await t.db.select().from(journalEntry).where(eq(journalEntry.id, j.id));
    expect(gone!.deletedAt).not.toBeNull();
    // Restoring needs no confirmation: it only brings something back.
    const restored = await callOn(await client(), "restore_journal_entry", { plant_id: p.id, id: j.id });
    expect(restored.isError, restored.text).toBe(false);
    const [back] = await t.db.select().from(journalEntry).where(eq(journalEntry.id, j.id));
    expect(back!.deletedAt).toBeNull();
  });

  it("a batch's note deletes after a yes that names the batch, and restores", async () => {
    const vessel = await ok(
      "POST",
      "/api/vessels",
      { location_id: await room(), name: "Tray", kind: "cube_tray", medium: "rockwool" },
      201,
    );
    const b = await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: vessel.id, packet_id: await packetFor(t, "capsicum-annuum"), sown_count: 4 },
      201,
    );
    const note = await ok("POST", `/api/seed-batches/${b.id}/journal`, { text: "Lid off" }, 201);
    const c = await yes();
    const both = await callOn(c, "delete_journal_entry", { plant_id: b.id, batch_id: b.id, id: note.id });
    expect(both.isError).toBe(true);
    const del = await callOn(c, "delete_journal_entry", { batch_id: b.id, id: note.id });
    expect(del.isError, del.text).toBe(false);
    expect(asked.at(-1)).toMatch(/^Delete the note “Lid off” on the .+ seed batch from /);
    expect(await ok("GET", `/api/seed-batches/${b.id}/journal`)).toEqual([]);
    const restored = await callOn(await client(), "restore_journal_entry", { batch_id: b.id, id: note.id });
    expect(restored.isError, restored.text).toBe(false);
    expect(await ok("GET", `/api/seed-batches/${b.id}/journal`)).toHaveLength(1);
  });

  it("rooms: only an empty one, after a yes; retiring a system after a yes", async () => {
    const full = await room();
    const sys = await tote(full);
    const c = await yes();
    const refused = await callOn(c, "delete_location", { location_id: full });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toMatch(/can't be deleted/);
    const empty = await room("Spare room");
    expect((await callOn(c, "delete_location", { location_id: empty })).isError).toBe(false);
    expect(await t.db.select().from(location).where(eq(location.id, empty))).toEqual([]);

    const r = await callOn(c, "retire_system", { system_id: sys.id });
    expect(r.isError, r.text).toBe(false);
    expect(JSON.parse(r.text).status).toBe("retired");
  });

  it("retiring equipment asks first, naming it; a no or a client without forms leaves it in use", async () => {
    const e = await ok("POST", "/api/equipment", { location_id: await room(), kind: "light", name: "LED panel" }, 201);
    for (const c of [await client({ action: "decline" }), await client()]) {
      expect((await callOn(c, "retire_equipment", { equipment_id: e.id })).isError).toBe(true);
    }
    expect((await ok("GET", `/api/equipment?location_id=${e.location_id}`)).map((x: { id: string }) => x.id)).toEqual([
      e.id,
    ]);
    const r = await callOn(await yes(), "retire_equipment", { equipment_id: e.id });
    expect(r.isError, r.text).toBe(false);
    expect(asked.at(-1)).toBe("Stop using “LED panel”? It stays in the history.");
    expect(JSON.parse(r.text).status).toBe("retired");
  });
});
