import type { ActivityEntry, GuideListItem, GuideView, UndoPreview, UndoResult } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, guide, photo } from "../src/db/schema.js";
import { addPhoto } from "./backupHelpers.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const h = careApi(() => t);
const { api, ok, room, tote, plant } = h;

beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

const SPECIES = "capsicum-annuum";
type Covers = { type: string; id: string };
const add = (title: string, covers: Covers, body = "") =>
  ok("POST", "/api/guides", { title, covers, body }, 201) as Promise<GuideView>;
const get = (id: string) => ok("GET", `/api/guides/${id}`) as Promise<GuideView>;
const list = (qs = "") => ok("GET", `/api/guides${qs}`) as Promise<GuideListItem[]>;
const reach = (type: string, id: string) => list(`?for_type=${type}&for_id=${id}`);
const patch = (id: string, body: object) => ok("PATCH", `/api/guides/${id}`, body) as Promise<GuideView>;
const remove = (id: string) => ok("DELETE", `/api/guides/${id}`);
const titles = (l: { title: string }[]) => l.map((g) => g.title);
const message = (res: { json: () => { error: { message: string } } }) => res.json().error.message;
const entryOf = async (action: string, id: string) => {
  const rows = await t.db.select().from(activity).where(eq(activity.targetId, id));
  return rows.filter((r) => r.action === action).sort((a, b) => b.time.getTime() - a.time.getTime())[0]!;
};
const check = (entry: string) => ok("GET", `/api/activity/${entry}/undo`) as Promise<UndoPreview>;
const undo = (entry: string) => ok("POST", `/api/activity/${entry}/undo`, {}) as Promise<UndoResult>;

/** A plant in a tote on a shelf, with a lamp over the room. */
async function spot() {
  const loc = await room();
  const area = (await ok("POST", "/api/areas", { location_id: loc, name: "Shelf" }, 201)).id as string;
  const sys = await tote(loc, { area_id: area });
  const p = await plant({ type: "site", id: sys.sites[0]!.id }, { name: "Basil 3" });
  const lamp = (
    await ok(
      "POST",
      "/api/equipment",
      { location_id: loc, kind: "fan", name: "Lamp", power: "none", whole_room: true },
      201,
    )
  ).id as string;
  return { loc, area, sys: sys.id, p: p.id, lamp };
}

describe("guides", () => {
  it("creates, reads, lists and changes a guide", async () => {
    const loc = await room("Kitchen");
    const g = await add("  Watering  ", { type: "location", id: loc.toUpperCase() }, "Keep it moist");
    expect(g).toMatchObject({
      title: "Watering",
      body: "Keep it moist",
      covers: { type: "location", id: loc, name: "Kitchen" },
      changed_by: { type: "user", label: "You" },
      photos: [],
    });
    const other = await add("Feeding", { type: "species", id: SPECIES });
    expect(other.covers.name).toBeTruthy();
    expect(titles(await list()).slice(0, 2)).toEqual(["Feeding", "Watering"]);
    expect((await list())[0]).not.toHaveProperty("body");

    const changed = await patch(g.id, { body: "Keep it 100% moist", expected_updated_at: g.updated_at });
    expect(changed.title).toBe("Watering");
    expect(titles(await list()).slice(0, 1)).toEqual(["Watering"]);
    expect(titles(await list("?q=100%25%20MOIST"))).toEqual(["Watering"]);
    expect(titles(await list("?q=feed"))).toEqual(["Feeding"]);
    expect(await list("?q=_zz")).toEqual([]);

    // Somebody who saw the older version can't overwrite this one.
    const stale = await api("PATCH", `/api/guides/${g.id}`, { title: "X", expected_updated_at: g.updated_at });
    expect(stale.statusCode).toBe(409);
    expect((await get(g.id)).title).toBe("Watering");

    // The same values change nothing and log nothing.
    const n = await t.db.$count(activity);
    expect((await patch(g.id, { title: "Watering" })).updated_at).toBe(changed.updated_at);
    expect(await t.db.$count(activity)).toBe(n);
  });

  it("refuses what isn't valid", async () => {
    const loc = await room();
    const covers = { type: "location", id: loc };
    for (const body of [
      { title: "  ", covers },
      { title: "A" },
      { title: "A", covers: { type: "rack", id: loc } },
      { title: "A", covers: { type: "plant", id: loc } },
      { title: "A", covers: { type: "plant", id: "nope" } },
      { title: "A", covers, body: "x".repeat(50_001) },
    ])
      expect((await api("POST", "/api/guides", body)).statusCode).toBe(400);
    expect((await api("GET", "/api/guides?for_type=plant")).statusCode).toBe(400);
    const gone = "00000000-0000-0000-0000-000000000000";
    expect((await api("GET", `/api/guides/${gone}`)).statusCode).toBe(404);
    expect((await api("PATCH", `/api/guides/${gone}`, { title: "A" })).statusCode).toBe(404);
    expect((await api("DELETE", `/api/guides/${gone}`)).statusCode).toBe(404);
  });

  it("needs a session", async () => {
    for (const [method, url] of [
      ["GET", "/api/guides"],
      ["DELETE", "/api/guides/00000000-0000-0000-0000-000000000000"],
    ] as const)
      expect((await t.app.inject({ method, url })).statusCode).toBe(401);
  });

  it("lists what reaches a plant, closest first", async () => {
    const s = await spot();
    await add("Room", { type: "location", id: s.loc });
    await add("Lamp", { type: "equipment", id: s.lamp });
    await add("Kind", { type: "species", id: SPECIES });
    await add("Tote", { type: "system", id: s.sys });
    await add("Mine old", { type: "plant", id: s.p });
    await add("Shelf", { type: "area", id: s.area });
    await add("Mine new", { type: "plant", id: s.p });
    await add("Elsewhere", { type: "location", id: await room() });
    const own = titles(await reach("plant", s.p)).filter((x) => x !== "Feeding");
    expect(own).toEqual(["Mine new", "Mine old", "Kind", "Tote", "Shelf", "Room", "Lamp"]);
    expect(titles(await reach("system", s.sys))).toEqual(["Tote"]);
    expect(titles(await reach("location", s.loc))).toEqual(["Room", "Shelf"]);
    expect(await reach("plant", "not-an-id")).toEqual([]);
  });

  it("gives a room its areas' guides too, its own first", async () => {
    const s = await spot();
    await add("Own", { type: "location", id: s.loc });
    await add("Shelf", { type: "area", id: s.area });
    await add("Elsewhere", { type: "location", id: await room() });
    expect(titles(await reach("location", s.loc))).toEqual(["Own", "Shelf"]);
    expect(titles(await reach("area", s.area))).toEqual(["Shelf"]);
  });

  it("keeps a guide whose thing is deleted, and lets it be edited and re-pointed", async () => {
    const loc = await room();
    const g = await add("Old room", { type: "location", id: loc });
    await ok("DELETE", `/api/locations/${loc}`, undefined, 204);
    expect((await get(g.id)).covers).toEqual({ type: "location", id: loc, name: null });
    const edited = await patch(g.id, { body: "Still here", covers: { type: "location", id: loc } });
    expect(edited.body).toBe("Still here");
    const next = await room("New room");
    expect((await patch(g.id, { covers: { type: "location", id: next } })).covers.name).toBe("New room");
  });

  it("shows the photos its text refers to, and deletes only its own with it", async () => {
    const s = await spot();
    const theirs = await addPhoto(t, s.p, "guide-ref-plant");
    const g = await add("Pics", { type: "plant", id: s.p });
    const own = await addPhoto(t, g.id, "guide-own", "guide");
    const gone = "11111111-1111-1111-1111-111111111111";
    const body = `![a](photo:${own.id}) ![b](photo:${gone}) ![c](photo:${theirs.id.toUpperCase()}) ![d](photo:bad)`;
    expect((await patch(g.id, { body })).photos.map((p) => p.id)).toEqual([own.id, theirs.id]);
    expect((await ok("GET", "/api/gallery")).photos.map((p: { id: string }) => p.id)).not.toContain(own.id);

    await remove(g.id);
    expect(await t.db.$count(photo, eq(photo.id, own.id))).toBe(0);
    expect(await t.db.$count(photo, eq(photo.id, theirs.id))).toBe(1);
  });
});

describe("a photo taken for a guide", () => {
  it("uploads with the guide as its subject, and not for a guide that isn't there", async () => {
    const g = await add("Upload", { type: "location", id: await room() });
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "green" } })
      .jpeg()
      .toBuffer();
    const send = (owner_id: string) => {
      const form = new FormData();
      form.set("owner_type", "guide");
      form.set("owner_id", owner_id);
      form.set("photo", new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }), "a.jpg");
      return new Response(form);
    };
    const post = async (owner_id: string) => {
      const body = send(owner_id);
      return t.app.inject({
        method: "POST",
        url: "/api/photos",
        headers: { cookie: t.cookie, "content-type": body.headers.get("content-type")! },
        payload: Buffer.from(await body.arrayBuffer()),
      });
    };
    const res = await post(g.id);
    expect(res.statusCode, res.body).toBe(201);
    expect((await entryOf("photo.add", g.id)).targetLabel).toBe("Upload");
    expect((await post("22222222-2222-2222-2222-222222222222")).statusCode).toBe(400);
  });
});

describe("undo", () => {
  it("takes back a new guide, unless it changed or got photos since", async () => {
    const loc = await room();
    const g = await add("New", { type: "location", id: loc });
    const entry = (await entryOf("guide.create", g.id)).id;
    await patch(g.id, { title: "Newer" });
    expect((await check(entry)).refusal?.why).toBe("This guide was changed since.");
    await patch(g.id, { title: "New" });
    const picture = await addPhoto(t, g.id, "guide-undo", "guide");
    expect((await check(entry)).refusal?.why).toBe("Photos were added to this guide since.");
    await t.db.delete(photo).where(eq(photo.id, picture.id));
    await undo(entry);
    expect((await api("GET", `/api/guides/${g.id}`)).statusCode).toBe(404);
    const shown = (await ok("GET", `/api/activity/${entry}`)) as ActivityEntry;
    expect(shown.undone).toBeTruthy();
    expect(shown.target?.gone).toBe(true);
  });

  it("puts a change back once, and refuses after a later change", async () => {
    const loc = await room();
    const g = await add("One", { type: "location", id: loc }, "first");
    await patch(g.id, { title: "Two", body: "second" });
    const two = (await entryOf("guide.update", g.id)).id;
    await patch(g.id, { body: "third" });
    const three = (await entryOf("guide.update", g.id)).id;
    const res = await api("POST", `/api/activity/${two}/undo`, {});
    expect(res.statusCode).toBe(409);
    expect(message(res)).toContain("This guide was changed since.");
    // Newest first, both go back.
    await undo(three);
    await undo(two);
    expect(await get(g.id)).toMatchObject({ title: "One", body: "first" });
    expect((await api("POST", `/api/activity/${two}/undo`, {})).statusCode).toBe(409);
    // The words of the guide don't leave the server with the entry.
    const shown = (await ok("GET", `/api/activity/${two}`)) as ActivityEntry;
    expect(JSON.stringify(shown.data)).not.toContain("second");
  });

  it("brings a deleted guide back with its id, without its photos", async () => {
    const loc = await room();
    const g = await add("Gone", { type: "location", id: loc }, "text");
    await addPhoto(t, g.id, "guide-deleted", "guide");
    await remove(g.id);
    const entry = (await entryOf("guide.delete", g.id)).id;
    expect((await check(entry)).stays.map((l) => l.text)).toEqual(["1 photo deleted with it can't come back"]);
    expect(await t.db.$count(guide, eq(guide.id, g.id))).toBe(0);
    await undo(entry);
    expect(await get(g.id)).toMatchObject({ title: "Gone", body: "text", created_at: g.created_at });
  });

  it("keeps a plant from being taken out of the app's plants while a guide is about it", async () => {
    const s = await spot();
    await add("About it", { type: "plant", id: s.p });
    const entry = (await entryOf("plant.create", s.p)).id;
    expect((await check(entry)).refusal?.why).toContain("guides");
  });
});
