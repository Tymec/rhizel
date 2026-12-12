import type { Meta } from "@rhizel/protocol";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { node, system } from "../src/db/schema.js";
import { getSafetyOverview } from "../src/safety/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const a = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const summary = async () => (await getSafetyOverview(t.db, t.app.config)).summary;
const leakMeta = (id: string): Meta => ({
  v: 1,
  id,
  role: "rack",
  fw: "0.6.0",
  capabilities: ["safety_bus"],
  entities: [{ id: "leak_tray_1", kind: "binary_sensor", class: "leak" }],
});

describe("safety summary: in_use and water_nodes", () => {
  it("each case in turn, with the badge and emergency untouched", async () => {
    // Nothing yet: no push, so the badge is still a warning (unchanged), but there is nothing to watch.
    let s = await summary();
    expect(s).toMatchObject({ in_use: false, water_nodes: false, badge: "warn", emergency: false });

    // A soil pot holds no free water.
    const room = await a.room();
    await a.pot(room);
    expect(await summary()).toMatchObject({ in_use: false, water_nodes: false, badge: "warn" });

    // A tote of water is something to watch, with no node at all.
    const tote = await a.tote(room);
    s = await summary();
    expect(s).toMatchObject({ in_use: true, water_nodes: false, badge: "warn", emergency: false });
    await t.db.update(system).set({ status: "retired" }).where(eq(system.id, tote.id));
    expect(await summary()).toMatchObject({ in_use: false, water_nodes: false });

    // A node with no pump or leak sensor is in use, but moves no water.
    const plain = nodeId("unit", 0xa00001);
    await seedMeta(t, unitMeta(plain));
    expect(await summary()).toMatchObject({ in_use: true, water_nodes: false });

    // A leak sensor makes it a water node.
    const leak = nodeId("rack", 0xa00002);
    await seedMeta(t, leakMeta(leak));
    expect(await summary()).toMatchObject({ in_use: true, water_nodes: true });

    // Removed nodes are ignored.
    await t.db.update(node).set({ status: "removed" }).where(eq(node.id, leak));
    expect(await summary()).toMatchObject({ in_use: true, water_nodes: false });
    await t.db.update(node).set({ status: "removed" }).where(eq(node.id, plain));
    expect(await summary()).toMatchObject({ in_use: false, water_nodes: false });
  });
});
