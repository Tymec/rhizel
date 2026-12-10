import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationJournal } from "../src/db/migrate.js";
import { healthIssue, plant as plantTable } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room, vessel, plant } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

const statements = () => {
  const tag = migrationJournal().findIndex((e) => e.tag.endsWith("_resolve_ended_plant_issues"));
  const folder = fileURLToPath(new URL("../drizzle", import.meta.url));
  return readMigrationFiles({ migrationsFolder: folder })[tag]!.sql;
};
const migrate = async () => {
  for (const s of statements()) if (s.trim()) await t.db.execute(s);
};

describe("migration: resolve the open issues of ended plants", () => {
  it("resolves them at the end (never before the start), once, and leaves the rest alone", async () => {
    const tray = await vessel(await room());
    const alive = await plant({ type: "vessel", id: tray.id }, { name: "Alive" });
    const gone = await plant({ type: "vessel", id: tray.id }, { name: "Gone" });
    // As an older Rhizel left it: ended, its issues still open.
    await t.db
      .update(plantTable)
      .set({ status: "dead", endedAt: new Date("2026-07-03T08:00:00Z") })
      .where(eq(plantTable.id, gone.id));
    const issue = (plantId: string, name: string, start: string, o: { resolved?: string; note?: string } = {}) => ({
      plantId,
      name,
      kind: "pest",
      severity: "low",
      startedAt: new Date(start),
      resolvedAt: o.resolved ? new Date(o.resolved) : null,
      note: o.note ?? null,
    });
    await t.db
      .insert(healthIssue)
      .values([
        issue(gone.id, "before", "2026-06-01T08:00:00Z", { note: "Under the leaves" }),
        issue(gone.id, "after", "2026-07-05T08:00:00Z"),
        issue(gone.id, "done", "2026-05-01T08:00:00Z", { resolved: "2026-05-02T08:00:00Z" }),
        issue(alive.id, "living", "2026-06-01T08:00:00Z"),
      ]);

    const state = async () =>
      Object.fromEntries(
        (await t.db.select().from(healthIssue)).map((i) => [i.name, [i.resolvedAt?.toISOString() ?? null, i.note]]),
      );
    const expected = {
      before: ["2026-07-03T08:00:00.000Z", "Under the leaves\nplant ended"],
      after: ["2026-07-05T08:00:00.000Z", "plant ended"],
      done: ["2026-05-02T08:00:00.000Z", null],
      living: [null, null],
    };
    await migrate();
    expect(await state()).toEqual(expected);
    await migrate();
    expect(await state()).toEqual(expected);
  });
});
