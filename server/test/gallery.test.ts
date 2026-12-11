import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { photo } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { packetFor } from "./packetHelpers.js";

// The Gallery API: every photo across plants, batches, systems and vessels, newest first, with paging, whole-month
// counts, and a list of the things that have photos (for the picker).
let t: TestApp;
const { api, ok, room, tote, plant, vessel } = careApi(() => t);

const at = (iso: string) => new Date(iso);
let n = 0;
async function addPhoto(ownerType: string, ownerId: string, takenAt: string, caption: string | null = null) {
  n += 1;
  const [row] = await t.db
    .insert(photo)
    .values({
      ownerType,
      ownerId,
      takenAt: at(takenAt),
      file: `g${n}.jpg`,
      thumb: `g${n}.thumb.jpg`,
      caption,
      movedFrom: caption === "Back" ? "Dragon fruit 1" : null,
    })
    .returning();
  return row!.id;
}
const gallery = async (qs = "", status = 200) => {
  const res = await api("GET", `/api/gallery${qs ? `?${qs}` : ""}`);
  expect(res.statusCode, res.body).toBe(status);
  return res.json();
};

let plantId: string;
let system: { id: string };
let vesselId: string;
let batchA: string;
let batchB: string;
let tray: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  const loc = await room();
  system = await tote(loc, { name: "Rack tote" });
  const v = await vessel(loc, { name: "Seed tray" });
  tray = v.id;
  vesselId = (await vessel(loc, { name: "Spare tray" })).id;
  plantId = (await plant(null, { name: "Pepper 1" })).id;
  const mk = async (cultivar?: string) =>
    (
      await ok(
        "POST",
        "/api/seed-batches",
        {
          vessel_id: tray,
          packet_id: await packetFor(t, "capsicum-annuum", cultivar ? { cultivar } : {}),
          sown_at: "2026-11-01",
          sown_count: 4,
        },
        201,
      )
    ).id as string;
  batchA = await mk("Habanada");
  batchB = await mk();

  const note = await ok("POST", `/api/plants/${plantId}/journal`, { text: "Leaves" }, 201);
  const gone = await ok("POST", `/api/plants/${plantId}/journal`, { text: "Oops" }, 201);
  await ok("DELETE", `/api/plants/${plantId}/journal/${gone.id}`, undefined, 204);
  const issue = await ok(
    "POST",
    `/api/plants/${plantId}/health-issues`,
    { kind: "pest", name: "Aphids", severity: "low" },
    201,
  );

  ids.plant = await addPhoto("plant", plantId, "2026-12-01T10:00:00Z", "Own");
  ids.note = await addPhoto("journal", note.id, "2026-12-02T10:00:00Z");
  ids.issue = await addPhoto("health_issue", issue.id, "2026-12-03T10:00:00Z");
  ids.gone = await addPhoto("journal", gone.id, "2026-12-09T10:00:00Z");
  ids.batchA = await addPhoto("batch", batchA, "2026-12-04T10:00:00Z", "Back");
  ids.batchB = await addPhoto("batch", batchB, "2026-12-05T10:00:00Z");
  ids.system = await addPhoto("system", system.id, "2026-12-06T10:00:00Z");
  ids.vessel = await addPhoto("vessel", vesselId, "2026-12-07T10:00:00Z");
  ids.packet = await addPhoto("packet", batchA, "2026-12-10T10:00:00Z");
  ids.purchase = await addPhoto("purchase", batchA, "2026-12-11T10:00:00Z");
}, 60_000);
afterAll(async () => {
  await t?.close();
});

describe("GET /api/gallery", () => {
  it("lists every photo newest first; packet, purchase and deleted-note photos stay out", async () => {
    const page = await gallery();
    expect(page.photos.map((p: { id: string }) => p.id)).toEqual([
      ids.vessel,
      ids.system,
      ids.batchB,
      ids.batchA,
      ids.issue,
      ids.note,
      ids.plant,
    ]);
    expect(page.total).toBe(7);
    expect(page.next).toBeNull();
    expect(page.filter_owner).toBeNull();
    expect(page.photos[0]).toMatchObject({
      owner_type: "vessel",
      thumb_url: `/api/photos/${ids.vessel}/thumb`,
      moved_from: null,
      owner: { type: "vessel", id: vesselId, name: "Spare tray" },
    });
  });

  it("counts a live note's and a health issue's photo for their plant", async () => {
    const page = await gallery("kind=plant");
    expect(page.photos.map((p: { id: string }) => p.id)).toEqual([ids.issue, ids.note, ids.plant]);
    for (const p of page.photos) expect(p.owner).toEqual({ type: "plant", id: plantId, name: "Pepper 1" });
    expect(page.total).toBe(3);
    expect(page.filter_owner).toBeNull();
    const one = await gallery(`plant=${plantId}`);
    expect(one.total).toBe(3);
    expect(one.filter_owner).toEqual({ type: "plant", id: plantId, name: "Pepper 1" });
  });

  it("filters to one batch and names it by cultivar, else by species", async () => {
    const a = await gallery(`batch=${batchA}`);
    expect(a.photos.map((p: { id: string }) => p.id)).toEqual([ids.batchA]);
    expect(a.photos[0]).toMatchObject({ caption: "Back", moved_from: "Dragon fruit 1" });
    expect(a.filter_owner).toEqual({ type: "batch", id: batchA, name: "Habanada" });
    const b = await gallery(`batch=${batchB}`);
    expect(b.filter_owner.name).toMatch(/pepper/i);
    expect(b.photos.map((p: { id: string }) => p.id)).toEqual([ids.batchB]);
    expect((await gallery(`system=${system.id}`)).filter_owner).toEqual({
      type: "system",
      id: system.id,
      name: "Rack tote",
    });
    expect((await gallery(`vessel=${vesselId}`)).total).toBe(1);
  });

  it("pages with a cursor: no repeats, the total on every page, equal times appear once", async () => {
    const loc = await room();
    const v = (await vessel(loc, { name: "Paged" })).id;
    const times = [
      "2026-10-05T10:00:00Z",
      "2026-10-04T10:00:00Z",
      "2026-10-03T10:00:00Z",
      "2026-10-03T10:00:00Z",
      "2026-10-02T10:00:00Z",
    ];
    const made: string[] = [];
    for (const time of times) made.push(await addPhoto("vessel", v, time));
    const seen: string[] = [];
    let before: string | null = null;
    const sizes: number[] = [];
    do {
      const page: { photos: { id: string }[]; next: string | null; total: number } = await gallery(
        `vessel=${v}&limit=2${before ? `&before=${before}` : ""}`,
      );
      expect(page.total).toBe(5);
      sizes.push(page.photos.length);
      seen.push(...page.photos.map((p) => p.id));
      before = page.next;
    } while (before);
    expect(sizes).toEqual([2, 2, 1]);
    expect(new Set(seen).size).toBe(5);
    expect([...seen].sort()).toEqual([...made].sort());
  });

  it("counts the whole month in the user's time zone, not just the page", async () => {
    const loc = await room();
    const v = (await vessel(loc, { name: "Months" })).id;
    // 23:30 UTC on 30 Nov is 00:30 on 1 Dec in Warsaw.
    await addPhoto("vessel", v, "2026-11-30T23:30:00Z");
    await addPhoto("vessel", v, "2026-12-15T10:00:00Z");
    await addPhoto("vessel", v, "2026-12-20T10:00:00Z");
    await addPhoto("vessel", v, "2026-11-10T10:00:00Z");
    const page = await gallery(`vessel=${v}&limit=2`);
    expect(page.photos).toHaveLength(2);
    expect(page.months).toEqual({ "2026-12": 3 });
    const all = await gallery(`vessel=${v}`);
    expect(all.months).toEqual({ "2026-12": 3, "2026-11": 1 });
  });

  it("answers 404 for a thing that isn't there, 400 for two filters or a bad cursor", async () => {
    await gallery("batch=00000000-0000-4000-8000-000000000000", 404);
    await gallery("plant=00000000-0000-4000-8000-000000000000", 404);
    await gallery(`kind=plant&batch=${batchA}`, 400);
    await gallery(`plant=${plantId}&batch=${batchA}`, 400);
    await gallery("before=nonsense", 400);
    await gallery("limit=0", 400);
  });
});

describe("GET /api/gallery/owners", () => {
  it("lists the things with photos, newest photo first, with counts per kind", async () => {
    const res = await api("GET", "/api/gallery/owners");
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(Object.keys(body.kinds).sort()).toEqual(["batch", "plant", "system", "vessel"]);
    const pepper = body.owners.find((o: { id: string }) => o.id === plantId);
    expect(pepper).toMatchObject({
      type: "plant",
      name: "Pepper 1",
      count: 3,
      newest_at: "2026-12-03T10:00:00.000Z",
      thumb_url: `/api/photos/${ids.issue}/thumb`,
      active: true,
    });
    const times = body.owners.map((o: { newest_at: string }) => o.newest_at);
    expect(times).toEqual([...times].sort().reverse());
    expect(body.total).toBe(body.owners.reduce((s: number, o: { count: number }) => s + o.count, 0));
    for (const k of ["plant", "batch", "system", "vessel"] as const)
      expect(body.kinds[k]).toBe(
        body.owners
          .filter((o: { type: string }) => o.type === k)
          .reduce((s: number, o: { count: number }) => s + o.count, 0),
      );
    expect(body.owners.find((o: { id: string }) => o.id === batchA)).toMatchObject({
      type: "batch",
      name: "Habanada",
      count: 1,
    });
  });

  it("marks ended plants and done batches not active", async () => {
    await ok("POST", `/api/plants/${plantId}/end`, { status: "dead" });
    await ok("PATCH", `/api/seed-batches/${batchB}`, { status: "done" });
    const body = (await api("GET", "/api/gallery/owners")).json();
    expect(body.owners.find((o: { id: string }) => o.id === plantId).active).toBe(false);
    expect(body.owners.find((o: { id: string }) => o.id === batchB).active).toBe(false);
    expect(body.owners.find((o: { id: string }) => o.id === batchA).active).toBe(true);
  });

  it("answers all four kinds at 0 with no photos", async () => {
    const empty = await makeTestApp({ species: true });
    try {
      const res = await empty.app.inject({
        method: "GET",
        url: "/api/gallery/owners",
        headers: { cookie: empty.cookie },
      });
      expect(res.json()).toEqual({ total: 0, kinds: { plant: 0, batch: 0, system: 0, vessel: 0 }, owners: [] });
    } finally {
      await empty.close();
    }
  });
});
