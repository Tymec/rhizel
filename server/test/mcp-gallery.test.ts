import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, photo } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";
import { packetFor } from "./packetHelpers.js";

// Assistant tools that read: get_batch (counts and photos) and list_photos (the Gallery). Both read-only, no Activity.
let t: TestApp;
let c: Client;
const { ok, room, vessel, plant } = careApi(() => t);
let batch: string;
let plantId: string;
let n = 0;

const addPhoto = async (ownerType: string, ownerId: string, takenAt: Date, caption: string | null = null) => {
  n += 1;
  await t.db.insert(photo).values({
    ownerType,
    ownerId,
    takenAt,
    file: `m${n}.jpg`,
    thumb: `m${n}.thumb.jpg`,
    caption,
    movedFrom: caption === "Back" ? "Dragon fruit 1" : null,
  });
};
const call = async (name: string, args: Record<string, unknown>) => {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return res.isError ? { isError: true as const, text } : { isError: false as const, text, json: JSON.parse(text) };
};
const okCall = async (name: string, args: Record<string, unknown>) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json;
};

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  const key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
  const loc = await room();
  const tray = await vessel(loc, { name: "Seed tray" });
  batch = (
    await ok(
      "POST",
      "/api/seed-batches",
      {
        vessel_id: tray.id,
        packet_id: await packetFor(t, "capsicum-annuum", { cultivar: "Habanada" }),
        sown_at: "2026-11-01",
        sown_count: 6,
      },
      201,
    )
  ).id;
  await ok("POST", `/api/seed-batches/${batch}/counts`, { sprouted: 4, alive: 4 });
  plantId = (await plant(null, { name: "Pepper 1" })).id;
  // 22 batch photos a day apart; the oldest is the captioned one that came back from a plant.
  for (let i = 0; i < 22; i++)
    await addPhoto("batch", batch, new Date(Date.UTC(2026, 10, 1 + i, 10)), i === 0 ? "Back" : null);
  await addPhoto("plant", plantId, new Date(Date.UTC(2026, 11, 1, 10)), "Own");
}, 60_000);
afterAll(async () => {
  await c?.close();
  await t?.close();
});

describe("assistant photo reads", () => {
  it("lists get_batch and list_photos as read-only", async () => {
    const tools = (await c.listTools()).tools;
    for (const name of ["get_batch", "list_photos"])
      expect(tools.find((x) => x.name === name)?.annotations?.readOnlyHint, name).toBe(true);
  });

  it("get_batch returns the batch with its counts and the newest 20 photos", async () => {
    const out = await okCall("get_batch", { batch_id: batch });
    expect(out.batch).toMatchObject({ id: batch, cultivar: "Habanada", sown_count: 6, graduated: 0 });
    expect(out.batch.counts).toHaveLength(1);
    expect(out.photos.total).toBe(22);
    expect(out.photos.newest).toHaveLength(20);
    expect(Object.keys(out.photos.newest[0]).sort()).toEqual(["caption", "id", "moved_from", "taken_at"]);
    expect(out.photos.newest[0].taken_at).toBe("2026-11-22T10:00:00.000Z");
    expect(out.photos.newest.map((p: { taken_at: string }) => p.taken_at)).not.toContain("2026-11-01T10:00:00.000Z");
    const rest = await okCall("list_photos", { batch_id: batch, limit: 5 });
    expect(rest.total).toBe(22);
    // The oldest two are past the newest 20; list_photos has them.
    const all = await okCall("list_photos", { batch_id: batch, limit: 100 });
    expect(all.photos.at(-1)).toMatchObject({ caption: "Back", moved_from: "Dragon fruit 1" });
  });

  it("get_batch refuses a batch that isn't there", async () => {
    const r = await call("get_batch", { batch_id: "00000000-0000-4000-8000-000000000000" });
    expect(r).toMatchObject({ isError: true, text: "No such seed batch" });
  });

  it("list_photos matches the Gallery API", async () => {
    const strip = (p: {
      id: string;
      taken_at: string;
      caption: string | null;
      moved_from: string | null;
      owner: object;
    }) => ({
      id: p.id,
      taken_at: p.taken_at,
      caption: p.caption,
      moved_from: p.moved_from,
      owner: p.owner,
    });
    for (const [args, qs] of [
      [{ batch_id: batch }, `batch=${batch}`],
      [{ kind: "plant" }, "kind=plant"],
      [{ plant_id: plantId, limit: 3 }, `plant=${plantId}&limit=3`],
      [{}, ""],
    ] as const) {
      const rest = (
        await t.app.inject({ method: "GET", url: `/api/gallery?${qs}`, headers: { cookie: t.cookie } })
      ).json();
      const out = await okCall("list_photos", args);
      expect(out.photos, qs).toEqual(rest.photos.map(strip));
      expect(out.total).toBe(rest.total);
      expect(out.next).toBe(rest.next);
      expect(JSON.stringify(out)).not.toContain("/api/photos");
    }
  });

  it("list_photos pages with next", async () => {
    const first = await okCall("list_photos", { batch_id: batch, limit: 10 });
    expect(first.photos).toHaveLength(10);
    expect(first.next).toEqual(expect.any(String));
    const second = await okCall("list_photos", { batch_id: batch, limit: 100, before: first.next });
    expect(second.photos).toHaveLength(12);
    expect(second.next).toBeNull();
  });

  it("list_photos lists a photo whose batch is gone, with an empty owner name", async () => {
    const lost = "00000000-0000-4000-8000-0000000000bb";
    await addPhoto("batch", lost, new Date(Date.UTC(2026, 11, 20, 10)), "Orphan");
    const out = await okCall("list_photos", { kind: "batch", limit: 100 });
    expect(out.photos.find((p: { caption: string | null }) => p.caption === "Orphan")).toMatchObject({
      owner: { type: "batch", id: lost, name: "" },
    });
    expect(await call("list_photos", { batch_id: lost })).toMatchObject({ isError: true, text: "No such seed batch" });
  });

  it("list_photos refuses two filters", async () => {
    const r = await call("list_photos", { kind: "plant", batch_id: batch });
    expect(r).toMatchObject({ isError: true, text: "Pick one filter" });
    expect((await call("list_photos", { plant_id: plantId, batch_id: batch })).isError).toBe(true);
  });

  it("writes no Activity", async () => {
    const before = (await t.db.select({ id: activity.id }).from(activity)).length;
    await okCall("get_batch", { batch_id: batch });
    await okCall("list_photos", { batch_id: batch });
    expect((await t.db.select({ id: activity.id }).from(activity)).length).toBe(before);
  });
});
