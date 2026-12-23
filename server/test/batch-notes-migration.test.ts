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

const TAG = "0039_batch_notes";
const statements = readFileSync(new URL(`../drizzle/${TAG}.sql`, import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);

describe("0039 notes on a seed batch", () => {
  it("keeps the notes there are, and then wants exactly one owner", async () => {
    const latest = migrationJournal().findIndex((m) => m.tag === TAG);
    expect(latest).toBeGreaterThan(0);
    const rollback = new Error("rollback");
    let checked = false;
    // DDL is transactional: replay what came before, fill it, apply 0039, look, then roll the whole thing back.
    await t.db
      .transaction(async (tx) => {
        await dropAppSchema(tx);
        await applyMigrations(tx, 0, latest - 1);
        const run = (q: ReturnType<typeof sql>) => tx.execute(q) as unknown as Promise<Record<string, any>[]>;
        await run(sql`INSERT INTO species (id, source, data) VALUES ('sp', 'user', '{}'::jsonb)`);
        const [p] = await run(sql`INSERT INTO plant (id, species_id, name, origin, acquired_at)
          VALUES (gen_random_uuid(), 'sp', 'Mint', 'seed', now()) RETURNING id`);
        await run(sql`INSERT INTO journal_entry (id, plant_id, time, text)
          VALUES (gen_random_uuid(), ${p!.id}, now(), 'Old note')`);

        for (const s of statements) await tx.execute(sql.raw(s));

        expect(await run(sql`SELECT plant_id, batch_id, text FROM journal_entry`)).toEqual([
          { plant_id: p!.id, batch_id: null, text: "Old note" },
        ]);
        const refused = async (q: ReturnType<typeof sql>) => {
          try {
            await tx.transaction(async (sp) => void (await sp.execute(q)));
          } catch (e) {
            const err = e as { code?: string; cause?: { code?: string } };
            return err.cause?.code ?? err.code;
          }
          return undefined;
        };
        // Neither owner, and an owner that doesn't exist.
        expect(
          await refused(sql`INSERT INTO journal_entry (id, time, text) VALUES (gen_random_uuid(), now(), 'x')`),
        ).toBe("23514");
        expect(
          await refused(sql`INSERT INTO journal_entry (id, batch_id, time, text)
            VALUES (gen_random_uuid(), gen_random_uuid(), now(), 'x')`),
        ).toBe("23503");
        // Both owners at once (the check comes before the missing batch).
        expect(
          await refused(sql`INSERT INTO journal_entry (id, plant_id, batch_id, time, text)
            VALUES (gen_random_uuid(), ${p!.id}, gen_random_uuid(), now(), 'x')`),
        ).toBe("23514");
        checked = true;
        throw rollback;
      })
      .catch((e: unknown) => {
        if (e !== rollback) throw e;
      });
    expect(checked).toBe(true);
  });
});
