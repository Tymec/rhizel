import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alert, notifyTarget, pushDevice, target, task } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room, tote } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(() => t?.close());

/** The data steps at the end of 0021: "alert" becomes Urgent, Warnings and Node health. */
const topicSteps = readFileSync(new URL("../drizzle/0021_sensors.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((s) =>
    s
      .split("\n")
      .filter((l) => !l.startsWith("--"))
      .join("\n")
      .trim(),
  )
  .filter((s) => /^UPDATE "?(push_device|notify_target)"?/.test(s));

const asSet = (v: unknown) => new Set(v as string[]);

describe("0021 sensors", () => {
  it("moves the old alert topic to the three new categories", async () => {
    expect(topicSteps).toHaveLength(2);
    const devices = await t.db
      .insert(pushDevice)
      .values(
        [["alert"], ["digest", "alert"], ["*"], ["digest"]].map((topics, i) => ({
          endpoint: `https://push.example.test/${i}`,
          p256dh: "k",
          auth: "a",
          topics,
        })),
      )
      .returning({ id: pushDevice.id });
    const targets = await t.db
      .insert(notifyTarget)
      .values([
        { name: "A", url: "ntfy://a", topics: ["alert"] },
        { name: "B", url: "ntfy://b", topics: ["digest", "alert"] },
      ])
      .returning({ id: notifyTarget.id });
    for (const s of topicSteps) await t.db.execute(sql.raw(s));

    const dev = await t.db.select().from(pushDevice);
    const byId = (id: string) => asSet(dev.find((d) => d.id === id)!.topics);
    expect(byId(devices[0]!.id)).toEqual(new Set(["urgent", "warnings", "node_health"]));
    expect(byId(devices[1]!.id)).toEqual(new Set(["digest", "urgent", "warnings", "node_health"]));
    expect(byId(devices[2]!.id)).toEqual(new Set(["*"]));
    expect(byId(devices[3]!.id)).toEqual(new Set(["digest"]));
    const tg = await t.db.select().from(notifyTarget);
    expect(asSet(tg.find((x) => x.id === targets[0]!.id)!.topics)).toEqual(
      new Set(["urgent", "warnings", "node_health"]),
    );
    expect(asSet(tg.find((x) => x.id === targets[1]!.id)!.topics)).toEqual(
      new Set(["digest", "urgent", "warnings", "node_health"]),
    );
  });

  it("new phones and services get everything but sensor tasks", async () => {
    const [d] = await t.db
      .insert(pushDevice)
      .values({ endpoint: "https://push.example.test/new", p256dh: "k", auth: "a" })
      .returning();
    expect(d!.topics).toEqual(["digest", "urgent", "warnings", "node_health"]);
    const [n] = await t.db.insert(notifyTarget).values({ name: "C", url: "ntfy://c" }).returning();
    expect(n!.topics).toEqual(["digest", "urgent", "warnings", "node_health"]);
  });

  it("keeps one open alert per scope, kind and metric", async () => {
    const row = { scopeType: "system", scopeId: "s-1", kind: "out_of_range", metric: "water_c", severity: "warning" };
    await t.db.insert(alert).values({ ...row, openedAt: new Date(), closedAt: new Date() });
    await t.db.insert(alert).values({ ...row, openedAt: new Date() });
    await expect(t.db.insert(alert).values({ ...row, openedAt: new Date() })).rejects.toThrow();
    // No metric: still one at a time.
    const offline = { scopeType: "node", scopeId: "rz-unit-1", kind: "node_offline", severity: "warning" };
    await t.db.insert(alert).values({ ...offline, openedAt: new Date() });
    await expect(t.db.insert(alert).values({ ...offline, openedAt: new Date() })).rejects.toThrow();
  });

  it("checks alert kinds, scopes and severities", async () => {
    const ok = { scopeType: "system", scopeId: "s-2", kind: "out_of_range", severity: "warning", openedAt: new Date() };
    await expect(t.db.insert(alert).values({ ...ok, kind: "bogus_kind" })).rejects.toThrow();
    await expect(t.db.insert(alert).values({ ...ok, scopeType: "plant" })).rejects.toThrow();
    await expect(t.db.insert(alert).values({ ...ok, severity: "info" })).rejects.toThrow();
  });

  it("keeps one target row per system and metric", async () => {
    const s = await tote(await room());
    await t.db.insert(target).values({ systemId: s.id, metric: "ph", min: 5.8, max: 6.2 });
    await expect(t.db.insert(target).values({ systemId: s.id, metric: "ph", min: 5.5 })).rejects.toThrow();
    await expect(t.db.insert(target).values({ systemId: s.id, metric: "level" })).rejects.toThrow();
  });

  it("records who closed a reading task", async () => {
    const s = await tote(await room());
    const row = { scopeType: "system", scopeId: s.id, kind: "ph_adjust", due: "2026-11-28", source: "reading" };
    await t.db.insert(task).values({ ...row, state: "done", closedBy: "sensor" });
    await expect(t.db.insert(task).values({ ...row, state: "done", closedBy: "robot" })).rejects.toThrow();
  });
});
