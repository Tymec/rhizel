import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listTasks } from "../src/care/tasks.js";
import { withoutTestSystems } from "../src/notify/digest.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
});
afterAll(async () => t?.close());

describe("test systems", () => {
  it("a system can be marked as test and back, and the change is logged", async () => {
    const sys = await h.tote(await h.room());
    expect((await h.ok("PATCH", `/api/systems/${sys.id}`, { is_test: true })).is_test).toBe(true);
    expect((await h.ok("PATCH", `/api/systems/${sys.id}`, { is_test: false })).is_test).toBe(false);
  });

  it("can't stop being a test system while a simulated node is attached", async () => {
    const sys = await h.tote(await h.room());
    await h.ok("PATCH", `/api/systems/${sys.id}`, { is_test: true });
    const nid = nodeId("unit", 0xc50000);
    await seedMeta(t, unitMeta(nid));
    await t.db.execute((await import("drizzle-orm")).sql`UPDATE node SET simulated = true WHERE id = ${nid}`);
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: sys.id });
    const res = await h.api("PATCH", `/api/systems/${sys.id}`, { is_test: false });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Detach the simulated node first");
  });

  it("their tasks stay out of the daily digest", async () => {
    const real = await h.tote(await h.room());
    const test = await h.tote(await h.room());
    await h.ok("PATCH", `/api/systems/${test.id}`, { is_test: true });
    for (const s of [real, test])
      await h.ok(
        "POST",
        "/api/care/rules",
        { scope_type: "system", scope_id: s.id, kind: "custom", every_days: 1, text: "Check" },
        201,
      );
    const tasks = await listTasks(t.db, t.app.config, { days: 30 });
    const kept = await withoutTestSystems(t.db, tasks);
    expect(kept.some((x) => x.scope.id === real.id)).toBe(true);
    expect(kept.some((x) => x.scope.id === test.id)).toBe(false);
  });

  it("tasks of plants in a test system stay out of the digest too", async () => {
    const test = await h.tote(await h.room());
    await h.ok("PATCH", `/api/systems/${test.id}`, { is_test: true });
    const p = await h.plant({ type: "site", id: test.sites[0]!.id }, { name: "Test basil" });
    await h.ok(
      "POST",
      "/api/care/rules",
      { scope_type: "plant", scope_id: p.id, kind: "custom", every_days: 1, text: "Mist" },
      201,
    );
    const tasks = await listTasks(t.db, t.app.config, { days: 30 });
    expect(tasks.some((x) => x.scope.id === p.id)).toBe(true);
    expect((await withoutTestSystems(t.db, tasks)).some((x) => x.scope.id === p.id)).toBe(false);
  });
});
