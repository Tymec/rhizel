import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withActor } from "../src/activity/context.js";
import { completeTask, createOneOffTask } from "../src/care/tasks.js";
import { maintenance } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const h = careApi(() => t);
let sys: { id: string };
const CLAUDE = { type: "assistant" as const, id: null, label: "Claude" };
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  sys = await h.tote(await h.room());
  await h.ok("PATCH", "/api/settings", { timezone: "UTC" });
});
afterAll(() => t?.close());

const rule = async (kind = "custom", text: string | undefined = `Check tubing ${randomUUID().slice(0, 4)}`) =>
  h.ok("POST", "/api/care/rules", { scope_type: "system", scope_id: sys.id, kind, every_days: 3, text }, 201);
const logs = async () => (await t.db.select({ n: sql<number>`count(*)::int` }).from(maintenance))[0]!.n;
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

describe("a task done since the phone saw it", () => {
  it("isn't done again: 409 says who and when, nothing is written", async () => {
    const r = await rule("custom", "Check tubing");
    const seen = new Date(Date.now() - 60_000).toISOString();
    await withActor(CLAUDE, () => completeTask(t.db, t.app.config, `rule:${r.id}`, {}));
    const before = await logs();
    const res = await h.api("POST", `/api/tasks/rule:${r.id}/done`, { seen_at: seen });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe(`Check tubing was already done by Claude at ${hhmm(new Date())}.`);
    expect(await logs()).toBe(before);
  });

  it("a log made before the phone saw it doesn't count", async () => {
    const r = await rule();
    await withActor(CLAUDE, () => completeTask(t.db, t.app.config, `rule:${r.id}`, {}));
    const seen = new Date(Date.now() + 1000).toISOString();
    expect((await h.api("POST", `/api/tasks/rule:${r.id}/done`, { seen_at: seen })).statusCode).toBe(201);
  });

  it("a plain care log of that kind counts as done, and says you when it was you", async () => {
    const r = await rule("flush", undefined);
    const seen = new Date(Date.now() - 60_000).toISOString();
    await h.ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "flush" }, 201);
    const res = await h.api("POST", `/api/tasks/rule:${r.id}/snooze`, { days: 1, seen_at: seen });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/^Flush was already done by you at \d\d:\d\d\.$/);
  });

  it("skip is refused the same way", async () => {
    const r = await rule();
    const seen = new Date(Date.now() - 60_000).toISOString();
    await withActor(CLAUDE, () => completeTask(t.db, t.app.config, `rule:${r.id}`, {}));
    expect((await h.api("POST", `/api/tasks/rule:${r.id}/skip`, { seen_at: seen })).statusCode).toBe(409);
  });

  it("a one-off already done says who did it", async () => {
    const task = await withActor(CLAUDE, () =>
      createOneOffTask(t.db, {
        scope_type: "system",
        scope_id: sys.id,
        kind: "check",
        due: "2026-11-25",
        text: "Look at roots",
      }),
    );
    const seen = new Date(Date.now() - 60_000).toISOString();
    await withActor(CLAUDE, () => completeTask(t.db, t.app.config, task.id, {}));
    const res = await h.api("POST", `/api/tasks/${task.id}/done`, { seen_at: seen });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/^Look at roots was already done by Claude at \d\d:\d\d\.$/);
  });

  it("without seen_at it works as before", async () => {
    const r = await rule();
    await withActor(CLAUDE, () => completeTask(t.db, t.app.config, `rule:${r.id}`, {}));
    expect((await h.api("POST", `/api/tasks/rule:${r.id}/done`, {})).statusCode).toBe(201);
  });
});
