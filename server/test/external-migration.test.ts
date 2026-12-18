import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations, dropAppSchema, migrationJournal } from "../src/db/migrate.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(() => t?.close());

const TAG = "0032_external_devices";
const file = readFileSync(new URL(`../drizzle/${TAG}.sql`, import.meta.url), "utf8");
const statements = file
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);

async function pgCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code;
  }
  return undefined;
}

const rows = async (q: ReturnType<typeof sql>) => (await t.db.execute(q)) as unknown as Record<string, any>[];

const device = (topic: string) =>
  t.db.execute(sql`INSERT INTO ext_device (name, topic) VALUES ('Plug', ${topic}) RETURNING id`) as unknown as Promise<
    { id: string }[]
  >;

const mapping = (deviceId: string, over: Record<string, unknown> = {}) => {
  const v = {
    path: "",
    metric: "air_c",
    target_type: "area" as string | null,
    target_id: crypto.randomUUID() as string | null,
    alert_min: null as number | null,
    alert_max: null as number | null,
    ...over,
  };
  return t.db.execute(
    sql`INSERT INTO ext_mapping (device_id, path, metric, target_type, target_id, alert_min, alert_max)
        VALUES (${deviceId}, ${v.path}, ${v.metric}, ${v.target_type}, ${v.target_id}, ${v.alert_min}, ${v.alert_max})`,
  );
};

describe("0032 external devices", () => {
  it("is in the journal after 0031", () => {
    const tags = migrationJournal().map((m) => m.tag);
    expect(tags.indexOf(TAG)).toBe(tags.indexOf("0031_pot_node") + 1);
  });

  it("refuses topics the app or the broker own, wildcards and odd starts", async () => {
    for (const bad of ["rhizel/x", "RHIZEL/x", "rhizel", "$SYS/broker", "/lead", "a/+/b", "a/#", ""]) {
      expect(await pgCode(device(bad)), bad).toBe("23514");
    }
    expect(await pgCode(device("x".repeat(201)))).toBe("23514");
    expect(await pgCode(device("rhizelx/ok"))).toBeUndefined();
    expect(await pgCode(device("zigbee2mqtt/plug-1"))).toBeUndefined();
    expect(await pgCode(device("zigbee2mqtt/plug-1"))).toBe("23505");
  });

  it("checks a mapping's metric, target pairing and limits", async () => {
    const [d] = await device(`tele/${crypto.randomUUID()}`);
    const id = d!.id;
    expect(await pgCode(mapping(id))).toBeUndefined();
    // The same path and metric twice.
    expect(await pgCode(mapping(id))).toBe("23505");
    expect(await pgCode(mapping(id, { metric: "watts" }))).toBe("23514"); // watts on an area
    expect(await pgCode(mapping(id, { metric: "probe_c", target_type: "plant" }))).toBe("23514");
    expect(await pgCode(mapping(id, { metric: "air_c", target_type: "equipment", path: "a" }))).toBe("23514");
    expect(await pgCode(mapping(id, { metric: "lux", alert_min: 1 }))).toBe("23514"); // lux has no limits
    expect(await pgCode(mapping(id, { metric: "on", target_type: "equipment", alert_max: 1 }))).toBe("23514");
    expect(await pgCode(mapping(id, { metric: "dance", path: "b" }))).toBe("23514");
    expect(await pgCode(mapping(id, { target_type: "room", path: "c" }))).toBe("23514");
    expect(await pgCode(mapping(id, { target_type: null, path: "d" }))).toBe("23514"); // id without a type
    expect(await pgCode(mapping(id, { target_id: null, path: "e" }))).toBe("23514"); // type without an id
    // Unassigned is fine, and so are limits on a limit metric.
    expect(await pgCode(mapping(id, { target_type: null, target_id: null, path: "f" }))).toBeUndefined();
    expect(
      await pgCode(mapping(id, { metric: "watts", target_type: "equipment", alert_max: 2000, path: "g" })),
    ).toBeUndefined();
    await t.db.execute(sql`DELETE FROM ext_device WHERE id = ${id}`);
    expect(await rows(sql`SELECT 1 FROM ext_mapping WHERE device_id = ${id}`)).toHaveLength(0);
  });

  it("checks broker login names and prefix counts", async () => {
    const login = (username: string, prefixes: string[]) =>
      t.db.execute(
        sql`INSERT INTO ext_login (name, username, prefixes) VALUES ('Bridge', ${username}, ${`{${prefixes.join(",")}}`}::text[])`,
      );
    expect(await pgCode(login("ext-bridge", ["zigbee2mqtt"]))).toBeUndefined();
    expect(await pgCode(login("ext-bridge", ["tele"]))).toBe("23505");
    expect(await pgCode(login("rhizel-server", ["tele"]))).toBe("23514");
    expect(await pgCode(login("ext-Upper", ["tele"]))).toBe("23514");
    expect(await pgCode(login("ext-none", []))).toBe("23514");
    expect(await pgCode(login("ext-many", ["a", "b", "c", "d", "e"]))).toBe("23514");
  });

  it("accepts alerts scoped to an external mapping", async () => {
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO alert (scope_type, scope_id, kind, metric, severity, opened_at)
              VALUES ('external', ${crypto.randomUUID()}, 'out_of_range', 'air_c', 'warning', now())`,
        ),
      ),
    ).toBeUndefined();
  });

  it("gives devices aliases with an empty default", async () => {
    const [c] = await rows(
      sql`SELECT is_nullable, column_default, data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'ext_device' AND column_name = 'aliases'`,
    );
    expect([c?.is_nullable, c?.data_type]).toEqual(["NO", "ARRAY"]);
    expect(c?.column_default).toContain("'{}'");
  });

  it("makes the sample tables hypertables with compression and retention", async () => {
    const hts = (
      await rows(
        sql`SELECT hypertable_name AS n FROM timescaledb_information.hypertables WHERE hypertable_name LIKE 'ext_%'`,
      )
    ).map((r) => r.n);
    expect(hts.sort()).toEqual(["ext_sample", "ext_sample_1h", "ext_sample_5m"]);
    const jobs = await rows(
      sql`SELECT hypertable_name AS n, proc_name AS p FROM timescaledb_information.jobs WHERE hypertable_name LIKE 'ext_%' ORDER BY 1, 2`,
    );
    expect(jobs.map((j) => `${j.n}:${j.p}`)).toEqual([
      "ext_sample:policy_compression",
      "ext_sample:policy_retention",
      "ext_sample_5m:policy_retention",
    ]);
  });

  it("leaves a populated database untouched", async () => {
    const idx = migrationJournal().findIndex((m) => m.tag === TAG);
    const rollback = new Error("rollback");
    let checked = false;
    // DDL is transactional: replay 0000..0031, fill them, apply 0032, look, then roll the whole thing back.
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, idx - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q);
        const all = async (q: ReturnType<typeof sql>) => (await run(q)) as unknown as Record<string, any>[];
        const loc = crypto.randomUUID();
        await run(sql`INSERT INTO location (id, name) VALUES (${loc}, 'Room')`);
        await run(sql`INSERT INTO node (id, role, power) VALUES ('rz-env-0c0001', 'env', 'battery')`);
        await run(
          sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES ('2026-12-01T10:00:00Z', 'rz-env-0c0001', 'air_temp', 21.5)`,
        );
        await run(sql`INSERT INTO alert (scope_type, scope_id, kind, metric, severity, opened_at)
                      VALUES ('node', 'rz-env-0c0001', 'node_offline', NULL, 'warning', now())`);

        for (const s of statements) await run(sql.raw(s));

        expect(await all(sql`SELECT value FROM sample WHERE node_id = 'rz-env-0c0001'`)).toEqual([{ value: 21.5 }]);
        expect(await all(sql`SELECT scope_type FROM alert`)).toEqual([{ scope_type: "node" }]);
        expect(await all(sql`SELECT name FROM location WHERE id = ${loc}`)).toEqual([{ name: "Room" }]);
        expect(await all(sql`SELECT count(*)::int AS n FROM ext_device`)).toEqual([{ n: 0 }]);
        checked = true;
        throw rollback;
      })
      .catch((e) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });
});
