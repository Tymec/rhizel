import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, photo, seedBatch } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { oldBatch as insertOld } from "./packetHelpers.js";

let t: TestApp;
let tray: string;
const { api, ok, room, vessel } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  tray = (await vessel(await room())).id;
});
afterAll(async () => {
  await t?.close();
});

type Packet = {
  id: string;
  count: number | null;
  used: number;
  used_up: boolean;
  used_up_at: string | null;
  hint: string | null;
  germination_rate: number | null;
  batches: number;
  counted_batches: number;
};
const today = new Date().toISOString().slice(0, 10);
const yearsAgo = (y: number, months = 0) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - y * 12 + months);
  return d.toISOString().slice(0, 10);
};
const addPacket = (body: object = {}) =>
  ok(
    "POST",
    "/api/packets",
    { species_id: "capsicum-chinense", cultivar: "Habanada", count_kind: "exact", count: 8, ...body },
    201,
  ) as Promise<Packet>;
const getPacket = (id: string) => ok("GET", `/api/packets/${id}`) as Promise<Packet & { batch_list: unknown[] }>;
const sow = (packet_id: string, sown_count: number) =>
  api("POST", "/api/seed-batches", { vessel_id: tray, packet_id, sown_count });
const sowOk = async (packet_id: string, sown_count: number) => {
  const res = await sow(packet_id, sown_count);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
};
const message = (res: { json: () => { error: { message: string } } }) => res.json().error.message;
const newRows = async (fn: () => Promise<unknown>) => {
  const before = new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
  await fn();
  return (await t.db.select().from(activity)).filter((r) => !before.has(r.id));
};

describe("seed packets", () => {
  it("adds an exact packet", async () => {
    const p = await addPacket();
    expect(p).toMatchObject({ count: 8, used: 0, used_up: false, used_up_at: null, batches: 0 });
  });

  it("lists sow soon, then old, then by age, undated last; used up only when asked", async () => {
    const soon = await addPacket({ cultivar: "Soon", packed_on: yearsAgo(3, 3) });
    const old = await addPacket({ cultivar: "Old", packed_on: yearsAgo(4) });
    const dated = await addPacket({ cultivar: "Dated", bought_on: yearsAgo(1) });
    const undated = await addPacket({ cultivar: "Undated" });
    const gone = await addPacket({ cultivar: "Gone" });
    await ok("POST", `/api/packets/${gone.id}/use-up`);
    const list = (await ok("GET", "/api/packets")) as (Packet & { cultivar: string })[];
    const order = list.map((p) => p.cultivar).filter((c) => ["Soon", "Old", "Dated", "Undated", "Gone"].includes(c));
    expect(order).toEqual(["Soon", "Old", "Dated", "Undated"]);
    expect(list.find((p) => p.id === soon.id)!.hint).toBe("sow_soon");
    expect(list.find((p) => p.id === old.id)!.hint).toBe("old");
    expect(list.find((p) => p.id === dated.id)!.hint).toBeNull();
    expect(list.some((p) => p.id === undated.id)).toBe(true);
    const all = (await ok("GET", "/api/packets?include_used_up=true")) as Packet[];
    expect(all.some((p) => p.id === gone.id)).toBe(true);
  });
});

describe("sowing from a packet", () => {
  it("takes the seeds and copies species and cultivar", async () => {
    const p = await addPacket();
    const b = await sowOk(p.id, 6);
    expect(b).toMatchObject({
      species_id: "capsicum-chinense",
      cultivar: "Habanada",
      seed_source: null,
      packet_id: p.id,
      packet_taken: 6,
      packet: { id: p.id, name: "Habanada" },
    });
    expect(await getPacket(p.id)).toMatchObject({ count: 2, used: 6, batches: 1 });
  });

  it("refuses more than is left and makes no batch", async () => {
    const p = await addPacket({ count: 2 });
    const before = (await t.db.select().from(seedBatch)).length;
    const res = await sow(p.id, 3);
    expect(res.statusCode).toBe(400);
    expect(message(res)).toBe("Only 2 left in this packet");
    expect((await t.db.select().from(seedBatch)).length).toBe(before);
  });

  it("only counts what was used on an approximate packet", async () => {
    const p = await addPacket({ count_kind: "approx", count: 50 });
    expect((await sowOk(p.id, 10)).packet_taken).toBe(0);
    expect(await getPacket(p.id)).toMatchObject({ count: 50, used: 10 });
  });

  it("counts what was used on an unknown packet", async () => {
    const p = await addPacket({ count_kind: "unknown", count: undefined });
    await sowOk(p.id, 4);
    expect(await getPacket(p.id)).toMatchObject({ count: null, used: 4 });
  });

  it("never overdraws when two sowings race", async () => {
    const p = await addPacket({ count: 5 });
    const [a, b] = await Promise.all([sow(p.id, 3), sow(p.id, 3)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 400]);
    expect((await getPacket(p.id)).count).toBe(2);
    expect((await t.db.select().from(seedBatch).where(eq(seedBatch.packetId, p.id))).length).toBe(1);
  });

  it("is one batch.create entry carrying the packet count", async () => {
    const p = await addPacket();
    const rows = await newRows(() => sowOk(p.id, 6));
    expect(rows.map((r) => r.action)).toEqual(["batch.create"]);
    expect(rows[0]!.data).toMatchObject({ packet_id: p.id, packet_count: { before: 8, after: 2 } });
  });
});

describe("a new batch", () => {
  it("needs a packet", async () => {
    const res = await api("POST", "/api/seed-batches", {
      vessel_id: tray,
      species_id: "capsicum-chinense",
      sown_count: 2,
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("used up", () => {
  it("is used up at an exact zero and refuses sowing", async () => {
    const p = await addPacket({ count: 3 });
    await sowOk(p.id, 3);
    expect(await getPacket(p.id)).toMatchObject({ count: 0, used_up: true, used_up_at: null });
    const res = await sow(p.id, 1);
    expect(res.statusCode).toBe(409);
    expect(message(res)).toBe("This packet is used up");
  });

  it("can be marked used up with seeds left, and put back in use", async () => {
    const p = await addPacket({ count: 3 });
    const up = await ok("POST", `/api/packets/${p.id}/use-up`);
    expect(up).toMatchObject({ used_up: true, count: 3 });
    expect(up.used_up_at).not.toBeNull();
    expect((await sow(p.id, 1)).statusCode).toBe(409);
    expect(await ok("POST", `/api/packets/${p.id}/restore`)).toMatchObject({ used_up: false, used_up_at: null });
  });

  it("won't put back an exact packet that only ran out", async () => {
    const p = await addPacket({ count: 1 });
    await sowOk(p.id, 1);
    const res = await api("POST", `/api/packets/${p.id}/restore`);
    expect(res.statusCode).toBe(409);
    expect(message(res)).toBe("This packet isn't marked used up");
  });
});

describe("batch edits on a packet batch", () => {
  it("takes more and gives back what was taken", async () => {
    const p = await addPacket({ count: 8 });
    const b = await sowOk(p.id, 6);
    const more = await ok("PATCH", `/api/seed-batches/${b.id}`, { sown_count: 8 });
    expect(more.packet_taken).toBe(8);
    expect(await getPacket(p.id)).toMatchObject({ count: 0, used_up: true });
    const fewer = await ok("PATCH", `/api/seed-batches/${b.id}`, { sown_count: 5 });
    expect(fewer.packet_taken).toBe(5);
    expect(await getPacket(p.id)).toMatchObject({ count: 3, used_up: false });
  });

  it("refuses taking more than is left", async () => {
    const p = await addPacket({ count: 6 });
    const b = await sowOk(p.id, 6);
    const res = await api("PATCH", `/api/seed-batches/${b.id}`, { sown_count: 7 });
    expect(res.statusCode).toBe(400);
    expect(message(res)).toBe("Only 0 left in this packet");
  });

  it("gives back nothing a batch never took (approximate, then counted)", async () => {
    const p = await addPacket({ count_kind: "approx", count: 50 });
    const b = await sowOk(p.id, 10);
    await ok("PATCH", `/api/packets/${p.id}`, { count_kind: "exact", count: 30 });
    await ok("PATCH", `/api/seed-batches/${b.id}`, { sown_count: 4 });
    expect(await getPacket(p.id)).toMatchObject({ count: 30, used: 4 });
  });

  it("gives back to a packet marked used up but keeps it used up", async () => {
    const p = await addPacket({ count: 8 });
    const b = await sowOk(p.id, 6);
    await ok("POST", `/api/packets/${p.id}/use-up`);
    await ok("PATCH", `/api/seed-batches/${b.id}`, { sown_count: 4 });
    expect(await getPacket(p.id)).toMatchObject({ count: 4, used_up: true });
  });

  it("refuses a free-text source on a packet batch", async () => {
    const p = await addPacket();
    const b = await sowOk(p.id, 1);
    const res = await api("PATCH", `/api/seed-batches/${b.id}`, { seed_source: "Shop" });
    expect(res.statusCode).toBe(400);
    expect(message(res)).toBe("The packet is this batch's source");
  });

  it("logs a seed-moving edit as one batch.update with the packet count", async () => {
    const p = await addPacket({ count: 8 });
    const b = await sowOk(p.id, 6);
    const rows = await newRows(() => ok("PATCH", `/api/seed-batches/${b.id}`, { sown_count: 7 }));
    expect(rows.map((r) => r.action)).toEqual(["batch.update"]);
    expect(rows[0]!.data).toMatchObject({ packet_count: { before: 2, after: 1 } });
  });
});

describe("batches sown before packets", () => {
  const oldBatch = async () =>
    ok(
      "GET",
      `/api/seed-batches/${await insertOld(t, {
        vessel_id: tray,
        species_id: "capsicum-chinense",
        cultivar: "Old",
        seed_source: "Shop",
        sown_count: 5,
      })}`,
    );

  it("still edits and graduates as before", async () => {
    const b = await oldBatch();
    expect(b.packet_id).toBeNull();
    const e = await ok("PATCH", `/api/seed-batches/${b.id}`, { cultivar: "Older", seed_source: "Swap", sown_count: 6 });
    expect(e).toMatchObject({ cultivar: "Older", seed_source: "Swap", sown_count: 6 });
    await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 2, alive: 2 });
    await ok("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [{ name: "Old 1", target: null }] });
  });

  it("links to a same-species packet without taking seeds, and unlinks", async () => {
    const p = await addPacket({ count: 8 });
    const b = await oldBatch();
    const linked = await ok("PATCH", `/api/seed-batches/${b.id}`, { packet_id: p.id });
    expect(linked).toMatchObject({ packet_id: p.id, packet_taken: 0 });
    expect(await getPacket(p.id)).toMatchObject({ count: 8, used: 5, batches: 1 });
    const unlinked = await ok("PATCH", `/api/seed-batches/${b.id}`, { packet_id: null });
    expect(unlinked.packet_id).toBeNull();
    expect(await getPacket(p.id)).toMatchObject({ count: 8, used: 0, batches: 0 });
  });

  it("links to a used-up packet too (history)", async () => {
    const p = await addPacket({ count: 2 });
    await ok("POST", `/api/packets/${p.id}/use-up`);
    const b = await oldBatch();
    expect((await ok("PATCH", `/api/seed-batches/${b.id}`, { packet_id: p.id })).packet_id).toBe(p.id);
  });

  it("refuses a packet of another species", async () => {
    const p = await addPacket({ species_id: "capsicum-annuum" });
    const b = await oldBatch();
    const res = await api("PATCH", `/api/seed-batches/${b.id}`, { packet_id: p.id });
    expect(res.statusCode).toBe(400);
    expect(message(res)).toBe("This packet is a different species");
  });

  it("won't unlink a batch sown from an approximate or unknown packet", async () => {
    for (const kind of [
      { count_kind: "approx", count: 50 },
      { count_kind: "unknown", count: undefined },
    ]) {
      const p = await addPacket(kind);
      const b = await sowOk(p.id, 2);
      expect(b.packet_linked_later).toBe(false);
      const res = await api("PATCH", `/api/seed-batches/${b.id}`, { packet_id: null });
      expect(res.statusCode).toBe(400);
      expect(message(res)).toBe("This batch was sown from the packet");
    }
  });

  it("marks a later link, and refuses a free-text source sent with it", async () => {
    const p = await addPacket();
    const b = await oldBatch();
    const both = await api("PATCH", `/api/seed-batches/${b.id}`, { packet_id: p.id, seed_source: "Shop" });
    expect(both.statusCode).toBe(400);
    expect(message(both)).toBe("The packet is this batch's source");
    expect((await ok("PATCH", `/api/seed-batches/${b.id}`, { packet_id: p.id })).packet_linked_later).toBe(true);
  });

  it("won't unlink a batch sown from the packet", async () => {
    const p = await addPacket();
    const b = await sowOk(p.id, 2);
    const res = await api("PATCH", `/api/seed-batches/${b.id}`, { packet_id: null });
    expect(res.statusCode).toBe(400);
    expect(message(res)).toBe("This batch was sown from the packet");
  });
});

describe("editing and deleting packets", () => {
  it("locks the species once something is sown", async () => {
    const free = await addPacket();
    expect((await ok("PATCH", `/api/packets/${free.id}`, { species_id: "capsicum-annuum" })).species_id).toBe(
      "capsicum-annuum",
    );
    const used = await addPacket();
    await sowOk(used.id, 1);
    const res = await api("PATCH", `/api/packets/${used.id}`, { species_id: "capsicum-annuum" });
    expect(res.statusCode).toBe(409);
    expect(message(res)).toBe("A packet's species can't change once something is sown from it");
  });

  it("deletes a packet with no batches, with its photos", async () => {
    const p = await addPacket();
    await t.db.insert(photo).values({
      ownerType: "packet",
      ownerId: p.id,
      file: "packets/x.webp",
      thumb: "packets/x-t.webp",
      takenAt: new Date(),
    });
    expect((await api("DELETE", `/api/packets/${p.id}`)).statusCode).toBe(200);
    expect((await api("GET", `/api/packets/${p.id}`)).statusCode).toBe(404);
    expect((await t.db.select().from(photo).where(eq(photo.ownerId, p.id))).length).toBe(0);
  });

  it("refuses deleting a packet with batches", async () => {
    const p = await addPacket();
    await sowOk(p.id, 1);
    const res = await api("DELETE", `/api/packets/${p.id}`);
    expect(res.statusCode).toBe(409);
    expect(message(res)).toBe("This packet has batches; mark it used up instead");
  });

  it("never lets a delete and a sowing both win", async () => {
    const p = await addPacket();
    const [del, s] = await Promise.all([api("DELETE", `/api/packets/${p.id}`), sow(p.id, 1)]);
    expect([del.statusCode, s.statusCode]).not.toContain(500);
    expect(del.statusCode === 200 && s.statusCode === 201).toBe(false);
  });

  it("logs packet actions against the packet", async () => {
    let id = "";
    const rows = await newRows(async () => {
      id = (await addPacket()).id;
      await ok("PATCH", `/api/packets/${id}`, { notes: "Sweet" });
      await ok("POST", `/api/packets/${id}/use-up`);
      await ok("POST", `/api/packets/${id}/restore`);
      await ok("DELETE", `/api/packets/${id}`);
    });
    expect(rows.map((r) => r.action)).toEqual([
      "packet.create",
      "packet.update",
      "packet.use_up",
      "packet.restore",
      "packet.delete",
    ]);
    expect(rows.every((r) => r.targetType === "packet" && r.targetId === id)).toBe(true);
  });
});

describe("germination rate", () => {
  it("adds up the counted batches and ignores uncounted ones", async () => {
    const p = await addPacket({ count: 20 });
    const a = await sowOk(p.id, 8);
    const b = await sowOk(p.id, 5);
    await sowOk(p.id, 3);
    await ok("POST", `/api/seed-batches/${a.id}/counts`, { sprouted: 5, alive: 5 });
    await ok("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 3, alive: 3 });
    const v = await getPacket(p.id);
    expect(v.germination_rate).toBeCloseTo(8 / 13);
    expect(v).toMatchObject({ batches: 3, counted_batches: 2 });
    expect(v.batch_list).toHaveLength(3);
  });

  it("is null with nothing counted", async () => {
    expect((await addPacket()).germination_rate).toBeNull();
  });
});
