import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations, dropAppSchema, migrationJournal } from "../src/db/migrate.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const TAG = "0030_upkeep_photos_aliases";
const file = readFileSync(new URL(`../drizzle/${TAG}.sql`, import.meta.url), "utf8");
const statements = file
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);

const ALIAS_TABLES = [
  "location",
  "area",
  "system",
  "vessel",
  "plant",
  "equipment",
  "rack",
  "node",
  "product",
  "seed_packet",
  "species",
  "seed_batch",
];
const WIDENED = [
  "equipment_kind_check",
  "maintenance_scope_type_check",
  "care_rule_scope_type_check",
  "task_scope_type_check",
  "product_use_target_type_check",
  "photo_owner_type_check",
];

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
const checkDef = async (name: string) =>
  (await rows(sql`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ${name}`))[0]?.def as
    | string
    | undefined;

describe("0030 upkeep, photos and aliases", () => {
  it("is in the journal", () => {
    expect(migrationJournal().some((m) => m.tag === TAG)).toBe(true);
  });

  it("adds aliases to all twelve tables with an empty default", async () => {
    // ext_device (0032) has aliases too; external-migration.test.ts checks it.
    const cols = await rows(
      sql`SELECT table_name, is_nullable, column_default, data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'aliases' AND table_name <> 'ext_device' ORDER BY table_name`,
    );
    expect(cols.map((c) => c.table_name)).toEqual([...ALIAS_TABLES].sort());
    for (const c of cols) {
      expect([c.table_name, c.is_nullable, c.data_type]).toEqual([c.table_name, "NO", "ARRAY"]);
      expect(c.column_default).toContain("'{}'");
    }
    const r = await room();
    const [row] = await rows(sql`SELECT aliases FROM location WHERE id = ${r}`);
    expect(row?.aliases).toEqual([]);
  });

  it("refuses an eleventh alias at the database", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `n${i}`);
    const eleven = [...ten, "n10"];
    const insert = (aliases: string[]) =>
      t.db.execute(
        sql`INSERT INTO location (name, aliases) VALUES ('Cap', ${sql.raw(`ARRAY['${aliases.join("','")}']`)})`,
      );
    expect(await pgCode(insert(eleven))).toBe("23514");
    expect(await pgCode(insert(ten))).toBeUndefined();
    for (const table of ALIAS_TABLES) expect(await checkDef(`${table}_aliases_cap`), table).toContain("<= 10");
  });

  it("widens the six checks and keeps manual_reading on care scopes", async () => {
    expect(await checkDef("equipment_kind_check")).toContain("'tool'");
    for (const name of [
      "maintenance_scope_type_check",
      "care_rule_scope_type_check",
      "task_scope_type_check",
      "product_use_target_type_check",
      "photo_owner_type_check",
    ])
      expect(await checkDef(name), name).toContain("'equipment'");
    const manual = await checkDef("manual_reading_scope_type_check");
    expect(manual).toContain("'plant'");
    expect(manual).not.toContain("'equipment'");
  });

  it("only drops and re-adds the six checks, nothing else destructive", () => {
    expect(file).not.toMatch(/\b(UPDATE|DELETE|TRUNCATE)\b/i);
    expect(file).not.toMatch(/DROP (COLUMN|TABLE|INDEX|TYPE|SCHEMA)/i);
    expect(file).not.toMatch(/\bRENAME\b/i);
    const drops = [...file.matchAll(/DROP CONSTRAINT "([^"]+)"/g)].map((m) => m[1]);
    expect([...drops].sort()).toEqual([...WIDENED].sort());
    const adds = [...file.matchAll(/ADD CONSTRAINT "([^"]+)" CHECK/g)].map((m) => m[1]);
    expect([...adds].sort()).toEqual([...WIDENED, ...ALIAS_TABLES.map((n) => `${n}_aliases_cap`)].sort());
    expect([...file.matchAll(/ADD COLUMN/g)]).toHaveLength(12);
    for (const line of file.split("\n").filter((l) => l.includes("ADD COLUMN")))
      expect(line).toMatch(/"aliases" text\[\] DEFAULT '\{\}'::text\[\] NOT NULL/);
  });

  it("leaves existing rows untouched on a populated database", async () => {
    const id = () => crypto.randomUUID();
    const [loc, sys, ves, plant, eq, prod, cont, maint, rule, tsk, pho, use] = Array.from({ length: 12 }, id) as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const latest = migrationJournal().findIndex((m) => m.tag === TAG);
    const rollback = new Error("rollback");
    let checked = false;
    // DDL is transactional: replay 0000..0029, fill them, apply 0030, look, then roll the whole thing back.
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, latest - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q);
        await run(sql`INSERT INTO species (id, source, data) VALUES ('sp', 'user', '{}'::jsonb)`);
        await run(sql`INSERT INTO location (id, name) VALUES (${loc}, 'Room')`);
        await run(
          sql`INSERT INTO system (id, location_id, type, name, status, layout) VALUES (${sys}, ${loc}, 'dwc', 'Tote', 'active', '{}'::jsonb)`,
        );
        await run(
          sql`INSERT INTO vessel (id, location_id, name, kind, medium) VALUES (${ves}, ${loc}, 'Tray', 'cube_tray', 'rockwool')`,
        );
        await run(
          sql`INSERT INTO plant (id, name, species_id, origin, acquired_at) VALUES (${plant}, 'Pepper', 'sp', 'bought', '2026-01-01')`,
        );
        await run(sql`INSERT INTO equipment (id, location_id, kind, name) VALUES (${eq}, ${loc}, 'light', 'Lamp')`);
        await run(
          sql`INSERT INTO maintenance (id, scope_type, scope_id, kind, time) VALUES (${maint}, 'system', ${sys}, 'top_up', now())`,
        );
        await run(
          sql`INSERT INTO care_rule (id, scope_type, scope_id, kind, every_days, source) VALUES (${rule}, 'system', ${sys}, 'top_up', 7, 'user')`,
        );
        await run(
          sql`INSERT INTO task (id, scope_type, scope_id, kind, due, source) VALUES (${tsk}, 'vessel', ${ves}, 'custom', '2026-02-01', 'one_off')`,
        );
        await run(
          sql`INSERT INTO photo (id, owner_type, owner_id, taken_at, file, thumb) VALUES (${pho}, 'plant', ${plant}, now(), 'a.jpg', 'a-t.jpg')`,
        );
        await run(sql`INSERT INTO product (id, name, product_role, unit) VALUES (${prod}, 'Feed', 'nutrient', 'ml')`);
        await run(
          sql`INSERT INTO product_container (id, product_id, size, opened_on) VALUES (${cont}, ${prod}, 500, '2026-01-01')`,
        );
        await run(
          sql`INSERT INTO product_use (id, product_id, container_id, amount, time, target_type, target_id, maintenance_id, context)
              VALUES (${use}, ${prod}, ${cont}, 5, now(), 'system', ${sys}, ${maint}, 'care')`,
        );

        for (const s of statements) await run(sql.raw(s));

        const one = async (table: string, key: string) => {
          const r = (await run(sql.raw(`SELECT * FROM "${table}" WHERE id = '${key}'`))) as unknown as Record<
            string,
            any
          >[];
          expect(r, table).toHaveLength(1);
          return r[0]!;
        };
        for (const [table, key] of [
          ["location", loc],
          ["system", sys],
          ["vessel", ves],
          ["plant", plant],
          ["equipment", eq],
          ["product", prod],
        ] as const)
          expect((await one(table, key)).aliases, table).toEqual([]);
        await one("maintenance", maint);
        await one("care_rule", rule);
        await one("task", tsk);
        await one("photo", pho);
        await one("product_use", use);
        expect((await one("species", "sp")).aliases).toEqual([]);
        checked = true;
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });

  it("accepts an equipment tool, an equipment rule, an equipment photo and an equipment use", async () => {
    const r = await room();
    const tool = crypto.randomUUID();
    await t.db.execute(
      sql`INSERT INTO equipment (id, location_id, kind, name, power) VALUES (${tool}, ${r}, 'tool', 'pH pen', 'none')`,
    );
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO care_rule (scope_type, scope_id, kind, every_days, source) VALUES ('equipment', ${tool}, 'clean', 30, 'user')`,
        ),
      ),
    ).toBeUndefined();
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO maintenance (scope_type, scope_id, kind, time) VALUES ('equipment', ${tool}, 'calibrate', now())`,
        ),
      ),
    ).toBeUndefined();
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO task (scope_type, scope_id, kind, due, source) VALUES ('equipment', ${tool}, 'check', '2026-03-01', 'one_off')`,
        ),
      ),
    ).toBeUndefined();
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO photo (owner_type, owner_id, taken_at, file, thumb) VALUES ('equipment', ${tool}, now(), 'x.jpg', 'x-t.jpg')`,
        ),
      ),
    ).toBeUndefined();
    const prod = crypto.randomUUID();
    const cont = crypto.randomUUID();
    await t.db.execute(
      sql`INSERT INTO product (id, name, product_role, unit) VALUES (${prod}, 'Wipes', 'sanitiser', 'pcs')`,
    );
    await t.db.execute(
      sql`INSERT INTO product_container (id, product_id, size, opened_on) VALUES (${cont}, ${prod}, 10, '2026-01-01')`,
    );
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO product_use (product_id, container_id, amount, time, target_type, target_id, context)
              VALUES (${prod}, ${cont}, 1, now(), 'equipment', ${tool}, 'care')`,
        ),
      ),
    ).toBeUndefined();
    // Readings are still only for systems, vessels and plants.
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO manual_reading (entry_id, scope_type, scope_id, time, metric, value)
              VALUES (${crypto.randomUUID()}, 'equipment', ${tool}, now(), 'ph', 6)`,
        ),
      ),
    ).toBe("23514");
  });
});
