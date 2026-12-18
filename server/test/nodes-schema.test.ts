import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => t.close());

const rows = async <T>(q: ReturnType<typeof sql>) => (await t.db.execute(q)) as unknown as T[];

describe("migration 0016", () => {
  it("makes sample and its rollups Timescale hypertables", async () => {
    const tables = await rows<{ hypertable_name: string }>(
      // Device samples (0032) are hypertables too; external-migration.test.ts checks those.
      sql`SELECT hypertable_name FROM timescaledb_information.hypertables WHERE hypertable_name NOT LIKE 'ext%' ORDER BY 1`,
    );
    expect(tables.map((r) => r.hypertable_name)).toEqual(["sample", "sample_1h", "sample_5m"]);
  });

  it("keeps raw samples 30 days and 5-minute averages a year, compressing raw after a week", async () => {
    const jobs = await rows<{ hypertable_name: string; proc_name: string; config: Record<string, string> }>(
      sql`SELECT hypertable_name, proc_name, config FROM timescaledb_information.jobs
          WHERE hypertable_name IS NOT NULL ORDER BY hypertable_name, proc_name`,
    );
    const by = (name: string, proc: string) => jobs.find((j) => j.hypertable_name === name && j.proc_name === proc);
    expect(by("sample", "policy_retention")?.config.drop_after).toBe("30 days");
    expect(by("sample_5m", "policy_retention")?.config.drop_after).toBe("365 days");
    expect(by("sample", "policy_compression")?.config.compress_after).toBe("7 days");
    expect(by("sample_1h", "policy_retention")).toBeUndefined();
  });

  it("keeps one sample per node, entity and time", async () => {
    await t.db.execute(sql`INSERT INTO node (id, role) VALUES ('rz-unit-a1b2c3', 'unit')`);
    const insert = sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
                       VALUES ('2026-11-25T10:00:00Z', 'rz-unit-a1b2c3', 'ph', 6.1, 'ok') ON CONFLICT DO NOTHING`;
    await t.db.execute(insert);
    await t.db.execute(insert);
    const [n] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM sample`);
    expect(n?.n).toBe(1);
  });

  it("gives every system a test flag, off", async () => {
    const room = await h.room();
    const sys = await h.tote(room);
    expect(sys).toMatchObject({ is_test: false });
  });

  it("defaults a new node to waiting, usb, unknown", async () => {
    const [n] = await rows<Record<string, unknown>>(sql`SELECT * FROM node WHERE id = 'rz-unit-a1b2c3'`);
    expect(n).toMatchObject({ status: "waiting", power: "usb", conn: "unknown", simulated: false, bad_count: 0 });
  });
});
