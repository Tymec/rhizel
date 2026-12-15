import { randomUUID } from "node:crypto";
import { isQueuedRoute } from "@rhizel/shared";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, maintenance } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tool } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const entries = async (equipmentId: string) =>
  (await ok("GET", `/api/activity?target_type=equipment&target_id=${equipmentId}&limit=50`)).entries as {
    action: string;
    place_id: string | null;
    target: { type: string; id: string; label: string };
    data: Record<string, unknown>;
  }[];

async function upload(ownerId: string) {
  const boundary = `----rhizel${Math.random().toString(16).slice(2)}`;
  const fields = { owner_type: "equipment", owner_id: ownerId };
  const parts: Buffer[] = Object.entries(fields).map(([k, v]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
  );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3a7" } })
      .jpeg()
      .toBuffer(),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return t.app.inject({
    method: "POST",
    url: "/api/photos",
    headers: { cookie: t.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(parts),
  });
}

describe("activity for tool upkeep", () => {
  it("an equipment care rule, log and task are recorded in Activity with the equipment's room", async () => {
    const r = await room("Bench room");
    const pen = await tool(r);
    const rule = await ok(
      "POST",
      "/api/care/rules",
      { scope_type: "equipment", scope_id: pen.id, kind: "clean", every_days: 14 },
      201,
    );
    await ok("PATCH", `/api/care/rules/${rule.id}`, { every_days: 21 });
    const logged = await ok(
      "POST",
      "/api/maintenance",
      { scope_type: "equipment", scope_id: pen.id, kind: "check" },
      201,
    );
    const due = await ok("GET", "/api/tasks?days=60");
    const mine = due.find((x: { scope: { id: string } }) => x.scope.id === pen.id);
    expect(mine).toBeTruthy();
    await ok("POST", `/api/tasks/${mine.id}/skip`, {}, 204);
    await ok("DELETE", `/api/maintenance/${logged.id}`, undefined, 204);
    await ok("DELETE", `/api/care/rules/${rule.id}`, undefined, 204);
    const list = await entries(pen.id);
    const actions = list.map((e) => e.action);
    for (const a of ["rule.create", "rule.update", "care.log", "task.skip", "care.delete", "rule.delete"])
      expect(actions, a).toContain(a);
    for (const e of list.filter((x) => x.action.startsWith("rule.") || x.action.startsWith("care.")))
      expect([e.action, e.place_id]).toEqual([e.action, r]);
  });

  it("an equipment photo upload and delete are recorded", async () => {
    const r = await room("Photo room");
    const pen = await tool(r);
    const res = await upload(pen.id);
    expect(res.statusCode, res.body).toBe(201);
    await ok("DELETE", `/api/photos/${res.json().id}`, undefined, 204);
    const list = (await entries(pen.id)).filter((e) => e.action.startsWith("photo."));
    expect(list.map((e) => e.action).sort()).toEqual(["photo.add", "photo.delete"]);
    for (const e of list) {
      expect(e.target).toMatchObject({ type: "equipment", id: pen.id, label: "pH pen" });
      expect(e.place_id).toBe(r);
    }
  });

  it("an alias change on a tool shows in the update diff", async () => {
    const pen = await tool();
    await ok("PATCH", `/api/equipment/${pen.id}`, { aliases: ["pen", "meter"] });
    const [row] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "equipment.update"), eq(activity.targetId, pen.id)))
      .orderBy(desc(activity.time))
      .limit(1);
    expect((row!.data as { changes: Record<string, unknown> }).changes.aliases).toEqual([[], ["pen", "meter"]]);
  });
});

describe("offline queue and equipment", () => {
  const send = (url: string, payload: unknown, key = randomUUID()) =>
    t.app.inject({
      method: "POST",
      url,
      payload: payload as object,
      headers: { cookie: t.cookie, "idempotency-key": key },
    });

  it("a care log on equipment can wait in the queue and lands once when its key is replayed", async () => {
    expect(isQueuedRoute("POST", "/api/maintenance")).toBe(true);
    const pen = await tool();
    const at = new Date(Date.now() - 30 * 60_000).toISOString();
    const key = randomUUID();
    const body = { scope_type: "equipment", scope_id: pen.id, kind: "clean", at };
    const first = await send("/api/maintenance", body, key);
    const second = await send("/api/maintenance", body, key);
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(second.json().id).toBe(first.json().id);
    expect(await t.db.select().from(maintenance).where(eq(maintenance.scopeId, pen.id))).toHaveLength(1);
    const [entry] = (await entries(pen.id)).filter((e) => e.action === "care.log");
    expect(entry!.data).toMatchObject({ queued_at: at });
  });

  it("a reading on equipment is refused, queued or not", async () => {
    const pen = await tool();
    const res = await send("/api/readings", { scope_type: "equipment", scope_id: pen.id, ph: 6 });
    expect(res.statusCode).toBe(400);
    expect((await api("GET", `/api/care/status?scope_type=equipment&scope_id=${pen.id}`)).statusCode).toBe(200);
  });
});
