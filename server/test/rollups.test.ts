import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rollUp } from "../src/ingest/rollups.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
  await t.db.execute(sql`INSERT INTO node (id, role) VALUES ('rz-unit-0a0a01', 'unit'), ('rz-unit-0a0a02', 'unit')`);
  // 10:00, 10:05, … 10:55 with values 1 … 12.
  for (let i = 0; i < 12; i++)
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value)
      VALUES (${`2026-11-25T10:${String(i * 5).padStart(2, "0")}:00Z`}::timestamptz, 'rz-unit-0a0a01', 'ph', ${i + 1})`);
});
afterAll(async () => t?.close());

const rows = async (table: "sample_5m" | "sample_1h", node: string) =>
  (await t.db.execute(sql`SELECT bucket, avg, min, max, n FROM ${sql.identifier(table)}
    WHERE node_id = ${node} ORDER BY bucket`)) as unknown as {
    bucket: string;
    avg: number;
    min: number;
    max: number;
    n: number;
  }[];

describe("rollUp", () => {
  it("leaves the open bucket and the open hour alone", async () => {
    await rollUp(t.db, new Date("2026-11-25T10:57:00Z"));
    expect(await rows("sample_5m", "rz-unit-0a0a01")).toHaveLength(11);
    expect(await rows("sample_1h", "rz-unit-0a0a01")).toHaveLength(0);
  });

  it("fills 5-minute and hourly averages once the hour is closed", async () => {
    const r = await rollUp(t.db, new Date("2026-11-25T11:02:00Z"));
    expect(r.m5).toBeGreaterThan(0);
    expect(await rows("sample_5m", "rz-unit-0a0a01")).toHaveLength(12);
    const [h] = await rows("sample_1h", "rz-unit-0a0a01");
    expect(h).toMatchObject({ avg: 6.5, min: 1, max: 12, n: 12 });
    expect(new Date(h!.bucket).toISOString()).toBe("2026-11-25T10:00:00.000Z");
  });

  it("running again changes nothing; a late reading inside the window is folded in", async () => {
    await rollUp(t.db, new Date("2026-11-25T11:07:00Z"));
    expect((await rows("sample_1h", "rz-unit-0a0a01"))[0]).toMatchObject({ n: 12 });
    // A battery node sends a buffered reading from 10:31 an hour later.
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value)
      VALUES ('2026-11-25T10:31:00Z', 'rz-unit-0a0a01', 'ph', 100)`);
    await rollUp(t.db, new Date("2026-11-25T11:32:00Z"));
    expect((await rows("sample_1h", "rz-unit-0a0a01"))[0]).toMatchObject({ n: 13, max: 100 });
  });

  it("skips values that are only a quality (no number)", async () => {
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
      VALUES ('2026-11-25T10:01:00Z', 'rz-unit-0a0a02', 'ph', NULL, 'fault')`);
    await rollUp(t.db, new Date("2026-11-25T11:32:00Z"));
    expect(await rows("sample_5m", "rz-unit-0a0a02")).toHaveLength(0);
  });
});
