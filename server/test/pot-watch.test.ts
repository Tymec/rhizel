import type { CareStatus, NotWatchedView, ScopeCareView, TaskView } from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careRule, node, task } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potNode, seedMeta, unitMeta } from "./nodeHelpers.js";

// MG design, Behaviour: the interval is the fallback while the node isn't watching; pots without one are listed.

let t: TestApp;
const h = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
});
afterAll(async () => {
  await t?.close();
});

/** Makes the scope's interval task overdue, so the task list shows it unless a node watches. */
const overdue = (systemId: string, kind: string) =>
  t.db
    .update(careRule)
    .set({ anchorAt: new Date("2020-01-01T00:00:00Z") })
    .where(and(eq(careRule.scopeType, "system"), eq(careRule.scopeId, systemId), eq(careRule.kind, kind)));

const sample = (nid: string, entityId: string, value: number, quality = "ok") =>
  t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
    VALUES (now(), ${nid}, ${entityId}, ${value}, ${quality})`);

const offline = (nid: string) => {
  const ago = new Date(Date.now() - 24 * 3600_000);
  return t.db
    .update(node)
    .set({ conn: "asleep", connAt: ago, lastSeenAt: ago, reportS: 10_800 })
    .where(eq(node.id, nid));
};

const intervalTask = async (systemId: string, kind: string) =>
  ((await h.ok("GET", "/api/tasks?days=7")) as TaskView[]).find(
    (x) => x.source === "rule" && x.kind === kind && x.scope.type === "system" && x.scope.id === systemId,
  );

const watchOf = async (systemId: string, kind: string): Promise<CareStatus["watch"]> => {
  const groups = (await h.ok("GET", `/api/care/status?scope_type=system&scope_id=${systemId}`)) as ScopeCareView[];
  return groups[0]!.kinds.find((k) => k.kind === kind)?.watch;
};

const notWatched = async () => (await h.ok("GET", "/api/care/not-watched")) as NotWatchedView[];

describe("soil pot", () => {
  it("watched: the interval Water task is hidden", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await sample(p.nodeId, "soil_moisture", 50);
    await overdue(p.systemId, "water");
    expect(await intervalTask(p.systemId, "water")).toBeUndefined();
    expect(await watchOf(p.systemId, "water")).toMatchObject({ state: "watched", reason: null, node_id: p.nodeId });
  });

  it("node offline (past 2 × report_s): the interval Water task is back, watch says schedule/offline", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await sample(p.nodeId, "soil_moisture", 50);
    await overdue(p.systemId, "water");
    await offline(p.nodeId);
    expect(await intervalTask(p.systemId, "water")).toBeDefined();
    const w = await watchOf(p.systemId, "water");
    expect(w).toMatchObject({ state: "schedule", reason: "offline" });
    expect(w?.since).not.toBeNull();
  });

  it("uncalibrated probe: interval Water is back, reason uncalibrated", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await sample(p.nodeId, "soil_moisture", 50, "uncalibrated");
    await overdue(p.systemId, "water");
    expect(await intervalTask(p.systemId, "water")).toBeDefined();
    expect(await watchOf(p.systemId, "water")).toMatchObject({ state: "schedule", reason: "uncalibrated" });
  });

  it("trigger off: interval Water as today, watch says schedule/trigger_off", async () => {
    const p = await potNode(t, { potType: "soil_pot", trigger: { mode: "off" } });
    await sample(p.nodeId, "soil_moisture", 50);
    await overdue(p.systemId, "water");
    expect(await intervalTask(p.systemId, "water")).toBeDefined();
    expect(await watchOf(p.systemId, "water")).toMatchObject({ state: "schedule", reason: "trigger_off" });
  });
});

const kindOf = async (systemId: string, kind: string) => {
  const groups = (await h.ok("GET", `/api/care/status?scope_type=system&scope_id=${systemId}`)) as ScopeCareView[];
  return groups[0]!.kinds.find((k) => k.kind === kind)!;
};

describe("care status while a node watches", () => {
  const today = () => new Date().toISOString().slice(0, 10);

  it("an open reading task makes the kind due now, whatever the interval says", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await sample(p.nodeId, "soil_moisture", 8);
    await t.db.insert(task).values({
      scopeType: "system",
      scopeId: p.systemId,
      kind: "water",
      due: today(),
      source: "reading",
      metric: "soil_moisture",
      text: "Soil at 8 %",
    });
    const k = await kindOf(p.systemId, "water");
    expect(k).toMatchObject({ state: "overdue", watch: { state: "watched" } });
    expect(k.due).toBe(today());
  });

  it("with no open task a watched kind has no interval due date to promise", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await sample(p.nodeId, "soil_moisture", 50);
    const k = await kindOf(p.systemId, "water");
    expect(k.watch?.state).toBe("watched");
    expect(k.due).toBeNull();
    expect(k.state).toBe("ok");
  });

  it("a node that is not watching leaves the interval due date alone", async () => {
    const p = await potNode(t, { potType: "soil_pot", trigger: { mode: "off" } });
    await sample(p.nodeId, "soil_moisture", 50);
    expect((await kindOf(p.systemId, "water")).due).not.toBeNull();
  });
});

describe("float pots", () => {
  it("kratky, float unverified: the 7-day top_up interval is back", async () => {
    const p = await potNode(t, { potType: "kratky", verified: false });
    await overdue(p.systemId, "top_up");
    expect(await intervalTask(p.systemId, "top_up")).toBeDefined();
    expect(await watchOf(p.systemId, "top_up")).toMatchObject({ state: "schedule", reason: "unverified" });
  });

  it("kratky, float verified: the top_up interval is hidden", async () => {
    const p = await potNode(t, { potType: "kratky" });
    await overdue(p.systemId, "top_up");
    expect(await intervalTask(p.systemId, "top_up")).toBeUndefined();
  });

  it("hydroculture, node offline: no task, not-watched lists it with the node name and since", async () => {
    const p = await potNode(t, { potType: "hydroculture", trigger: { mode: "after_days", days: 2 } });
    await t.db.update(node).set({ name: "Window pot" }).where(eq(node.id, p.nodeId));
    await offline(p.nodeId);
    expect(await intervalTask(p.systemId, "top_up")).toBeUndefined();
    const row = (await notWatched()).find((x) => x.system_id === p.systemId);
    expect(row).toMatchObject({ node_id: p.nodeId, node_name: "Window pot", reason: "offline" });
    expect(row?.since).not.toBeNull();
    expect(row?.name).toBeTruthy();
  });

  it("water_culture with an empty pot: not listed", async () => {
    const p = await potNode(t, { potType: "water_culture", plant: false });
    await offline(p.nodeId);
    expect((await notWatched()).some((x) => x.system_id === p.systemId)).toBe(false);
  });

  it("a watched water culture pot is not listed", async () => {
    const p = await potNode(t, { potType: "water_culture" });
    expect((await notWatched()).some((x) => x.system_id === p.systemId)).toBe(false);
  });
});

describe("regression", () => {
  it("a unit node's level_low still hides the dwc top_up as before", async () => {
    const nid = nodeId("unit", 0xf60000);
    await seedMeta(t, unitMeta(nid));
    const tote = await h.tote(await h.room());
    await h.plant({ type: "site", id: tote.sites[0]!.id });
    await h.ok("POST", `/api/nodes/${nid}/adopt`, {
      bindings: [{ entity_id: "level_low", target_type: "system", target_id: tote.id, role: "level_low" }],
    });
    await t.db.update(node).set({ conn: "online" }).where(eq(node.id, nid));
    await overdue(tote.id, "top_up");
    expect(await intervalTask(tote.id, "top_up")).toBeUndefined();
    await t.db.update(node).set({ conn: "offline" }).where(eq(node.id, nid));
    expect(await intervalTask(tote.id, "top_up")).toBeDefined();
  });
});
