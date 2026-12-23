import { randomUUID } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { todayIn } from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { createOneOffTask } from "../src/care/tasks.js";
import { careRule, envReading, maintenance, photo, productUse, task } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tool } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type Task = { id: string; scope: { id: string } };
const todayTasks = async (id: string) =>
  ((await ok("GET", "/api/tasks?days=365")) as Task[]).filter((x) => x.scope.id === id);
const rule = (id: string, kind = "clean") =>
  ok("POST", "/api/care/rules", { scope_type: "equipment", scope_id: id, kind, every_days: 30 }, 201);
const oneOff = (id: string, text = "Replace the cap") =>
  withActor(USER, () =>
    createOneOffTask(t.db, { scope_type: "equipment", scope_id: id, kind: "custom", text, due: todayIn("UTC") }),
  );
const log = (id: string, extra: object = {}) =>
  ok("POST", "/api/maintenance", { scope_type: "equipment", scope_id: id, kind: "clean", ...extra }, 201) as Promise<{
    id: string;
  }>;
const filePath = (name: string) => join(t.photoDir, name);
const exists = (name: string) =>
  access(filePath(name)).then(
    () => true,
    () => false,
  );
/** A photo row with real files on disk. */
async function addPhoto(id: string) {
  const key = randomUUID();
  await mkdir(t.photoDir, { recursive: true });
  await writeFile(filePath(`${key}.jpg`), "x");
  await writeFile(filePath(`${key}.thumb.jpg`), "x");
  await t.db.insert(photo).values({
    ownerType: "equipment",
    ownerId: id,
    takenAt: new Date(),
    file: `${key}.jpg`,
    thumb: `${key}.thumb.jpg`,
  });
  return key;
}
const addReading = (id: string) =>
  t.db.insert(envReading).values({ targetType: "equipment", targetId: id, metric: "probe_c", value: 24 });
const rows = async (id: string) => ({
  rules: (await t.db.select().from(careRule).where(eq(careRule.scopeId, id))).length,
  tasks: (await t.db.select().from(task).where(eq(task.scopeId, id))).length,
  logs: (await t.db.select().from(maintenance).where(eq(maintenance.scopeId, id))).length,
  photos: (await t.db.select().from(photo).where(eq(photo.ownerId, id))).length,
  readings: (await t.db.select().from(envReading).where(eq(envReading.targetId, id))).length,
  uses: (await t.db.select().from(productUse).where(eq(productUse.targetId, id))).length,
});

describe("equipment lifecycle with upkeep", () => {
  it("retiring equipment keeps its rules, logs and open tasks hidden from Today", async () => {
    const pen = await tool();
    await rule(pen.id);
    await oneOff(pen.id);
    await log(pen.id);
    expect(await todayTasks(pen.id)).not.toHaveLength(0);
    await ok("POST", `/api/equipment/${pen.id}/retire`);
    expect(await todayTasks(pen.id)).toHaveLength(0);
    expect(await rows(pen.id)).toMatchObject({ rules: 1, tasks: 1, logs: 1 });
  });

  it("retire then restore keeps rules and history", async () => {
    const pen = await tool();
    await rule(pen.id);
    await oneOff(pen.id);
    await log(pen.id);
    const before = await rows(pen.id);
    await ok("POST", `/api/equipment/${pen.id}/retire`);
    await ok("POST", `/api/equipment/${pen.id}/restore`);
    expect(await rows(pen.id)).toEqual(before);
    expect((await todayTasks(pen.id)).length).toBeGreaterThan(0);
  });

  it("deleting equipment removes its rules, open tasks, care log, readings and photos", async () => {
    const pen = await tool();
    await rule(pen.id);
    await oneOff(pen.id);
    await log(pen.id);
    await addReading(pen.id);
    await addPhoto(pen.id);
    expect(await rows(pen.id)).toMatchObject({ rules: 1, logs: 1, photos: 1, readings: 1 });
    await ok("DELETE", `/api/equipment/${pen.id}`);
    expect(await rows(pen.id)).toEqual({ rules: 0, tasks: 0, logs: 0, photos: 0, readings: 0, uses: 0 });
    expect((await api("GET", `/api/equipment/${pen.id}`)).statusCode).toBe(404);
  });

  it("deleting equipment removes the uses recorded on its care log", async () => {
    const pen = await tool();
    const p = (await ok(
      "POST",
      "/api/products",
      { name: `Cleaner ${randomUUID().slice(0, 6)}`, product_role: "sanitiser", unit: "ml", size: 500 },
      201,
    )) as { id: string };
    await log(pen.id, { uses: [{ product_id: p.id, amount: 5 }] });
    await ok("POST", "/api/uses", { target_type: "equipment", target_id: pen.id, product_id: p.id, amount: 2 }, 201);
    expect((await rows(pen.id)).uses).toBe(2);
    await ok("DELETE", `/api/equipment/${pen.id}`);
    expect((await rows(pen.id)).uses).toBe(0);
    // The product itself stays.
    expect((await api("GET", `/api/products/${p.id}`)).statusCode).toBe(200);
  });

  it("deleting equipment removes photo files from disk after the transaction commits", async () => {
    const pen = await tool();
    const key = await addPhoto(pen.id);
    expect(await exists(`${key}.jpg`)).toBe(true);
    await ok("DELETE", `/api/equipment/${pen.id}`);
    expect(await exists(`${key}.jpg`)).toBe(false);
    expect(await exists(`${key}.thumb.jpg`)).toBe(false);
  });

  it("deleting equipment leaves other equipment's rules and photos alone", async () => {
    const r = await room();
    const a = await tool(r);
    const b = await tool(r, { name: "EC meter" });
    await rule(a.id);
    await rule(b.id);
    await log(b.id);
    await addReading(b.id);
    const key = await addPhoto(b.id);
    await ok("DELETE", `/api/equipment/${a.id}`);
    expect(await rows(b.id)).toMatchObject({ rules: 1, logs: 1, photos: 1, readings: 1 });
    expect(await exists(`${key}.jpg`)).toBe(true);
    expect(
      (
        await t.db
          .select()
          .from(careRule)
          .where(and(eq(careRule.scopeType, "equipment"), eq(careRule.scopeId, b.id)))
      ).length,
    ).toBe(1);
  });

  it("equipment detail reports delete_counts for rules, open tasks, logs, readings and photos", async () => {
    const pen = await tool();
    expect((await ok("GET", `/api/equipment/${pen.id}`)).delete_counts).toEqual({
      rules: 0,
      open_tasks: 0,
      logs: 0,
      readings: 0,
      photos: 0,
      stills: 0,
    });
    await rule(pen.id);
    await rule(pen.id, "check");
    await oneOff(pen.id);
    await log(pen.id);
    await log(pen.id);
    await log(pen.id);
    await addReading(pen.id);
    await addPhoto(pen.id);
    await addPhoto(pen.id);
    const done = await oneOff(pen.id, "Done soon");
    await ok("POST", `/api/tasks/${done.id}/skip`, undefined, 204);
    const counts = (await ok("GET", `/api/equipment/${pen.id}`)).delete_counts;
    // Two rules each scheduled a task of their own: only open ones count, and the skipped one does not.
    expect(counts).toMatchObject({ rules: 2, logs: 3, readings: 1, photos: 2 });
    const open = (
      await t.db
        .select()
        .from(task)
        .where(and(eq(task.scopeId, pen.id), eq(task.state, "open")))
    ).length;
    expect(counts.open_tasks).toBe(open);
    expect(open).toBeGreaterThanOrEqual(1);
  });

  it("deleting a missing equipment id returns 404 and removes nothing", async () => {
    const pen = await tool();
    await rule(pen.id);
    const res = await api("DELETE", `/api/equipment/${randomUUID()}`);
    expect(res.statusCode).toBe(404);
    expect((await rows(pen.id)).rules).toBe(1);
  });
});
