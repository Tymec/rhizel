import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { record } from "../src/activity/record.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { node } from "../src/db/schema.js";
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
    expect(report.set_up_again).toContain("node_logins");
    expect(report.counts.nodes).toBe(1);
  });
});
