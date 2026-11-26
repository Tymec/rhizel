import { WISH_MESSAGES } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { activity, seedPacket, wish } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, plant } = careApi(() => t);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

type Wish = {
  id: string;
  species_id: string | null;
  species_text: string | null;
  cultivar: string | null;
  form: string;
  from_month: string | null;
  link: string | null;
  ready: boolean;
  got_at: string | null;
  got_packet_id: string | null;
  got_plant_id: string | null;
};
const addWish = (body: object = {}) =>
  ok("POST", "/api/wishes", { species_id: "capsicum-chinense", cultivar: "Habanada", ...body }, 201) as Promise<Wish>;
const list = async (q = "") => (await ok("GET", `/api/wishes${q}`)) as Wish[];
const addPacket = () =>
  ok("POST", "/api/packets", { species_id: "capsicum-chinense", count_kind: "unknown" }, 201) as Promise<{
    id: string;
  }>;
const message = (res: { json: () => { error: { message: string } } }) => res.json().error.message;
const newRows = async (fn: () => Promise<unknown>) => {
  const before = new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
  await fn();
  return (await t.db.select().from(activity)).filter((r) => !before.has(r.id));
};
afterEach(() => {
  vi.useRealTimers();
});

describe("wishes", () => {
  it("adds, reads, patches and deletes a wish, one activity row each", async () => {
    let w!: Wish;
    let rows = await newRows(async () => {
      w = await addWish({ source: "Local market", from_month: "2030-03" });
    });
    expect(rows.map((r) => r.action)).toEqual(["wish.create"]);
    expect(rows[0]?.targetLabel).toBe("Habanada");
    expect(w).toMatchObject({ form: "seeds", from_month: "2030-03", ready: false, got_at: null });
    expect(((await ok("GET", `/api/wishes/${w.id}`)) as Wish).id).toBe(w.id);

    rows = await newRows(async () => {
      const p = (await ok("PATCH", `/api/wishes/${w.id}`, { form: "plant", from_month: null })) as Wish;
      expect(p).toMatchObject({ form: "plant", from_month: null, ready: true });
    });
    expect(rows.map((r) => r.action)).toEqual(["wish.update"]);

    rows = await newRows(async () => {
      expect(await ok("DELETE", `/api/wishes/${w.id}`)).toEqual({ deleted: true });
    });
    expect(rows.map((r) => r.action)).toEqual(["wish.delete"]);
    expect((await api("GET", `/api/wishes/${w.id}`)).statusCode).toBe(404);
  });

  it("labels a free-text wish by what was written, and refuses unknown species and bad links", async () => {
    const rows = await newRows(async () => {
      await addWish({ species_id: undefined, species_text: "Moon flower", cultivar: undefined });
    });
    expect(rows[0]?.targetLabel).toBe("Moon flower");
    const bad = await api("POST", "/api/wishes", { species_id: "nope" });
    expect(bad.statusCode).toBe(400);
    expect((await api("POST", "/api/wishes", { species_text: "x", link: "javascript:alert(1)" })).statusCode).toBe(400);
  });

  it("refuses a patch that leaves no name or both species fields", async () => {
    const w = await addWish({ cultivar: undefined });
    const none = await api("PATCH", `/api/wishes/${w.id}`, { species_id: null });
    expect(none.statusCode).toBe(400);
    expect(message(none)).toBe(WISH_MESSAGES.needsName);
    const both = await api("PATCH", `/api/wishes/${w.id}`, { species_id: "capsicum-chinense", species_text: "Other" });
    expect(both.statusCode).toBe(400);
    expect(message(both)).toBe(WISH_MESSAGES.bothSpecies);
    expect(((await ok("GET", `/api/wishes/${w.id}`)) as Wish).species_text).toBeNull();
  });

  it("setting one species field and leaving the other out swaps them", async () => {
    const w = await addWish({ species_id: undefined, species_text: "Dwarf fig" });
    const linked = (await ok("PATCH", `/api/wishes/${w.id}`, { species_id: "capsicum-annuum" })) as Wish;
    expect(linked).toMatchObject({ species_id: "capsicum-annuum", species_text: null });
    const typed = (await ok("PATCH", `/api/wishes/${w.id}`, { species_text: "Fig" })) as Wish;
    expect(typed).toMatchObject({ species_id: null, species_text: "Fig" });
  });

  it("orders Ready (newest first), then Waiting", async () => {
    const before = new Set((await list("?include_got=true")).map((w) => w.id));
    const future = await addWish({ cultivar: "Future", from_month: "2099-01" });
    const past = await addWish({ cultivar: "Past", from_month: "2020-01" });
    const none = await addWish({ cultivar: "None" });
    const mine = (await list()).filter((w) => !before.has(w.id));
    expect(mine.map((w) => w.id)).toEqual([none.id, past.id, future.id]);
    expect(mine.map((w) => w.ready)).toEqual([true, true, false]);
  });

  it("orders two waiting wishes soonest month first", async () => {
    const before = new Set((await list("?include_got=true")).map((w) => w.id));
    const later = await addWish({ cultivar: "Later", from_month: "2099-06" });
    const sooner = await addWish({ cultivar: "Sooner", from_month: "2098-02" });
    const mine = (await list()).filter((w) => !before.has(w.id));
    expect(mine.map((w) => w.id)).toEqual([sooner.id, later.id]);
  });

  it("judges ready in the Settings timezone, across a month boundary", async () => {
    // 23:30 UTC on 30 November is already 1 December in Warsaw.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T23:30:00Z"));
    try {
      await ok("PATCH", "/api/settings", { timezone: "UTC" });
      const dec = await addWish({ from_month: "2026-12" });
      expect(dec.ready).toBe(false);
      await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
      expect(((await ok("GET", `/api/wishes/${dec.id}`)) as Wish).ready).toBe(true);
      expect((await addWish({ from_month: "2027-01" })).ready).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a month or a date outside years 1900–2199 with a readable 400", async () => {
    const bad = await api("POST", "/api/wishes", { species_text: "x", from_month: "0000-03" });
    expect(bad.statusCode).toBe(400);
    expect(JSON.stringify(bad.json())).toContain("Use YYYY-MM");
    const w = await addWish();
    expect((await api("PATCH", `/api/wishes/${w.id}`, { from_month: "0000-03" })).statusCode).toBe(400);
    const packet = await api("POST", "/api/packets", {
      species_id: "capsicum-chinense",
      count_kind: "unknown",
      bought_on: "0000-01-01",
    });
    expect(packet.statusCode).toBe(400);
  });

  it("got hides the wish from the default list; twice is 409; back reopens it", async () => {
    const w = await addWish({ form: "seeds" });
    const pk = await addPacket();
    let rows = await newRows(async () => {
      const got = (await ok("POST", `/api/wishes/${w.id}/got`, { packet_id: pk.id })) as Wish;
      expect(got.got_at).not.toBeNull();
      expect(got.got_packet_id).toBe(pk.id);
    });
    expect(rows.map((r) => r.action)).toEqual(["wish.got"]);
    expect((await list()).some((x) => x.id === w.id)).toBe(false);
    expect((await list("?include_got=true")).some((x) => x.id === w.id)).toBe(true);

    const again = await api("POST", `/api/wishes/${w.id}/got`, { packet_id: pk.id });
    expect(again.statusCode).toBe(409);
    expect(message(again)).toBe(WISH_MESSAGES.alreadyGot);

    rows = await newRows(async () => {
      const back = (await ok("POST", `/api/wishes/${w.id}/back`)) as Wish;
      expect(back).toMatchObject({ got_at: null, got_packet_id: null, got_plant_id: null });
    });
    expect(rows.map((r) => r.action)).toEqual(["wish.back"]);
    expect((await list()).some((x) => x.id === w.id)).toBe(true);
    const open = await api("POST", `/api/wishes/${w.id}/back`);
    expect(open.statusCode).toBe(409);
    expect(message(open)).toBe(WISH_MESSAGES.notGot);
  });

  it("refuses a missing packet or plant, a wrong form, and both ids", async () => {
    const w = await addWish({ form: "plant" });
    const pk = await addPacket();
    const mismatch = await api("POST", `/api/wishes/${w.id}/got`, { packet_id: pk.id });
    expect(mismatch.statusCode).toBe(400);
    expect(message(mismatch)).toBe(WISH_MESSAGES.formMismatch("plant"));
    const ghost = "00000000-0000-4000-8000-000000000000";
    expect((await api("POST", `/api/wishes/${w.id}/got`, { plant_id: ghost })).statusCode).toBe(400);
    expect((await api("POST", `/api/wishes/${w.id}/got`, { packet_id: ghost })).statusCode).toBe(400);
    expect((await api("POST", `/api/wishes/${w.id}/got`, { packet_id: pk.id, plant_id: ghost })).statusCode).toBe(400);
    expect(((await ok("GET", `/api/wishes/${w.id}`)) as Wish).got_at).toBeNull();
  });

  it("stays got, with no link, when the packet it became is deleted", async () => {
    const w = await addWish();
    const pk = await addPacket();
    await ok("POST", `/api/wishes/${w.id}/got`, { packet_id: pk.id });
    await ok("DELETE", `/api/packets/${pk.id}`);
    const after = (await ok("GET", `/api/wishes/${w.id}`)) as Wish;
    expect(after.got_at).not.toBeNull();
    expect(after.got_packet_id).toBeNull();
  });

  it("got with a plant_id works for a plant wish", async () => {
    const w = await addWish({ form: "plant" });
    const pl = (await plant(null)) as { id: string };
    const got = (await ok("POST", `/api/wishes/${w.id}/got`, { plant_id: pl.id })) as Wish;
    expect(got).toMatchObject({ got_plant_id: pl.id, got_packet_id: null });
    expect(got.got_at).not.toBeNull();
  });

  it("checks the wish before the packet or plant: got is 409 and a wrong form is 400, even with a missing one", async () => {
    const ghost = "00000000-0000-4000-8000-000000000000";
    const w = await addWish();
    await ok("POST", `/api/wishes/${w.id}/got`, { packet_id: (await addPacket()).id });
    const got = await api("POST", `/api/wishes/${w.id}/got`, { packet_id: ghost });
    expect(got.statusCode).toBe(409);
    const plantWish = await addWish({ form: "plant" });
    const wrong = await api("POST", `/api/wishes/${plantWish.id}/got`, { packet_id: ghost });
    expect(message(wrong)).toBe(WISH_MESSAGES.formMismatch("plant"));
  });

  it("a packet deleted while it is being linked is a 400, not a 500", async () => {
    const w = await addWish();
    const pk = await addPacket();
    let res: Awaited<ReturnType<typeof api>> | undefined;
    await t.db.transaction(async (tx) => {
      await tx.delete(seedPacket).where(eq(seedPacket.id, pk.id));
      const pending = api("POST", `/api/wishes/${w.id}/got`, { packet_id: pk.id }).then((r) => {
        res = r;
      });
      await new Promise((r) => setTimeout(r, 300));
      expect(res).toBeUndefined(); // waiting on the packet's lock
      void pending;
    });
    await vi.waitFor(() => expect(res).toBeDefined());
    expect(res!.statusCode).toBe(400);
    expect(message(res!)).toBe("No such packet");
    expect(((await ok("GET", `/api/wishes/${w.id}`)) as Wish).got_at).toBeNull();
  });

  it("a missing wish is 404 even with a bad packet", async () => {
    const res = await api("POST", "/api/wishes/00000000-0000-4000-8000-000000000000/got", {
      packet_id: "00000000-0000-4000-8000-000000000001",
    });
    expect(res.statusCode).toBe(404);
  });

  it("include_got lists Got last, latest first", async () => {
    const a = await addWish({ cultivar: "GotA" });
    const b = await addWish({ cultivar: "GotB" });
    await ok("POST", `/api/wishes/${a.id}/got`, { packet_id: (await addPacket()).id });
    await ok("POST", `/api/wishes/${b.id}/got`, { packet_id: (await addPacket()).id });
    // Distinct got times (later than any other got here), so the order does not hang on two gets in one millisecond.
    await t.db
      .update(wish)
      .set({ gotAt: new Date("2099-01-01T10:00:00Z") })
      .where(eq(wish.id, a.id));
    await t.db
      .update(wish)
      .set({ gotAt: new Date("2099-01-02T10:00:00Z") })
      .where(eq(wish.id, b.id));
    const all = await list("?include_got=true");
    const got = all.filter((w) => w.got_at);
    expect(got.map((w) => w.id).slice(0, 2)).toEqual([b.id, a.id]);
    expect(all.findIndex((w) => w.got_at)).toBe(all.filter((w) => !w.got_at).length);
  });

  it("a patch that changes nothing records no activity", async () => {
    const w = await addWish({ source: "Market" });
    const rows = await newRows(async () => {
      await ok("PATCH", `/api/wishes/${w.id}`, { source: "Market", form: "seeds" });
      await ok("PATCH", `/api/wishes/${w.id}`, {});
    });
    expect(rows).toEqual([]);
  });

  it("refuses to change the form of a got wish", async () => {
    const w = await addWish();
    await ok("POST", `/api/wishes/${w.id}/got`, { packet_id: (await addPacket()).id });
    const res = await api("PATCH", `/api/wishes/${w.id}`, { form: "plant" });
    expect(res.statusCode).toBe(409);
    expect(message(res)).toBe(WISH_MESSAGES.formLocked);
    expect((await api("PATCH", `/api/wishes/${w.id}`, { form: "seeds", notes: "ok" })).statusCode).toBe(200);
  });
});

describe("add as packet or plant", () => {
  const packetBody = (wish_id: string) => ({ species_id: "capsicum-chinense", count_kind: "unknown", wish_id });
  const packetCount = async () => ((await ok("GET", "/api/packets")) as unknown[]).length;
  const find = async (id: string) => (await list("?include_got=true")).find((w) => w.id === id)!;

  it("creating a packet from a seeds wish marks it got", async () => {
    const w = await addWish({ form: "seeds" });
    let packet: { id: string } | undefined;
    const rows = await newRows(async () => {
      packet = (await ok("POST", "/api/packets", packetBody(w.id), 201)) as { id: string };
    });
    const after = await find(w.id);
    expect(after.got_packet_id).toBe(packet!.id);
    expect(after.got_at).not.toBeNull();
    expect(rows.map((r) => r.action).sort()).toEqual(["packet.create", "wish.got"]);
    expect(rows[0]!.groupId).not.toBeNull();
    expect(rows[0]!.groupId).toBe(rows[1]!.groupId);
  });

  it("creating a plant from a wish groups plant.create and wish.got", async () => {
    const w = await addWish({ form: "plant" });
    const rows = await newRows(() =>
      ok("POST", "/api/plants", { name: "P", species_id: "capsicum-chinense", origin: "bought", wish_id: w.id }, 201),
    );
    const mine = rows.filter((r) => r.action === "plant.create" || r.action === "wish.got");
    expect(mine.map((r) => r.action).sort()).toEqual(["plant.create", "wish.got"]);
    expect(mine[0]!.groupId).not.toBeNull();
    expect(mine[0]!.groupId).toBe(mine[1]!.groupId);
  });

  it("put back restores a written species linked when got, and logs both changes", async () => {
    const w = await addWish({ species_id: undefined, cultivar: undefined, species_text: "Spider lily" });
    let rows = await newRows(() => ok("POST", "/api/packets", packetBody(w.id), 201));
    const got = rows.find((r) => r.action === "wish.got")!;
    expect(got.data).toMatchObject({
      changes: { species_text: ["Spider lily", null], species_id: [null, "capsicum-chinense"] },
    });
    rows = await newRows(async () => {
      const back = (await ok("POST", `/api/wishes/${w.id}/back`)) as Wish;
      expect(back).toMatchObject({ species_id: null, species_text: "Spider lily", got_at: null });
    });
    expect(rows[0]?.data).toMatchObject({
      changes: { species_id: ["capsicum-chinense", null], species_text: [null, "Spider lily"] },
    });

    // Through /got too.
    await ok("POST", `/api/wishes/${w.id}/got`, { packet_id: (await addPacket()).id });
    expect(((await ok("POST", `/api/wishes/${w.id}/back`)) as Wish).species_text).toBe("Spider lily");
  });

  it("put back keeps a species the grower had picked, or picked after got", async () => {
    const picked = await addWish({ species_id: "capsicum-annuum", form: "seeds" });
    await ok("POST", "/api/packets", packetBody(picked.id), 201);
    expect(await ok("POST", `/api/wishes/${picked.id}/back`)).toMatchObject({ species_id: "capsicum-annuum" });

    const later = await addWish({ species_id: undefined, cultivar: undefined, species_text: "Hot one" });
    await ok("POST", "/api/packets", packetBody(later.id), 201);
    await ok("PATCH", `/api/wishes/${later.id}`, { species_id: "capsicum-annuum" });
    expect(await ok("POST", `/api/wishes/${later.id}/back`)).toMatchObject({
      species_id: "capsicum-annuum",
      species_text: null,
    });
  });

  it("a written species is linked to the packet's species when got", async () => {
    const w = await addWish({ species_id: undefined, species_text: "Habanero", form: "seeds" });
    await ok("POST", "/api/packets", packetBody(w.id), 201);
    expect(await find(w.id)).toMatchObject({ species_id: "capsicum-chinense", species_text: null });
  });

  it("a written species is linked to the plant's species when got, also through /got", async () => {
    const w = await addWish({ species_id: undefined, species_text: "Dwarf fig", form: "plant" });
    await ok(
      "POST",
      "/api/plants",
      { name: "Fig", species_id: "capsicum-annuum", origin: "bought", wish_id: w.id },
      201,
    );
    expect(await find(w.id)).toMatchObject({ species_id: "capsicum-annuum", species_text: null });

    const w2 = await addWish({ species_id: undefined, species_text: "Hot one", form: "seeds" });
    const p = await addPacket();
    await ok("POST", `/api/wishes/${w2.id}/got`, { packet_id: p.id });
    expect(await find(w2.id)).toMatchObject({ species_id: "capsicum-chinense", species_text: null });
  });

  it("a wish with a species keeps it when got", async () => {
    const w = await addWish({ species_id: "capsicum-annuum", form: "seeds" });
    await ok("POST", "/api/packets", packetBody(w.id), 201);
    expect(await find(w.id)).toMatchObject({ species_id: "capsicum-annuum", species_text: null });
  });

  it("creating a cutting from a cutting wish marks it got", async () => {
    const w = await addWish({ form: "cutting" });
    const p = (await ok(
      "POST",
      "/api/plants",
      { name: "Cut", species_id: "capsicum-chinense", origin: "cutting", wish_id: w.id },
      201,
    )) as { id: string };
    expect((await find(w.id)).got_plant_id).toBe(p.id);
  });

  it("a packet from a plant wish is refused and creates nothing", async () => {
    const w = await addWish({ form: "plant" });
    const before = await packetCount();
    const res = await api("POST", "/api/packets", packetBody(w.id));
    expect(res.statusCode).toBe(400);
    expect(message(res)).toBe(WISH_MESSAGES.formMismatch("plant"));
    expect(await packetCount()).toBe(before);
    expect((await find(w.id)).got_at).toBeNull();
  });

  it("a second create with the same wish is 409 and creates nothing", async () => {
    const w = await addWish({ form: "seeds" });
    await ok("POST", "/api/packets", packetBody(w.id), 201);
    const before = await packetCount();
    const res = await api("POST", "/api/packets", packetBody(w.id));
    expect(res.statusCode).toBe(409);
    expect(message(res)).toBe(WISH_MESSAGES.alreadyGot);
    expect(await packetCount()).toBe(before);
  });

  it("two creates at once: exactly one wins", async () => {
    const w = await addWish({ form: "seeds" });
    const before = await packetCount();
    const res = await Promise.all([
      api("POST", "/api/packets", packetBody(w.id)),
      api("POST", "/api/packets", packetBody(w.id)),
    ]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(await packetCount()).toBe(before + 1);
  });

  const plantCount = async () => ((await ok("GET", "/api/plants")) as unknown[]).length;
  const cuttingBody = (wish_id: string) => ({
    name: "Cut",
    species_id: "capsicum-chinense",
    origin: "cutting",
    wish_id,
  });

  it("a plant from a seeds wish is refused and creates nothing", async () => {
    const w = await addWish({ form: "seeds" });
    const before = await plantCount();
    const res = await api("POST", "/api/plants", cuttingBody(w.id));
    expect(res.statusCode).toBe(400);
    expect(message(res)).toBe(WISH_MESSAGES.formMismatch("seeds"));
    expect(await plantCount()).toBe(before);
    expect((await find(w.id)).got_at).toBeNull();
  });

  it("a plant from an already got wish is 409 and creates nothing", async () => {
    const w = await addWish({ form: "cutting" });
    await ok("POST", "/api/plants", cuttingBody(w.id), 201);
    const before = await plantCount();
    const res = await api("POST", "/api/plants", cuttingBody(w.id));
    expect(res.statusCode).toBe(409);
    expect(message(res)).toBe(WISH_MESSAGES.alreadyGot);
    expect(await plantCount()).toBe(before);
  });
});
