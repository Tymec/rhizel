import { randomUUID } from "node:crypto";
import type { EquipmentDetail, EquipmentView } from "@rhizel/shared";
import { addDays, todayIn } from "@rhizel/shared";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { createOneOffTask } from "../src/care/tasks.js";
import * as schema from "../src/db/schema.js";
import { photo } from "../src/db/schema.js";
import { listEquipment } from "../src/gear/equipment.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, room, tool } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const today = todayIn("UTC");
const rule = (id: string, kind = "calibrate", every_days: number | null = 14) =>
  ok("POST", "/api/care/rules", { scope_type: "equipment", scope_id: id, kind, every_days }, 201);
const log = (id: string, kind = "calibrate", extra: object = {}) =>
  ok("POST", "/api/maintenance", { scope_type: "equipment", scope_id: id, kind, ...extra }, 201);
const view = (id: string) => ok("GET", `/api/equipment/${id}`) as Promise<EquipmentDetail>;
const addPhoto = (id: string, takenAt: Date) =>
  t.db
    .insert(photo)
    .values({
      ownerType: "equipment",
      ownerId: id,
      takenAt,
      file: `${randomUUID()}.jpg`,
      thumb: `${randomUUID()}.t.jpg`,
    })
    .returning({ id: photo.id })
    .then((r) => r[0]!.id);

describe("equipment view upkeep", () => {
  it("equipment view upkeep is null when it has no rules and no log", async () => {
    const e = await tool();
    expect((await view(e.id)).upkeep).toBeNull();
  });

  it("equipment view upkeep lists rules, next_due and last log", async () => {
    const e = await tool(undefined, { name: "EC meter" });
    await rule(e.id, "calibrate", 14);
    await log(e.id, "calibrate");
    const up = (await view(e.id)).upkeep!;
    expect(up.rules.map((r) => r.kind)).toEqual(["calibrate"]);
    expect(up.next_due).toBe(addDays(today, 14));
    expect(up.last?.kind).toBe("calibrate");
    expect(up.last?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("a log without a rule gives upkeep with no due day", async () => {
    const e = await tool();
    await log(e.id, "clean");
    const up = (await view(e.id)).upkeep!;
    expect(up.rules).toEqual([]);
    expect(up.next_due).toBeNull();
    expect(up.last?.kind).toBe("clean");
  });

  it("an open one-off task counts for next_due", async () => {
    const e = await tool();
    await rule(e.id, "clean", 30);
    const soon = addDays(today, 3);
    await withActor(USER, () =>
      createOneOffTask(t.db, { scope_type: "equipment", scope_id: e.id, kind: "custom", text: "Cap", due: soon }),
    );
    expect((await view(e.id)).upkeep!.next_due).toBe(soon);
  });

  it("a retired tool still shows its rules but no next_due", async () => {
    const e = await tool();
    await rule(e.id, "clean", 30);
    expect((await view(e.id)).upkeep!.next_due).not.toBeNull();
    await ok("POST", `/api/equipment/${e.id}/retire`);
    const up = (await view(e.id)).upkeep!;
    expect(up.rules).toHaveLength(1);
    expect(up.next_due).toBeNull();
  });

  it("equipment views build upkeep in a constant number of queries for twenty items", async () => {
    const loc = await room();
    const count = async () => {
      let n = 0;
      const db = drizzle((t.db as unknown as { $client: Sql }).$client, {
        schema,
        logger: { logQuery: () => void n++ },
      });
      await listEquipment(db, { location_id: loc });
      return n;
    };
    for (let i = 0; i < 2; i++) {
      const e = await tool(loc, { name: `Pen ${i}` });
      await rule(e.id, "clean", 30);
      await log(e.id, "clean");
    }
    const few = await count();
    for (let i = 2; i < 20; i++) {
      const e = await tool(loc, { name: `Pen ${i}` });
      await rule(e.id, "clean", 30);
      await log(e.id, "clean");
      await addPhoto(e.id, new Date());
    }
    expect(((await ok("GET", `/api/equipment?location_id=${loc}`)) as EquipmentView[]).length).toBe(20);
    expect(await count()).toBe(few);
  });
});

describe("equipment photo thumb and detail", () => {
  it("equipment view photo_thumb is the newest photo or null", async () => {
    const e = await tool();
    expect((await view(e.id)).photo_thumb).toBeNull();
    await addPhoto(e.id, new Date("2026-01-01T10:00:00Z"));
    const newest = await addPhoto(e.id, new Date("2026-03-01T10:00:00Z"));
    await addPhoto(e.id, new Date("2026-02-01T10:00:00Z"));
    const list = (await ok("GET", `/api/equipment?location_id=${(await view(e.id)).location_id}`)) as EquipmentView[];
    expect(list.find((x) => x.id === e.id)?.photo_thumb).toBe(`/api/photos/${newest}/thumb`);
  });

  it("equipment detail adds recent_log and photos", async () => {
    const e = await tool();
    await log(e.id, "clean", { note: "Rinsed" });
    await log(e.id, "check");
    const shot = await addPhoto(e.id, new Date());
    const d = await view(e.id);
    expect(d.recent_log).toHaveLength(2);
    expect(d.recent_log![0]!.time >= d.recent_log![1]!.time).toBe(true);
    // A photo taken the same day as a log entry rides with it.
    expect(d.recent_log![0]!.photos.map((p) => p.id)).toEqual([shot]);
    expect(d.photos?.map((p) => p.id)).toEqual([shot]);
    expect(d.photos![0]!.thumb_url).toBe(`/api/photos/${shot}/thumb`);
  });

  it("recent_log keeps the newest ten entries", async () => {
    const e = await tool();
    for (let i = 0; i < 12; i++) await log(e.id, "check", { at: new Date(Date.now() - i * 86_400_000).toISOString() });
    expect((await view(e.id)).recent_log).toHaveLength(10);
  });
});
