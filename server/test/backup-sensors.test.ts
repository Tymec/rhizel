import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { alert } from "../src/db/schema.js";
import { sink } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let src: TestApp;
let dst: TestApp;
const a = careApi(() => src);
let archive: string;
let real: string;
let test: string;

beforeAll(async () => {
  [src, dst] = await Promise.all([makeTestApp(), makeTestApp()]);
  const r = await a.room();
  real = (await a.tote(r)).id;
  test = (await a.tote(r, { name: "Sim tote" })).id;
  await src.db.execute(sql`UPDATE system SET is_test = true WHERE id = ${test}`);
  for (const id of [real, test]) await a.ok("PUT", `/api/systems/${id}/targets`, { ph: { min: 5.6, max: 6.1 } });
  await src.db.insert(alert).values([
    {
      scopeType: "system",
      scopeId: real,
      kind: "out_of_range",
      metric: "air_c",
      severity: "warning",
      openedAt: new Date(Date.now() - 3600_000),
      closedAt: new Date(),
    },
    {
      scopeType: "system",
      scopeId: test,
      kind: "out_of_range",
      metric: "air_c",
      severity: "warning",
      openedAt: new Date(),
      test: true,
    },
  ]);
  const out = sink();
  await writeBackup(src.db, src.app.config, out.stream);
  archive = join(await mkdtemp(join(tmpdir(), "rhizel-sensors-")), "b.tar.gz");
  await writeFile(archive, out.bytes());
}, 60_000);
afterAll(async () => {
  await Promise.all([src?.close(), dst?.close()]);
});

describe("export", () => {
  it("has the targets and alerts of real systems only", async () => {
    const { tables } = await a.ok("GET", "/api/export.json");
    expect(tables.targets.map((x: { system_id: string }) => x.system_id)).toEqual([real]);
    expect(tables.alerts.map((x: { scope_id: string }) => x.scope_id)).toEqual([real]);
    expect((await a.api("GET", "/api/export/targets.csv")).statusCode).toBe(200);
    expect((await a.api("GET", "/api/export/alerts.csv")).statusCode).toBe(404);
  });
});

describe("backup and restore", () => {
  it("brings back targets and alerts", async () => {
    await withActor(USER, () => restoreBackup(dst.db, dst.app.config, dst.app.backupLock, archive));
    const t = (await dst.db.execute(sql`SELECT system_id, metric, min, max FROM target`)) as unknown as object[];
    expect(t).toEqual([{ system_id: real, metric: "ph", min: 5.6, max: 6.1 }]);
    const al = (await dst.db.execute(
      sql`SELECT scope_id, closed_at IS NOT NULL AS closed FROM alert`,
    )) as unknown as object[];
    expect(al).toEqual([{ scope_id: real, closed: true }]);
  });

  it("a fresh Rhizel with only an alert of its own (e.g. the broker down) can still take a backup", async () => {
    const fresh = await makeTestApp();
    try {
      await fresh.db.insert(alert).values({
        scopeType: "node",
        scopeId: "broker",
        kind: "broker_down",
        severity: "warning",
        openedAt: new Date(),
      });
      await withActor(USER, () => restoreBackup(fresh.db, fresh.app.config, fresh.app.backupLock, archive));
      const al = (await fresh.db.execute(sql`SELECT scope_id FROM alert`)) as unknown as { scope_id: string }[];
      expect(al.map((x) => x.scope_id)).toEqual([real]);
    } finally {
      await fresh.close();
    }
  });
});
