import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withActor } from "../src/activity/context.js";
import { completeTask } from "../src/care/tasks.js";
import { activity, photo } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const h = careApi(() => t);
let sys: { id: string };
let plantId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  sys = await h.tote(await h.room());
  plantId = (await h.plant(null, { name: "Habanero" })).id;
});
afterAll(() => t?.close());

const send = (url: string, payload: unknown, key = randomUUID()) =>
  t.app.inject({
    method: "POST",
    url,
    payload: payload as object,
    headers: { cookie: t.cookie, "idempotency-key": key },
  });
const lastActivity = async (action: string) =>
  (await t.db.select().from(activity).where(eq(activity.action, action)).orderBy(desc(activity.time)).limit(1))[0]!;

describe("offline light readings", () => {
  it("a queued, back-dated reading lands once when its key is replayed, and says it was queued", async () => {
    const v = await h.vessel(await h.room());
    const time = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const key = randomUUID();
    const body = { target_type: "vessel", target_id: v.id, metric: "lux", value: 8000, time };
    const first = await send("/api/env-readings", body, key);
    const second = await send("/api/env-readings", body, key);
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(second.json().id).toBe(first.json().id);
    const list = await h.ok("GET", `/api/env-readings?target_type=vessel&target_id=${v.id}&metric=lux`);
    expect(list).toHaveLength(1);
    expect((await lastActivity("env_reading.create")).data).toMatchObject({ queued_at: time });
  });
});

describe("offline review fixes", () => {
  it("a queued write made a while ago says when in the activity log", async () => {
    const at = new Date(Date.now() - 30 * 60_000).toISOString();
    expect(
      (await send("/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "flush", at })).statusCode,
    ).toBe(201);
    expect((await lastActivity("care.log")).data).toMatchObject({ queued_at: at });
    await send("/api/maintenance", { scope_type: "system", scope_id: sys.id, kind: "flush" });
    expect((await lastActivity("care.log")).data).not.toHaveProperty("queued_at");
  });

  it("a seen_at ahead of the server's clock counts as now", async () => {
    const r = await h.ok(
      "POST",
      "/api/care/rules",
      { scope_type: "system", scope_id: sys.id, kind: "custom", every_days: 3, text: "Wipe lid" },
      201,
    );
    await withActor({ type: "assistant", id: null, label: "Claude" }, () =>
      completeTask(t.db, t.app.config, `rule:${r.id}`, {}),
    );
    const ahead = new Date(Date.now() + 10 * 60_000).toISOString();
    // The phone's clock runs 10 min fast: the done above still happened after the phone really saw the task.
    const res = await h.api("POST", `/api/tasks/rule:${r.id}/done`, { seen_at: ahead });
    expect(res.statusCode).toBe(201); // capped to now: nothing after "now" exists, so this goes through …
  });

  it("two notes racing for one id: the loser gets 409, not 500", async () => {
    const id = randomUUID();
    const [a, b] = await Promise.all([
      send(`/api/plants/${plantId}/journal`, { id, text: "One" }),
      send(`/api/plants/${plantId}/journal`, { id, text: "Two" }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
  });

  it("a photo resend gets its stored answer even after its owner is gone", async () => {
    const owner = (await h.plant(null, { name: "Short-lived" })).id;
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#123456" } })
      .jpeg()
      .toBuffer();
    const b = "----rz";
    const part = (n: string, v: string) => `--${b}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
    const payload = Buffer.concat([
      Buffer.from(part("owner_type", "plant") + part("owner_id", owner)),
      Buffer.from(
        `--${b}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      jpeg,
      Buffer.from(`\r\n--${b}--\r\n`),
    ]);
    const key = randomUUID();
    const go = () =>
      t.app.inject({
        method: "POST",
        url: "/api/photos",
        payload,
        headers: { cookie: t.cookie, "idempotency-key": key, "content-type": `multipart/form-data; boundary=${b}` },
      });
    const first = await go();
    expect(first.statusCode).toBe(201);
    await t.db.delete(photo).where(eq(photo.id, first.json().id));
    for (const table of ["plant_stage", "placement", "journal_entry"])
      await t.db.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE plant_id = ${owner}`);
    await t.db.execute(sql`DELETE FROM plant WHERE id = ${owner}`);
    const again = await go();
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
  });
});
