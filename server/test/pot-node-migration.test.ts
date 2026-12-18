import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations, dropAppSchema, migrationJournal } from "../src/db/migrate.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const TAG = "0031_pot_node";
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

const template = (over: Record<string, string> = {}) => {
  const v = {
    name: `T ${crypto.randomUUID().slice(0, 8)}`,
    pot_type: "kratky",
    button: "watered",
    report_s: "10800",
    ...over,
  };
  return t.db.execute(
    sql`INSERT INTO node_template (name, icon, pot_type, ports, trigger, button, report_s)
        VALUES (${v.name}, 'x', ${v.pot_type}, '{"a":"float","b":"none"}'::jsonb, '{"mode":"now"}'::jsonb,
                ${v.button}, ${Number(v.report_s)}) RETURNING id`,
  ) as unknown as Promise<{ id: string }[]>;
};

describe("0031 pot node", () => {
  it("is in the journal after 0030", () => {
    const tags = migrationJournal().map((m) => m.tag);
    expect(tags.indexOf(TAG)).toBe(tags.indexOf("0030_upkeep_photos_aliases") + 1);
  });

  it("creates node_template with its checks", async () => {
    expect(await pgCode(template())).toBeUndefined();
    expect(await pgCode(template({ pot_type: "dwc" }))).toBe("23514");
    expect(await pgCode(template({ button: "dance" }))).toBe("23514");
    expect(await pgCode(template({ report_s: "59" }))).toBe("23514");
    expect(await pgCode(template({ report_s: "86401" }))).toBe("23514");
    expect(await pgCode(template({ name: "" }))).toBe("23514");
    expect(await pgCode(template({ name: "x".repeat(41) }))).toBe("23514");
    await template({ name: "Basil pot" });
    expect(await pgCode(template({ name: "BASIL POT" }))).toBe("23505");
  });

  it("refuses a node with both template_key and template_id, and an unknown key or button", async () => {
    const [tpl] = await template();
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO node (id, role, power, template_key, template_id) VALUES ('rz-pot-0b0001', 'pot', 'battery', 'kratky', ${tpl!.id})`,
        ),
      ),
    ).toBe("23514");
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO node (id, role, power, template_key) VALUES ('rz-pot-0b0002', 'pot', 'battery', 'dwc')`,
        ),
      ),
    ).toBe("23514");
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO node (id, role, power, pot_button) VALUES ('rz-pot-0b0003', 'pot', 'battery', 'dance')`,
        ),
      ),
    ).toBe("23514");
    expect(
      await pgCode(
        t.db.execute(
          sql`INSERT INTO node (id, role, power, template_key, pot_button) VALUES ('rz-pot-0b0004', 'pot', 'battery', 'kratky', 'fed')`,
        ),
      ),
    ).toBeUndefined();
  });

  it("deleting a template sets node.template_id to null and keeps the node's own copy", async () => {
    const [tpl] = await template();
    await t.db.execute(
      sql`INSERT INTO node (id, role, power, template_id, pot_ports, pot_trigger, pot_button)
          VALUES ('rz-pot-0c0001', 'pot', 'battery', ${tpl!.id}, '{"a":"float","b":"water_temp"}'::jsonb,
                  '{"mode":"now"}'::jsonb, 'fed')`,
    );
    await t.db.execute(sql`DELETE FROM node_template WHERE id = ${tpl!.id}`);
    const [n] = await rows(sql`SELECT * FROM node WHERE id = 'rz-pot-0c0001'`);
    expect(n?.template_id).toBeNull();
    expect(n?.pot_ports).toEqual({ a: "float", b: "water_temp" });
    expect(n?.pot_trigger).toEqual({ mode: "now" });
    expect(n?.pot_button).toBe("fed");
  });

  it("refuses a second button_press with the same node and time, but allows two other events at one time", async () => {
    await t.db.execute(sql`INSERT INTO node (id, role, power) VALUES ('rz-pot-0d0001', 'pot', 'battery')`);
    const at = "2026-12-01T10:00:00Z";
    const ev = (type: string) =>
      t.db.execute(sql`INSERT INTO node_event (time, node_id, type) VALUES (${at}, 'rz-pot-0d0001', ${type})`);
    expect(await pgCode(ev("button_press"))).toBeUndefined();
    expect(await pgCode(ev("button_press"))).toBe("23505");
    expect(await pgCode(ev("online"))).toBeUndefined();
    expect(await pgCode(ev("online"))).toBeUndefined();
  });

  it("leaves rows untouched on a populated database and backfills pot nodes", async () => {
    const idx = migrationJournal().findIndex((m) => m.tag === TAG);
    const loc = crypto.randomUUID();
    const sys = crypto.randomUUID();
    const plant = crypto.randomUUID();
    const rollback = new Error("rollback");
    let checked = false;
    // DDL is transactional: replay 0000..0030, fill them, apply 0031, look, then roll the whole thing back.
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, idx - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q);
        const all = async (q: ReturnType<typeof sql>) => (await run(q)) as unknown as Record<string, any>[];
        await run(sql`INSERT INTO species (id, source, data) VALUES ('sp', 'user', '{}'::jsonb)`);
        await run(sql`INSERT INTO location (id, name) VALUES (${loc}, 'Room')`);
        await run(
          sql`INSERT INTO system (id, location_id, type, name, status, layout) VALUES (${sys}, ${loc}, 'soil_pot', 'Pot', 'active', '{}'::jsonb)`,
        );
        await run(
          sql`INSERT INTO plant (id, name, species_id, origin, acquired_at) VALUES (${plant}, 'Basil', 'sp', 'bought', '2026-01-01')`,
        );
        await run(sql`INSERT INTO node (id, role, power, report_s) VALUES
          ('rz-pot-0a0001', 'pot', 'battery', 3600),
          ('rz-pot-0a0002', 'pot', 'battery', NULL),
          ('rz-pot-0a0003', 'pot', 'battery', 1800),
          ('rz-pot-0a0004', 'pot', 'battery', 900),
          ('rz-unit-0a0005', 'unit', 'usb', NULL),
          ('rz-pot-0a0006', 'pot', 'battery', NULL),
          ('rz-pot-0a0007', 'pot', 'battery', NULL),
          ('rz-pot-0a0008', 'pot', 'battery', 30),
          ('rz-env-0a0009', 'env', 'battery', 1200)`);
        await run(sql`UPDATE node SET removed_at = now(), status = 'removed' WHERE id = 'rz-pot-0a0004'`);
        await run(sql`INSERT INTO node_config (node_id, rev, desired, desired_at) VALUES
          ('rz-pot-0a0001', 1, '{"intervals":{"report_s":7200}}'::jsonb, now()),
          ('rz-pot-0a0003', 1, '{"intervals":{}}'::jsonb, now()),
          ('rz-pot-0a0006', 1, '{"intervals":{"report_s":5}}'::jsonb, now()),
          ('rz-pot-0a0007', 1, '{"intervals":{"report_s":1e12}}'::jsonb, now()),
          ('rz-env-0a0009', 1, '{"intervals":{"report_s":7200}}'::jsonb, now())`);
        await run(sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES
          ('2026-12-01T10:00:00Z', 'rz-pot-0a0001', 'soil_moisture', 41),
          ('2026-12-01T10:00:00Z', 'rz-unit-0a0005', 'water_temp', 20.5)`);
        await run(
          sql`INSERT INTO node_event (time, node_id, type) VALUES ('2026-12-01T10:00:00Z', 'rz-pot-0a0001', 'online'), ('2026-12-01T10:00:00Z', 'rz-pot-0a0001', 'online')`,
        );
        // The same press delivered twice before the press de-duplication existed: one is kept, the first.
        await run(sql`INSERT INTO node_event (time, node_id, type, data) VALUES
          ('2026-12-01T11:00:00Z', 'rz-pot-0a0001', 'button_press', '{"n":1}'::jsonb),
          ('2026-12-01T11:00:00Z', 'rz-pot-0a0001', 'button_press', '{"n":2}'::jsonb),
          ('2026-12-01T11:00:00Z', 'rz-pot-0a0001', 'button_press', '{"n":3}'::jsonb),
          ('2026-12-01T12:00:00Z', 'rz-pot-0a0001', 'button_press', '{"n":4}'::jsonb)`);

        for (const s of statements) await run(sql.raw(s));

        const nodes = new Map(
          (
            await all(
              sql`SELECT id, report_s, pot_trigger, pot_ports, pot_button, template_key, template_id, last_attention FROM node`,
            )
          ).map((r) => [r.id as string, r]),
        );
        expect(nodes.size).toBe(9);
        expect(nodes.get("rz-pot-0a0001")).toMatchObject({ report_s: 7200, pot_trigger: { mode: "off" } });
        expect(nodes.get("rz-pot-0a0002")).toMatchObject({ report_s: 10800, pot_trigger: { mode: "off" } });
        // A desired config without a wake interval keeps the node's own.
        expect(nodes.get("rz-pot-0a0003")).toMatchObject({ report_s: 1800, pot_trigger: { mode: "off" } });
        // A wake interval out of range (desired or the node's own) is clamped to 60 s – 24 h.
        expect(nodes.get("rz-pot-0a0006")).toMatchObject({ report_s: 60, pot_trigger: { mode: "off" } });
        expect(nodes.get("rz-pot-0a0007")).toMatchObject({ report_s: 86400, pot_trigger: { mode: "off" } });
        expect(nodes.get("rz-pot-0a0008")).toMatchObject({ report_s: 60, pot_trigger: { mode: "off" } });
        // A battery node that isn't a pot node gets no pot settings and keeps its wake interval.
        expect(nodes.get("rz-env-0a0009")).toMatchObject({ report_s: 1200, pot_trigger: null });
        // Removed nodes are history: left as they were.
        expect(nodes.get("rz-pot-0a0004")).toMatchObject({ report_s: 900, pot_trigger: null });
        expect(nodes.get("rz-unit-0a0005")).toEqual({
          id: "rz-unit-0a0005",
          report_s: null,
          pot_trigger: null,
          pot_ports: null,
          pot_button: null,
          template_key: null,
          template_id: null,
          last_attention: null,
        });
        for (const id of ["rz-pot-0a0001", "rz-pot-0a0002"])
          expect(nodes.get(id)).toMatchObject({
            pot_ports: null,
            pot_button: null,
            template_key: null,
            template_id: null,
          });
        expect(await all(sql`SELECT dry_suggest_after FROM plant WHERE id = ${plant}`)).toEqual([
          { dry_suggest_after: null },
        ]);
        expect(await all(sql`SELECT count(*)::int AS n FROM sample`)).toEqual([{ n: 2 }]);
        expect(await all(sql`SELECT count(*)::int AS n FROM node_event WHERE type = 'online'`)).toEqual([{ n: 2 }]);
        expect(
          await all(sql`SELECT data->>'n' AS n FROM node_event WHERE type = 'button_press' ORDER BY time, data->>'n'`),
        ).toEqual([{ n: "1" }, { n: "4" }]);
        expect(await all(sql`SELECT count(*)::int AS n FROM system WHERE id = ${sys}`)).toEqual([{ n: 1 }]);
        expect(await all(sql`SELECT desired FROM node_config WHERE node_id = 'rz-pot-0a0001'`)).toEqual([
          { desired: { intervals: { report_s: 7200 } } },
        ]);
        checked = true;
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });

  it("is additive except the one backfill and the duplicate presses", () => {
    // "ON DELETE set null" in the foreign key is allowed; the only DELETE drops duplicate presses before the index.
    const deletes = statements.filter((s) => /^DELETE\b/i.test(s));
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatch(/^DELETE FROM "node_event" a USING "node_event" b WHERE a."type" = 'button_press'/);
    expect(file.replace(/ON DELETE set null/g, "").replace(deletes[0]!, "")).not.toMatch(
      /\b(DELETE|TRUNCATE|RENAME)\b/i,
    );
    expect(file).not.toMatch(/\bDROP\b/i);
    expect(file).not.toMatch(/ALTER COLUMN/i);
    // "ON UPDATE no action" in the foreign key is not a data change; count statements that are updates.
    expect(statements.filter((s) => /^UPDATE\b/i.test(s))).toHaveLength(1);
    expect(file).toMatch(/UPDATE "node" n SET/);
    for (const s of statements)
      expect(s, s).toMatch(
        /^(CREATE TABLE "node_template"|ALTER TABLE "(node|plant)" ADD (COLUMN|CONSTRAINT)|CREATE (UNIQUE )?INDEX|UPDATE "node"|DELETE FROM "node_event")/,
      );
    for (const line of file.split("\n").filter((l) => l.includes("ADD COLUMN")))
      expect(line, line).not.toMatch(/NOT NULL/);
  });
});
