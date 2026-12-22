import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

// An assistant says why it changed something: `reason`, on every tool that doesn't only read.
let t: TestApp;
let c: Client;
let yes: Client;
let confirmation: () => Promise<void> = async () => {};
const { ok, room } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  const { token } = await makeKey(t, "Claude Code");
  c = await mcpClient(t, token);
  yes = await mcpClient(t, token, { capabilities: { capabilities: { elicitation: {} } } });
  yes.setRequestHandler(ElicitRequestSchema, async () => {
    await confirmation();
    return { action: "accept", content: { confirm: true } };
  });
});
afterAll(async () => {
  await c?.close();
  await yes?.close();
  await t?.close();
});

const call = async (name: string, args: Record<string, unknown>, client = c) => {
  const res = await client.callTool({ name, arguments: args });
  return { isError: res.isError === true, text: (res.content as { text: string }[])[0]!.text };
};
const okCall = async (name: string, args: Record<string, unknown>, client = c) => {
  const r = await call(name, args, client);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return JSON.parse(r.text);
};
/** The entries `fn` added. */
async function added(fn: () => Promise<unknown>) {
  const before = new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
  await fn();
  return (await t.db.select().from(activity)).filter((r) => !before.has(r.id));
}
const reasons = (rows: (typeof activity.$inferSelect)[]) => rows.map((r) => r.reason);
const bought = { name: "Basil", species_id: "capsicum-annuum", origin: "bought" };
const newPlant = async () => (await ok("POST", "/api/plants", bought, 201)).id as string;

describe("assistant reasons", () => {
  it("every tool that changes something takes one, a reading tool doesn't", async () => {
    const tools = (await c.listTools()).tools;
    const has = (x: (typeof tools)[number]) => "reason" in (x.inputSchema.properties ?? {});
    const writes = tools.filter((x) => !x.annotations?.readOnlyHint);
    expect(writes.length).toBeGreaterThan(50);
    // Feedback is not in Activity.
    expect(writes.filter((x) => !has(x)).map((x) => x.name)).toEqual(["mark_feedback_fixed"]);
    expect(tools.filter((x) => x.annotations?.readOnlyHint && has(x)).map((x) => x.name)).toEqual([]);
    expect(writes.filter((x) => x.inputSchema.required?.includes("reason")).map((x) => x.name)).toEqual([]);
    for (const x of writes.filter(has))
      expect(x.inputSchema.properties!.reason, x.name).toMatchObject({ maxLength: 200 });
    expect(c.getInstructions()).toMatch(/Always send reason/);
  });

  it("is kept on the entry, trimmed, and read back", async () => {
    const rows = await added(() =>
      okCall("create_location", { name: "Attic", reason: "  A new room for seedlings  " }),
    );
    expect(reasons(rows)).toEqual([{ text: "A new room for seedlings" }]);
    const recent = await okCall("recent_activity", { limit: 1 });
    expect(recent.entries[0].reason).toEqual({ text: "A new room for seedlings" });
  });

  it("lands on every entry of one call", async () => {
    const reason = "Two cuttings for the windowsill";
    const rows = await added(() => okCall("add_plants", { plants: [bought, bought], reason }));
    expect(rows.length).toBeGreaterThan(1);
    expect(reasons(rows)).toEqual(rows.map(() => ({ text: reason })));
  });

  it("refuses more than 200 characters and takes a blank one as none", async () => {
    const before = await added(async () => {
      const r = await call("create_location", { name: "Cellar", reason: "x".repeat(201) });
      expect(r.isError).toBe(true);
    });
    expect(before).toEqual([]);
    expect(reasons(await added(() => okCall("create_location", { name: "Loft", reason: "   " })))).toEqual([null]);
  });

  it("stays with its own call", async () => {
    await okCall("create_location", { name: "Hall", reason: "First" });
    expect(reasons(await added(() => okCall("create_location", { name: "Porch" })))).toEqual([null]);
    expect(reasons(await added(() => room("Shed")))).toEqual([null]);
    const rows = await added(() =>
      Promise.all(
        ["a", "b", "c", "d"].map((x) => okCall("create_location", { name: `Room ${x}`, reason: `because ${x}` })),
      ),
    );
    expect(rows.map((r) => [r.targetLabel, (r.reason as { text: string }).text]).sort()).toEqual(
      ["a", "b", "c", "d"].map((x) => [`Room ${x}`, `because ${x}`]),
    );
  });

  it("is kept through the grower's confirmation, also with another call made meanwhile", async () => {
    const id = await newPlant();
    const m = await ok("POST", "/api/maintenance", { scope_type: "plant", scope_id: id, kind: "clean" }, 201);
    confirmation = async () => {
      await okCall("create_location", { name: "Meanwhile", reason: "Something else" });
    };
    const rows = await added(() => okCall("delete_care_log", { id: m.id, reason: "Logged twice" }, yes));
    confirmation = async () => {};
    expect(rows.find((r) => r.action === "care.delete")?.reason).toEqual({ text: "Logged twice" });
  });

  it("is one text for end_plant: on the plant and on every entry", async () => {
    const id = await newPlant();
    await ok("POST", `/api/plants/${id}/health-issues`, { kind: "pest", name: "Aphids", severity: "low" }, 201);
    const reason = "Aphids could not be beaten";
    const rows = await added(() => okCall("end_plant", { plant_id: id, status: "composted", reason }, yes));
    expect(rows.length).toBeGreaterThan(1);
    expect(reasons(rows)).toEqual(rows.map(() => ({ text: reason })));
    expect((await ok("GET", `/api/plants/${id}`)).end_reason).toBe(reason);
    expect(rows.find((r) => r.action === "plant.end")?.data).toMatchObject({ reason });
  });

  it("a correction's reason is not shown as the reason for the grower's own entry", async () => {
    const id = await newPlant();
    const score = await ok("POST", `/api/plants/${id}/health-scores`, { score: 3 }, 201);
    await okCall("update_health_score", { plant_id: id, id: score.id, score: 4, reason: "You meant 4" });
    const events = await ok("GET", `/api/plants/${id}/timeline`);
    const row = events.find((e: { id: string }) => e.id.endsWith(score.id));
    expect(row.data.via?.reason).toBeUndefined();
  });

  it("shows on the plant's history beside who did it", async () => {
    const id = await newPlant();
    await okCall("add_journal", { plant_id: id, text: "New leaf", reason: "You told me about the leaf" });
    const events = await ok("GET", `/api/plants/${id}/timeline`);
    const note = events.find((e: { kind: string }) => e.kind === "journal");
    expect(note.data.via).toEqual({ type: "assistant", label: "Claude Code", reason: "You told me about the leaf" });
  });
});
