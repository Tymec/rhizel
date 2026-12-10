import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { node } from "../src/db/schema.js";
import { type BusEvent, EventBus } from "../src/events/bus.js";
import { type SampleRow, SampleWriter } from "../src/ingest/writer.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
  await t.db.insert(node).values([
    { id: "rz-bus-1", role: "unit" },
    { id: "rz-bus-3", role: "unit" },
    { id: "rz-bus-4", role: "unit" },
  ]);
});
afterAll(() => t?.close());

const ev = (n: string): BusEvent => ({ type: "node", nodeId: n, conn: "online", at: new Date() });

describe("event bus", () => {
  it("a throwing listener doesn't stop the next one, and is reported", () => {
    const errors: unknown[] = [];
    const bus = new EventBus((err) => errors.push(err));
    const got: string[] = [];
    bus.on(() => {
      throw new Error("boom");
    });
    bus.on((e) => got.push(e.type));
    expect(() => bus.emit(ev("a"))).not.toThrow();
    expect(got).toEqual(["node"]);
    expect(errors).toHaveLength(1);
  });

  it("unsubscribes", () => {
    const bus = new EventBus();
    let n = 0;
    const off = bus.on(() => n++);
    bus.emit(ev("a"));
    off();
    bus.emit(ev("a"));
    expect(n).toBe(1);
    expect(bus.size()).toBe(0);
  });
});

describe("sample writer", () => {
  it("reports rows once they are in the database", async () => {
    const seen: { rows: SampleRow[]; stored: number }[] = [];
    let check: Promise<void> = Promise.resolve();
    const w = new SampleWriter(t.db, {
      flushMs: 60_000,
      onWritten: (rows) => {
        check = (async () => {
          const r = (await t.db.execute(
            sql`SELECT count(*)::int AS n FROM sample WHERE node_id = 'rz-bus-1'`,
          )) as unknown as { n: number }[];
          seen.push({ rows, stored: r[0]!.n });
        })();
      },
    });
    w.add({ time: new Date(), nodeId: "rz-bus-1", entityId: "ph", value: 6.1, quality: "ok" });
    await w.flush();
    await check;
    expect(seen).toHaveLength(1);
    expect(seen[0]!.rows[0]).toMatchObject({ nodeId: "rz-bus-1", value: 6.1 });
    expect(seen[0]!.stored).toBe(1);
    await w.close();
  });

  const stored = async (nodeId: string) =>
    (
      (await t.db.execute(sql`SELECT count(*)::int AS n FROM sample WHERE node_id = ${nodeId}`)) as unknown as {
        n: number;
      }[]
    )[0]!.n;

  it("drops a value whose node was deleted before it was written (a removed simulator)", async () => {
    const written: SampleRow[] = [];
    const w = new SampleWriter(t.db, { flushMs: 60_000, onWritten: (rows) => written.push(...rows) });
    w.add({ time: new Date(), nodeId: "rz-bus-3", entityId: "ph", value: 6.1, quality: "ok" });
    w.add({ time: new Date(), nodeId: "rz-bus-4", entityId: "ph", value: 6.2, quality: "ok" });
    await t.db.delete(node).where(eq(node.id, "rz-bus-3"));
    await w.flush();
    expect(await stored("rz-bus-3")).toBe(0);
    expect(await stored("rz-bus-4")).toBe(1);
    expect(written.map((r) => r.nodeId)).toEqual(["rz-bus-4"]);
    await w.close();
  });

  it("a write racing a node's removal waits for it, so nothing is left behind", async () => {
    await t.db.insert(node).values({ id: "rz-bus-5", role: "unit" });
    const w = new SampleWriter(t.db, { flushMs: 60_000 });
    let flushed: Promise<void> = Promise.resolve();
    await t.db.transaction(async (tx) => {
      // The removal holds the node first (as removeSim does), then the writer flushes while it is still open.
      await tx.select({ id: node.id }).from(node).where(eq(node.id, "rz-bus-5")).for("update");
      await tx.execute(sql`DELETE FROM sample WHERE node_id = 'rz-bus-5'`);
      w.add({ time: new Date(), nodeId: "rz-bus-5", entityId: "ph", value: 6.1, quality: "ok" });
      flushed = w.flush();
      await new Promise((r) => setTimeout(r, 200));
      await tx.delete(node).where(eq(node.id, "rz-bus-5"));
    });
    await flushed;
    expect(await stored("rz-bus-5")).toBe(0);
    await w.close();
  });

  it("a write and a restore's wipe (sample, then node) don't deadlock", async () => {
    const errors: unknown[] = [];
    const w = new SampleWriter(t.db, { flushMs: 60_000, onError: (err) => errors.push(err) });
    const undo = new Error("roll back");
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    // Keeps the write waiting at the node table until the wipe has started.
    const blocker = t.db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE node IN EXCLUSIVE MODE`);
      held();
      await released;
    });
    await holding;
    const before = await stored("rz-bus-1");
    w.add({ time: new Date(), nodeId: "rz-bus-1", entityId: "ec", value: 1.2, quality: "ok" });
    const flushed = w.flush();
    await new Promise((r) => setTimeout(r, 200));
    const wipe = t.db
      .transaction(async (tx) => {
        await tx.execute(
          sql`TRUNCATE binding, entity, node_config, node_event, sample, sample_5m, sample_1h, node, alert CASCADE`,
        );
        throw undo;
      })
      .catch((err: unknown) => err);
    await new Promise((r) => setTimeout(r, 200));
    release();
    await blocker;
    // Neither is picked as a deadlock victim: the wipe runs to its end (undone here), then the write goes in.
    expect(await wipe).toBe(undo);
    await flushed;
    expect(errors).toEqual([]);
    expect(await stored("rz-bus-1")).toBe(before + 1);
    await w.close();
  });

  it("reports nothing when the write fails", async () => {
    const failing = {
      transaction: () => Promise.reject(new Error("down")),
    };
    let called = false;
    const w = new SampleWriter(failing as unknown as Db, {
      flushMs: 60_000,
      onWritten: () => (called = true),
      onError: () => {},
    });
    w.add({ time: new Date(), nodeId: "rz-bus-2", entityId: "ph", value: 6.1, quality: "ok" });
    await w.flush();
    expect(called).toBe(false);
    w.add = () => {};
    await w.close().catch(() => {});
  });
});
