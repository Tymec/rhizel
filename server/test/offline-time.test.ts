import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { careRule, journalEntry, maintenance, manualReading, photo } from "../src/db/schema.js";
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

const later = () => new Date(Date.now() + 2 * 3_600_000).toISOString();
const earlier = "2026-11-20T10:00:00.000Z";
const near = (d: Date) => expect(Math.abs(d.getTime() - Date.now())).toBeLessThan(60_000);
const rule = async () =>
  h.ok(
    "POST",
    "/api/care/rules",
    { scope_type: "system", scope_id: sys.id, kind: "custom", every_days: 3, text: `R ${randomUUID()}` },
    201,
  );

describe("queued writes keep their time", () => {
  it("a time in the future is taken as now; a past one is kept", async () => {
    const m = await h.ok(
      "POST",
      "/api/maintenance",
      { scope_type: "system", scope_id: sys.id, kind: "top_up", at: later() },
      201,
    );
    near((await t.db.select().from(maintenance).where(eq(maintenance.id, m.id)))[0]!.time);
    const r = await h.ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6, at: later() }, 201);
    near((await t.db.select().from(manualReading).where(eq(manualReading.entryId, r.entry_id)))[0]!.time);
    const j = await h.ok("POST", `/api/plants/${plantId}/journal`, { text: "Future", at: later() }, 201);
    near((await t.db.select().from(journalEntry).where(eq(journalEntry.id, j.id)))[0]!.time);
    const p = await h.ok("POST", `/api/plants/${plantId}/journal`, { text: "Past", at: earlier }, 201);
    expect((await t.db.select().from(journalEntry).where(eq(journalEntry.id, p.id)))[0]!.time.toISOString()).toBe(
      earlier,
    );
  });

  it("snooze counts its days from the day it was tapped", async () => {
    const r = await rule();
    await h.ok("POST", `/api/tasks/rule:${r.id}/snooze`, { days: 2, at: "2026-11-20T09:00:00.000Z" }, 204);
    expect((await t.db.select().from(careRule).where(eq(careRule.id, r.id)))[0]!.snoozedUntil).toBe("2026-11-22");
  });

  it("skip restarts the interval from when it was tapped", async () => {
    const r = await rule();
    await h.ok("POST", `/api/tasks/rule:${r.id}/skip`, { at: earlier }, 204);
    expect((await t.db.select().from(careRule).where(eq(careRule.id, r.id)))[0]!.anchorAt?.toISOString()).toBe(earlier);
  });

  it("a journal note can bring its own id", async () => {
    const id = randomUUID();
    const res = await h.ok("POST", `/api/plants/${plantId}/journal`, { id, text: "Mine" }, 201);
    expect(res.id).toBe(id);
    const again = await h.api("POST", `/api/plants/${plantId}/journal`, { id, text: "Other" });
    expect(again.statusCode).toBe(409);
  });

  it("a photo without a date in the file takes the time it was taken offline", async () => {
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#123456" } })
      .jpeg()
      .toBuffer();
    const b = "----rz";
    const part = (n: string, v: string) => `--${b}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
    const payload = Buffer.concat([
      Buffer.from(part("owner_type", "plant") + part("owner_id", plantId) + part("taken_at", earlier)),
      Buffer.from(
        `--${b}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      jpeg,
      Buffer.from(`\r\n--${b}--\r\n`),
    ]);
    const res = await t.app.inject({
      method: "POST",
      url: "/api/photos",
      payload,
      headers: { cookie: t.cookie, "content-type": `multipart/form-data; boundary=${b}` },
    });
    expect(res.statusCode).toBe(201);
    expect((await t.db.select().from(photo).where(eq(photo.id, res.json().id)))[0]!.takenAt.toISOString()).toBe(
      earlier,
    );
  });
});
