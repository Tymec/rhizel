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

const TAG = "0038_photo_node_product";
const statements = readFileSync(new URL(`../drizzle/${TAG}.sql`, import.meta.url), "utf8")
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

describe("0038 photos of nodes and products", () => {
  it("keeps existing photos, takes node and product ids, and still guards plant photos", async () => {
    const [loc, plant, pho, eq, eqPho] = Array.from({ length: 5 }, () => crypto.randomUUID()) as [
      string,
      string,
      string,
      string,
      string,
    ];
    const latest = migrationJournal().findIndex((m) => m.tag === TAG);
    expect(latest).toBeGreaterThan(0);
    const rollback = new Error("rollback");
    let checked = false;
    // DDL is transactional: replay up to 0037, fill it, apply 0038, look, then roll the whole thing back.
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, latest - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q);
        await run(sql`INSERT INTO species (id, source, data) VALUES ('sp', 'user', '{}'::jsonb)`);
        await run(sql`INSERT INTO location (id, name) VALUES (${loc}, 'Room')`);
        await run(
          sql`INSERT INTO plant (id, name, species_id, origin, acquired_at) VALUES (${plant}, 'Pepper', 'sp', 'bought', '2026-01-01')`,
        );
        const insert = (id: string, type: string, owner: string) =>
          run(
            sql`INSERT INTO photo (id, owner_type, owner_id, taken_at, file, thumb) VALUES (${id}, ${type}, ${owner}, now(), 'a.jpg', 'a-t.jpg')`,
          );
        await insert(pho, "plant", plant);
        await insert(eqPho, "equipment", eq);

        for (const s of statements) await run(sql.raw(s));

        const rows = (await run(sql`SELECT id, owner_id FROM photo ORDER BY owner_type`)) as unknown as {
          id: string;
          owner_id: string;
        }[];
        expect(rows.map((r) => [r.id, r.owner_id])).toEqual([
          [eqPho, eq],
          [pho, plant],
        ]);
        await insert(crypto.randomUUID(), "node", "rz-unit-a1b2c3");
        await insert(crypto.randomUUID(), "product", crypto.randomUUID());
        // A savepoint each, so the refused insert doesn't end the transaction.
        const gone = await pgCode(
          tx.transaction((sp) =>
            sp.execute(
              sql`INSERT INTO photo (owner_type, owner_id, taken_at, file, thumb) VALUES ('plant', ${crypto.randomUUID()}, now(), 'b.jpg', 'b-t.jpg')`,
            ),
          ),
        );
        expect(gone).toBe("23503");
        checked = true;
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });
});
