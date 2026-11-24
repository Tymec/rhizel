import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentActor, USER, withActor } from "../src/activity/context.js";
import { changes, record } from "../src/activity/record.js";
import { activity } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t?.close();
});

const rows = () => t.db.select().from(activity);
const SYNC = { type: "system" as const, id: null, label: "Species sync" };

describe("record()", () => {
  it("needs an actor", async () => {
    await expect(t.db.transaction((tx) => record(tx, { action: "species.sync" }))).rejects.toThrow(
      "activity: no actor",
    );
  });

  it("writes one row as the current actor", async () => {
    const before = (await rows()).length;
    await withActor(SYNC, () => t.db.transaction((tx) => record(tx, { action: "species.sync", data: { added: 1 } })));
    const all = await rows();
    expect(all.length).toBe(before + 1);
    expect(all.at(-1)).toMatchObject({
      actorType: "system",
      actorLabel: "Species sync",
      action: "species.sync",
      data: { added: 1 },
    });
  });

  it("a nested actor overrides, then the outer one is back", async () => {
    const seen: string[] = [];
    await withActor(USER, async () => {
      seen.push(currentActor()!.type);
      await withActor({ type: "automation", id: null, label: "Reading check" }, async () => {
        seen.push(currentActor()!.type);
      });
      seen.push(currentActor()!.type);
    });
    expect(seen).toEqual(["user", "automation", "user"]);
  });

  it("a failed transaction leaves no entry", async () => {
    const before = (await rows()).length;
    await expect(
      withActor(USER, () =>
        t.db.transaction(async (tx) => {
          await record(tx, { action: "location.create" });
          throw new Error("boom");
        }),
      ),
    ).rejects.toThrow("boom");
    expect((await rows()).length).toBe(before);
  });

  it("rows can't be changed or removed", async () => {
    await withActor(SYNC, () => t.db.transaction((tx) => record(tx, { action: "species.sync" })));
    await expect(t.db.execute(sql`update activity set actor_label = 'x'`)).rejects.toThrow();
    await expect(t.db.execute(sql`delete from activity`)).rejects.toThrow();
  });
});

describe("changes()", () => {
  it("lists only changed fields", () => {
    expect(changes({ a: 1, b: 2 }, { a: 1, b: 3 }, ["a", "b"])).toEqual({ b: [2, 3] });
    expect(changes({ a: 1, b: [1] }, { a: 1, b: [1] }, ["a", "b"])).toBeNull();
  });
});
