import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { record } from "../src/activity/record.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { binding, calibration, commissioning, node, safetyTest } from "../src/db/schema.js";
import { sink } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { seedMeta, unitMeta } from "./nodeHelpers.js";

let src: TestApp;
let dst: TestApp;
const a = careApi(() => src);
const REAL = "rz-unit-ba0001";
const SIM = "rz-unit-ba0002";
let archive: string;

beforeAll(async () => {
  [src, dst] = await Promise.all([makeTestApp({ nodes: true }), makeTestApp()]);
  await seedMeta(src, unitMeta(REAL));
  await seedMeta(src, unitMeta(SIM));
  await src.db
    .update(node)
    .set({ simulated: true, sim: { kind: "unit", password: "ABCD-EFGH" } })
    .where(sql`id = ${SIM}`);
  const tote = await a.tote(await a.room());
  await a.ok("POST", `/api/nodes/${REAL}/attach`, { system_id: tote.id });
  await src.db
    .update(node)
    .set({
      chemS: 120,
      tdsFactor: 0.7,
      lightConfig: { enabled: true, quiet_mode: "off" },
      safety: { state: "ARMED", bus: "ok", bus_role: "master", sources: [] },
      safetyAt: new Date("2026-12-02T10:10:00Z"),
    })
    .where(sql`id = ${REAL}`);
  await src.db
    .update(binding)
    .set({ verifiedAt: new Date("2026-12-02T10:00:00Z") })
    .where(sql`node_id = ${REAL} AND entity_id = 'level_low'`);
  for (const id of [REAL, SIM]) {
    await src.db.insert(calibration).values({
      nodeId: id,
      entityId: "ph",
      time: new Date("2026-12-02T10:00:00Z"),
      points: [
        { ref: 4.01, raw: 175.2, temp_c: 22.1 },
        { ref: 7.0, raw: -1.8, temp_c: 22.1 },
      ],
      slopePct: 97.4,
      offsetMv: -2.1,
    });
    await src.db.insert(commissioning).values({
      nodeId: id,
      kind: "sensor_checklist",
      passedAt: new Date("2026-12-02T10:05:00Z"),
      data: { entities: ["level_low"] },
    });
    await src.db.insert(safetyTest).values({
      nodeId: id,
      entityId: "leak_tray_1",
      time: new Date("2026-12-02T10:15:00Z"),
      result: "passed",
      note: "monthly dip",
    });
  }
  for (const id of [REAL, SIM])
    await src.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value)
      VALUES (now() - interval '2 hours', ${id}, 'ph', 6.1), (now() - interval '90 minutes', ${id}, 'ph', 6.3)`);
  await src.db.execute(sql`INSERT INTO sample_1h (bucket, node_id, entity_id, avg, min, max, n)
    VALUES (now() - interval '40 days', ${REAL}, 'ph', 6, 5.9, 6.1, 60)`);
  await src.db.execute(
    sql`INSERT INTO node_event (time, node_id, type) VALUES (now(), ${REAL}, 'boot'), (now(), ${SIM}, 'boot')`,
  );
  await withActor(USER, () =>
    src.db.transaction(async (tx) => {
      await record(tx, { action: "sim.inject", target: { type: "node", id: SIM, label: SIM }, data: { what: "x" } });
      await record(tx, { action: "node.update", target: { type: "node", id: SIM, label: SIM } });
    }),
  );
  const out = sink();
  await writeBackup(src.db, src.app.config, out.stream);
  archive = join(await mkdtemp(join(tmpdir(), "rhizel-nodes-")), "b.tar.gz");
  await writeFile(archive, out.bytes());
}, 60_000);
afterAll(async () => {
  await Promise.all([src?.close(), dst?.close()]);
});

const ids = (rows: { node_id?: string; id?: string; target_id?: string | null }[]) =>
  new Set(rows.map((r) => r.node_id ?? r.target_id ?? r.id));

describe("export", () => {
  it("has the real node, its bindings, events and samples; nothing of the simulated one", async () => {
    const { tables } = await a.ok("GET", "/api/export.json");
    expect(ids(tables.nodes)).toEqual(new Set([REAL]));
    expect(ids(tables.entities)).toEqual(new Set([REAL]));
    expect(ids(tables.bindings)).toEqual(new Set([REAL]));
    expect(ids(tables.calibrations)).toEqual(new Set([REAL]));
    expect(ids(tables.safety_tests)).toEqual(new Set([REAL]));
    expect(ids(tables.commissioning.filter((r: { node_id: string | null }) => r.node_id))).toEqual(new Set([REAL]));
    expect(ids(tables.node_events)).toEqual(new Set([REAL]));
    expect(ids(tables.samples)).toEqual(new Set([REAL]));
    expect(tables.activity.some((r: { action: string }) => r.action.startsWith("sim."))).toBe(false);
    expect(tables.activity.some((r: { target_id: string | null }) => r.target_id === SIM)).toBe(false);
    // The simulated login's password never leaves the server.
    expect(JSON.stringify(tables)).not.toContain("ABCD-EFGH");
  });

  it("samples are JSON only, not a spreadsheet", async () => {
    expect((await a.api("GET", "/api/export/samples.csv")).statusCode).toBe(404);
    expect((await a.api("GET", "/api/export/nodes.csv")).statusCode).toBe(200);
  });
});

describe("export after a simulated node is removed", () => {
  it("still leaves out what was logged about it", async () => {
    await src.db.execute(sql`INSERT INTO node (id, role, simulated) VALUES ('rz-unit-ba0003', 'unit', true)`);
    await withActor(USER, () =>
      src.db.transaction((tx) =>
        record(tx, { action: "node.attach", target: { type: "node", id: "rz-unit-ba0003", label: "x" } }),
      ),
    );
    await src.db.execute(sql`DELETE FROM node WHERE id = 'rz-unit-ba0003'`);
    const { tables } = await a.ok("GET", "/api/export.json");
    expect(tables.activity.some((r: { target_id: string | null }) => r.target_id === "rz-unit-ba0003")).toBe(false);
    expect(tables.activity.some((r: { target_id: string | null }) => r.target_id === REAL)).toBe(true);
  });
});

describe("backup and restore", () => {
  it("brings back the real node with its bindings and samples, rebuilds the 5-minute averages, asks for new node logins", async () => {
    const report = await withActor(USER, () => restoreBackup(dst.db, dst.app.config, dst.app.backupLock, archive));
    const nodes = (await dst.db.execute(sql`SELECT id FROM node`)) as unknown as { id: string }[];
    expect(nodes.map((n) => n.id)).toEqual([REAL]);
    const [b] = (await dst.db.execute(
      sql`SELECT count(*)::int AS n FROM binding WHERE node_id = ${REAL} AND valid_to IS NULL`,
    )) as unknown as { n: number }[];
    expect(b?.n).toBe(5);
    const [s] = (await dst.db.execute(sql`SELECT count(*)::int AS n FROM sample`)) as unknown as { n: number }[];
    expect(s?.n).toBe(2);
    const [m5] = (await dst.db.execute(sql`SELECT count(*)::int AS n FROM sample_5m`)) as unknown as { n: number }[];
    expect(m5?.n).toBe(2);
    const [h1] = (await dst.db.execute(
      sql`SELECT count(*)::int AS n FROM sample_1h WHERE bucket < now() - interval '30 days'`,
    )) as unknown as { n: number }[];
    expect(h1?.n).toBe(1);
    const [cal] = (await dst.db.execute(sql`SELECT node_id, entity_id, slope_pct FROM calibration`)) as unknown as {
      node_id: string;
      entity_id: string;
      slope_pct: number;
    }[];
    expect(cal).toEqual({ node_id: REAL, entity_id: "ph", slope_pct: expect.closeTo(97.4, 1) });
    const [comm] = (await dst.db.execute(
      sql`SELECT node_id, kind FROM commissioning WHERE node_id IS NOT NULL`,
    )) as unknown as { node_id: string; kind: string }[];
    expect(comm).toEqual({ node_id: REAL, kind: "sensor_checklist" });
    const [st] = (await dst.db.execute(sql`SELECT node_id, entity_id, result, note FROM safety_test`)) as unknown as {
      node_id: string;
      entity_id: string;
      result: string;
      note: string | null;
    }[];
    expect(st).toEqual({ node_id: REAL, entity_id: "leak_tray_1", result: "passed", note: "monthly dip" });
    const [nRow] = (await dst.db.execute(
      sql`SELECT chem_s, tds_factor, light_config, safety FROM node WHERE id = ${REAL}`,
    )) as unknown as {
      chem_s: number;
      tds_factor: number;
      light_config: Record<string, unknown>;
      safety: Record<string, unknown> | null;
    }[];
    expect(nRow?.chem_s).toBe(120);
    expect(nRow?.tds_factor).toBeCloseTo(0.7, 2);
    expect(nRow?.light_config).toEqual({ enabled: true, quiet_mode: "off" });
    expect(nRow?.safety).toEqual({ state: "ARMED", bus: "ok", bus_role: "master", sources: [] });
    const [vb] = (await dst.db.execute(
      sql`SELECT verified_at FROM binding WHERE node_id = ${REAL} AND entity_id = 'level_low'`,
    )) as unknown as { verified_at: string | null }[];
    expect(vb?.verified_at).toBeTruthy();
    expect(report.set_up_again).toContain("node_logins");
    expect(report.counts.nodes).toBe(1);
    expect(report.counts.calibrations).toBe(1);
    expect(report.counts.safety_tests).toBe(1);
  });
});
