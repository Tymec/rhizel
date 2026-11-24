import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, journalEntry } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/**
 * Every route that changes data must leave the activity entries listed here (MB design §5.3, §7).
 * A new write route fails this test until it is added to CASES or, with a reason, to NOT_LOGGED.
 */

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

type Ids = Record<string, string>;
type Case = { setup?: () => Promise<Ids>; url: string | ((ids: Ids) => string); body?: ((ids: Ids) => unknown) | Record<string, unknown>; expect: string[] };

const api = async (method: string, url: string, payload?: unknown) => {
  const res = await t.app.inject({ method: method as "POST", url, headers: { cookie: t.cookie }, ...(payload !== undefined && { payload: payload as object }) });
  if (res.statusCode >= 300) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
  return res.statusCode === 204 ? null : res.json();
};
const uniq = (p: string) => `${p} ${randomUUID().slice(0, 8)}`;

// ---------------------------------------------------------------------------------------------- fixtures

const bucketContainer = { shape: "round_tapered", dims_mm: { top_d: 300, bottom_d: 260, h: 360 }, volume_l: 20 };
const grid = (rows: number, cols: number) => ({ type: "grid", rows, cols, pitch_mm: 125, pot_mm: 50, margin_mm: 20 });
const euroboxContainer = { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 };

const room = async () => (await api("POST", "/api/locations", { name: uniq("Room") })).id as string;
const rack = async () => (await api("POST", "/api/racks", { location_id: await room(), name: uniq("Rack") })).id as string;
const bucket = async () =>
  (await api("POST", "/api/systems", { location_id: await room(), type: "dwc", name: uniq("Bucket"), container: bucketContainer, layout: { type: "single" } })).id as string;
const eurobox = async () =>
  (await api("POST", "/api/systems", { location_id: await room(), type: "dwc", name: uniq("Eurobox"), container: euroboxContainer, layout: grid(2, 3) })).id as string;

const SPECIES = "capsicum-chinense";
const plantIn = async (where?: "site") => {
  const body: Record<string, unknown> = { name: uniq("Habanero"), species_id: SPECIES, origin: "bought", stage: "vegetative" };
  if (where === "site") body.target = { type: "site", id: (await api("GET", `/api/systems/${await bucket()}`)).sites[0].id };
  return (await api("POST", "/api/plants", body)).id as string;
};
const freeSite = async () => (await api("GET", `/api/systems/${await bucket()}`)).sites[0].id as string;
const withIssue = async () => {
  const id = await plantIn();
  const issue = (await api("POST", `/api/plants/${id}/health-issues`, { kind: "pest", name: "Aphids", severity: "low" })).id as string;
  return { id, issue };
};
const withJournal = async () => {
  const id = await plantIn();
  return { id, entry: (await api("POST", `/api/plants/${id}/journal`, { text: "First flower" })).id as string };
};
const withHarvest = async () => {
  const id = await plantIn();
  return { id, entry: (await api("POST", `/api/plants/${id}/harvests`, { count: 3 })).id as string };
};

const vesselIn = async () => (await api("POST", "/api/vessels", { location_id: await room(), name: uniq("Tray"), kind: "cube_tray", medium: "rockwool" })).id as string;
const batchIn = async () => (await api("POST", "/api/seed-batches", { vessel_id: await vesselIn(), species_id: SPECIES, sown_count: 10 })).id as string;

const customRule = async () => {
  const sys = await bucket();
  return { sys, rule: (await api("POST", "/api/care/rules", { scope_type: "system", scope_id: sys, kind: "custom", every_days: 7, text: uniq("Wipe lid") })).id as string };
};
const logged = async () => {
  const sys = await bucket();
  return { id: (await api("POST", "/api/maintenance", { scope_type: "system", scope_id: sys, kind: "top_up", data: { litres: 2 } })).id as string };
};

// ---------------------------------------------------------------------------------------------- the table

const CASES: Record<string, Case> = {
  "POST /api/locations": { url: "/api/locations", body: () => ({ name: uniq("Room") }), expect: ["location.create"] },
  "PATCH /api/locations/:id": { setup: async () => ({ id: await room() }), url: (i) => `/api/locations/${i.id}`, body: () => ({ name: uniq("Renamed") }), expect: ["location.update"] },
  "DELETE /api/locations/:id": { setup: async () => ({ id: await room() }), url: (i) => `/api/locations/${i.id}`, expect: ["location.delete"] },
  "POST /api/racks": { setup: async () => ({ room: await room() }), url: "/api/racks", body: (i) => ({ location_id: i.room, name: uniq("Rack") }), expect: ["rack.create"] },
  "PATCH /api/racks/:id": { setup: async () => ({ id: await rack() }), url: (i) => `/api/racks/${i.id}`, body: () => ({ name: uniq("Rack") }), expect: ["rack.update"] },
  "DELETE /api/racks/:id": { setup: async () => ({ id: await rack() }), url: (i) => `/api/racks/${i.id}`, expect: ["rack.delete"] },
  "POST /api/systems": {
    setup: async () => ({ room: await room() }),
    url: "/api/systems",
    body: (i) => ({ location_id: i.room, type: "dwc", name: uniq("Bucket"), container: bucketContainer, layout: { type: "single" } }),
    expect: ["system.create"],
  },
  "PATCH /api/systems/:id": { setup: async () => ({ id: await bucket() }), url: (i) => `/api/systems/${i.id}`, body: () => ({ name: uniq("Bucket") }), expect: ["system.update"] },
  "PUT /api/systems/:id/layout": { setup: async () => ({ id: await eurobox() }), url: (i) => `/api/systems/${i.id}/layout`, body: { layout: grid(2, 2) }, expect: ["system.layout"] },
  "POST /api/systems/:id/leak-test": { setup: async () => ({ id: await bucket() }), url: (i) => `/api/systems/${i.id}/leak-test`, body: { own_alarm: true }, expect: ["system.leak_test"] },
  "POST /api/systems/:id/retire": { setup: async () => ({ id: await bucket() }), url: (i) => `/api/systems/${i.id}/retire`, expect: ["system.retire"] },
  "POST /api/plants": { url: "/api/plants", body: () => ({ name: uniq("Habanero"), species_id: SPECIES, origin: "seed" }), expect: ["plant.create"] },
  "POST /api/plants/import": { url: "/api/plants/import", body: () => ({ text: `name,species\n${uniq("A")},pepper\n${uniq("B")},pepper\n` }), expect: ["plant.create", "plant.create"] },
  "PATCH /api/plants/:id": { setup: async () => ({ id: await plantIn() }), url: (i) => `/api/plants/${i.id}`, body: () => ({ name: uniq("Renamed") }), expect: ["plant.update"] },
  "POST /api/plants/:id/move": { setup: async () => ({ id: await plantIn(), site: await freeSite() }), url: (i) => `/api/plants/${i.id}/move`, body: (i) => ({ target: { type: "site", id: i.site } }), expect: ["plant.move"] },
  "POST /api/plants/:id/stage": { setup: async () => ({ id: await plantIn() }), url: (i) => `/api/plants/${i.id}/stage`, body: { stage: "flowering" }, expect: ["plant.stage"] },
  "POST /api/plants/:id/end": { setup: async () => ({ id: await plantIn("site") }), url: (i) => `/api/plants/${i.id}/end`, body: { status: "composted" }, expect: ["plant.end"] },
  "POST /api/plants/:id/harvests": { setup: async () => ({ id: await plantIn() }), url: (i) => `/api/plants/${i.id}/harvests`, body: { weight_g: 40 }, expect: ["harvest.add"] },
  "PATCH /api/plants/:id/harvests/:entryId": { setup: withHarvest, url: (i) => `/api/plants/${i.id}/harvests/${i.entry}`, body: { count: 4 }, expect: ["harvest.update"] },
  "DELETE /api/plants/:id/harvests/:entryId": { setup: withHarvest, url: (i) => `/api/plants/${i.id}/harvests/${i.entry}`, expect: ["harvest.delete"] },
  "POST /api/plants/:id/health-issues": { setup: async () => ({ id: await plantIn() }), url: (i) => `/api/plants/${i.id}/health-issues`, body: { kind: "pest", name: "Thrips", severity: "medium" }, expect: ["health_issue.add"] },
  "POST /api/plants/:id/health-issues/:issueId/treatments": { setup: withIssue, url: (i) => `/api/plants/${i.id}/health-issues/${i.issue}/treatments`, body: { what: "Neem oil" }, expect: ["treatment.add"] },
  "DELETE /api/plants/:id/health-issues/:issueId/treatments/:entryId": {
    setup: async () => {
      const w = await withIssue();
      return { ...w, entry: (await api("POST", `/api/plants/${w.id}/health-issues/${w.issue}/treatments`, { what: "Soap" })).id };
    },
    url: (i) => `/api/plants/${i.id}/health-issues/${i.issue}/treatments/${i.entry}`,
    expect: ["treatment.delete"],
  },
  "POST /api/plants/:id/health-issues/:issueId/resolve": { setup: withIssue, url: (i) => `/api/plants/${i.id}/health-issues/${i.issue}/resolve`, body: {}, expect: ["health_issue.resolve"] },
  "POST /api/plants/:id/health-scores": { setup: async () => ({ id: await plantIn() }), url: (i) => `/api/plants/${i.id}/health-scores`, body: { score: 4 }, expect: ["health_score.add"] },
  "DELETE /api/plants/:id/health-scores/:entryId": {
    setup: async () => {
      const id = await plantIn();
      return { id, entry: (await api("POST", `/api/plants/${id}/health-scores`, { score: 2 })).id };
    },
    url: (i) => `/api/plants/${i.id}/health-scores/${i.entry}`,
    expect: ["health_score.delete"],
  },
  "POST /api/plants/:id/journal": { setup: async () => ({ id: await plantIn() }), url: (i) => `/api/plants/${i.id}/journal`, body: { text: "Looks happy" }, expect: ["journal.add"] },
  "PATCH /api/plants/:id/journal/:entryId": { setup: withJournal, url: (i) => `/api/plants/${i.id}/journal/${i.entry}`, body: { text: "Second flower" }, expect: ["journal.update"] },
  "DELETE /api/plants/:id/journal/:entryId": { setup: withJournal, url: (i) => `/api/plants/${i.id}/journal/${i.entry}`, expect: ["journal.delete"] },
  "POST /api/plants/:id/journal/:entryId/restore": {
    setup: async () => {
      const w = await withJournal();
      await api("DELETE", `/api/plants/${w.id}/journal/${w.entry}`);
      return w;
    },
    url: (i) => `/api/plants/${i.id}/journal/${i.entry}/restore`,
    expect: ["journal.restore"],
  },
  "POST /api/vessels": { setup: async () => ({ room: await room() }), url: "/api/vessels", body: (i) => ({ location_id: i.room, name: uniq("Tray"), kind: "jar", medium: "water" }), expect: ["vessel.create"] },
  "PATCH /api/vessels/:id": { setup: async () => ({ id: await vesselIn() }), url: (i) => `/api/vessels/${i.id}`, body: () => ({ name: uniq("Tray") }), expect: ["vessel.update"] },
  "POST /api/seed-batches": { setup: async () => ({ v: await vesselIn() }), url: "/api/seed-batches", body: (i) => ({ vessel_id: i.v, species_id: SPECIES, sown_count: 6 }), expect: ["batch.create"] },
  "PATCH /api/seed-batches/:id": { setup: async () => ({ id: await batchIn() }), url: (i) => `/api/seed-batches/${i.id}`, body: { status: "done" }, expect: ["batch.update"] },
  "POST /api/seed-batches/:id/counts": { setup: async () => ({ id: await batchIn() }), url: (i) => `/api/seed-batches/${i.id}/counts`, body: { sprouted: 7, alive: 7 }, expect: ["batch.count"] },
  "POST /api/seed-batches/:id/graduate": {
    setup: async () => ({ id: await batchIn() }),
    url: (i) => `/api/seed-batches/${i.id}/graduate`,
    body: () => ({ plants: [{ name: uniq("Seedling") }, { name: uniq("Seedling") }] }),
    expect: ["batch.graduate", "plant.create", "plant.create"],
  },
  "POST /api/maintenance": { setup: async () => ({ sys: await bucket() }), url: "/api/maintenance", body: (i) => ({ scope_type: "system", scope_id: i.sys, kind: "top_up", data: { litres: 1.5 } }), expect: ["care.log"] },
  "DELETE /api/maintenance/:id": { setup: logged, url: (i) => `/api/maintenance/${i.id}`, expect: ["care.delete"] },
  "POST /api/readings": { setup: async () => ({ sys: await bucket() }), url: "/api/readings", body: (i) => ({ scope_type: "system", scope_id: i.sys, ph: 6 }), expect: ["reading.add"] },
  "DELETE /api/readings/:id": {
    setup: async () => {
      const sys = await bucket();
      return { id: (await api("POST", "/api/readings", { scope_type: "system", scope_id: sys, ec: 1.4 })).entry_id };
    },
    url: (i) => `/api/readings/${i.id}`,
    expect: ["reading.delete"],
  },
  "POST /api/care/rules": { setup: async () => ({ sys: await bucket() }), url: "/api/care/rules", body: (i) => ({ scope_type: "system", scope_id: i.sys, kind: "custom", every_days: 3, text: "Check tubing" }), expect: ["rule.create"] },
  "PATCH /api/care/rules/:id": { setup: async () => ({ id: (await customRule()).rule }), url: (i) => `/api/care/rules/${i.id}`, body: { every_days: 10 }, expect: ["rule.update"] },
  "DELETE /api/care/rules/:id": { setup: async () => ({ id: (await customRule()).rule }), url: (i) => `/api/care/rules/${i.id}`, expect: ["rule.delete"] },
  "POST /api/tasks/:id/done": { setup: async () => ({ id: `rule:${(await customRule()).rule}` }), url: (i) => `/api/tasks/${i.id}/done`, body: {}, expect: ["task.done"] },
  "POST /api/tasks/:id/snooze": { setup: async () => ({ id: `rule:${(await customRule()).rule}` }), url: (i) => `/api/tasks/${i.id}/snooze`, body: { days: 2 }, expect: ["task.snooze"] },
  "POST /api/tasks/:id/skip": { setup: async () => ({ id: `rule:${(await customRule()).rule}` }), url: (i) => `/api/tasks/${i.id}/skip`, expect: ["task.skip"] },
};

/** Changes nothing the log is about (MB design §5.3). */
const NOT_LOGGED = new Set([
  "POST /api/auth/login",
  "POST /api/auth/logout",
  "POST /api/plants/import/preview",
  "POST /api/notify/targets/:id/test",
  "POST /api/notify/heartbeat/test",
  "POST /api/notify/push/devices/:id/test",
  "POST /api/notify/push/test",
  "POST /api/notify/push/resubscribe",
]);

/** Routes whose area isn't wired yet (plan MB-1 tasks 4–7). Emptied and removed by task 7. */
const PENDING = new Set([
  "POST /api/species",
  "PUT /api/species/:id",
  "POST /api/notify/targets",
  "PATCH /api/notify/targets/:id",
  "DELETE /api/notify/targets/:id",
  "PUT /api/notify/heartbeat",
  "POST /api/notify/push/devices",
  "PATCH /api/notify/push/devices/:id",
  "DELETE /api/notify/push/devices/:id",
  "POST /api/photos",
  "PATCH /api/photos/:id",
  "DELETE /api/photos/:id",
  "PATCH /api/settings",
]);

const ids = async () => new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
/** Runs fn and returns the activity rows it added. */
async function added(fn: () => Promise<unknown>) {
  const before = await ids();
  await fn();
  return (await t.db.select().from(activity)).filter((r) => !before.has(r.id));
}

describe("activity coverage", () => {
  it("every write route is logged, pending, or on the not-logged list", () => {
    const missing = t.app.writeRoutes.filter((r) => !(r in CASES) && !NOT_LOGGED.has(r) && !PENDING.has(r));
    expect(missing).toEqual([]);
  });

  it("the lists name only routes that exist", () => {
    const real = new Set(t.app.writeRoutes);
    expect([...Object.keys(CASES), ...NOT_LOGGED, ...PENDING].filter((r) => !real.has(r))).toEqual([]);
  });

  for (const [route, c] of Object.entries(CASES)) {
    it(`${route} → ${c.expect.join(", ")}`, async () => {
      const [method] = route.split(" ");
      const i = (await c.setup?.()) ?? {};
      const url = typeof c.url === "function" ? c.url(i) : c.url;
      const body = typeof c.body === "function" ? c.body(i) : c.body;
      const rows = await added(() => api(method!, url, body));
      expect(rows.map((r) => r.action).sort()).toEqual([...c.expect].sort());
      expect(rows.every((r) => r.actorType === "user" && r.actorLabel === "You")).toBe(true);
    });
  }
});

describe("what doesn't make an entry", () => {
  it("an empty PATCH or one that changes nothing", async () => {
    const name = uniq("Same");
    const { id } = await api("POST", "/api/locations", { name });
    expect(await added(() => api("PATCH", `/api/locations/${id}`, {}))).toEqual([]);
    expect(await added(() => api("PATCH", `/api/locations/${id}`, { name }))).toEqual([]);
  });

  it("a rejected write", async () => {
    const name = uniq("Taken");
    await api("POST", "/api/locations", { name });
    expect(await added(() => api("POST", "/api/locations", { name }).catch(() => null))).toEqual([]);
  });
});

describe("labels are kept from the time", () => {
  it("renaming a room doesn't change its older entries", async () => {
    const name = uniq("Old name");
    const rows = await added(() => api("POST", "/api/locations", { name }));
    await api("PATCH", `/api/locations/${rows[0]!.targetId}`, { name: uniq("New name") });
    const [created] = await t.db.select().from(activity).where(eq(activity.id, rows[0]!.id));
    expect(created!.targetLabel).toBe(name);
  });

  it("an update entry holds before → after", async () => {
    const { id } = await api("POST", "/api/locations", { name: "Before" });
    const [row] = await added(() => api("PATCH", `/api/locations/${id}`, { name: "After" }));
    expect(row!.data).toEqual({ changes: { name: ["Before", "After"] } });
    expect(row!.placeId).toBe(id);
  });
});

describe("plants", () => {
  it("an import is one group", async () => {
    const rows = await added(() => api("POST", "/api/plants/import", { text: `name,species\n${uniq("A")},pepper\n${uniq("B")},pepper\n${uniq("C")},pepper\n` }));
    expect(rows.length).toBe(3);
    expect(rows[0]!.groupId).not.toBeNull();
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
  });

  it("a refused move (the plant has ended) leaves no entry", async () => {
    const id = await plantIn();
    await api("POST", `/api/plants/${id}/end`, { status: "dead" });
    const site = await freeSite();
    expect(await added(() => api("POST", `/api/plants/${id}/move`, { target: { type: "site", id: site } }).catch(() => null))).toEqual([]);
  });

  it("a move names where from and where to, with the room", async () => {
    const id = await plantIn("site");
    const site = await freeSite();
    const [row] = await added(() => api("POST", `/api/plants/${id}/move`, { target: { type: "site", id: site } }));
    expect((row!.data as { from: { type: string } }).from.type).toBe("system");
    expect((row!.data as { to: { type: string } }).to.type).toBe("system");
    expect(row!.placeId).not.toBeNull();
  });

  it("a deleted journal entry keeps the start of its text", async () => {
    const w = await withJournal();
    const [row] = await added(() => api("DELETE", `/api/plants/${w.id}/journal/${w.entry}`));
    expect(row).toMatchObject({ action: "journal.delete", entryType: "journal", entryId: w.entry, data: { text: "First flower" } });
  });

  it("purging old deleted entries is logged once, as the system", async () => {
    const w = await withJournal();
    await api("DELETE", `/api/plants/${w.id}/journal/${w.entry}`);
    await t.db.update(journalEntry).set({ deletedAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(journalEntry.id, w.entry));
    const other = await withJournal();
    const rows = await added(() => api("DELETE", `/api/plants/${other.id}/journal/${other.entry}`));
    const purge = rows.find((r) => r.action === "journal.purge");
    expect(purge).toMatchObject({ actorType: "system", actorLabel: "Journal clean-up" });
    expect((purge!.data as { count: number }).count).toBeGreaterThanOrEqual(1);
  });
});

describe("propagation", () => {
  it("graduating is one group: the batch and each new plant", async () => {
    const id = await batchIn();
    const rows = await added(() => api("POST", `/api/seed-batches/${id}/graduate`, { plants: [{ name: uniq("S") }, { name: uniq("S") }] }));
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
    expect(rows[0]!.groupId).not.toBeNull();
    const grad = rows.find((r) => r.action === "batch.graduate")!;
    expect(grad).toMatchObject({ targetType: "batch", targetLabel: "Hot pepper", data: { plants: 2 } });
    expect(grad.placeId).not.toBeNull();
  });
});

describe("the reading check", () => {
  const read = (sys: string, ph: number) => added(() => api("POST", "/api/readings", { scope_type: "system", scope_id: sys, ph }));

  it("opens, updates and closes adjust tasks as the automation, grouped with the reading", async () => {
    const sys = await bucket();
    const site = (await api("GET", `/api/systems/${sys}`)).sites[0].id;
    await api("POST", "/api/plants", { name: uniq("Chilli"), species_id: SPECIES, origin: "bought", stage: "vegetative", target: { type: "site", id: site } });

    const first = await read(sys, 6.9);
    const reading = first.find((r) => r.action === "reading.add")!;
    const open = first.find((r) => r.action === "task.open")!;
    expect(reading).toMatchObject({ actorType: "user" });
    expect(open).toMatchObject({ actorType: "automation", actorLabel: "Reading check", entryType: "task", targetType: "system" });
    expect(open.groupId).toBe(reading.groupId);
    expect(open.reason).toMatchObject({ metric: "ph", value: 6.9, range: { min: 5.8, max: 6.3 } });

    const second = await read(sys, 7.2);
    expect(second.map((r) => r.action).sort()).toEqual(["reading.add", "task.update"]);

    const third = await read(sys, 6);
    expect(third.map((r) => r.action).sort()).toEqual(["reading.add", "task.close"]);

    // A bad reading opens it again; deleting that reading closes it, since the one before is fine.
    const again = await read(sys, 7);
    const entry = again.find((r) => r.action === "reading.add")!.entryId!;
    const undo = await added(() => api("DELETE", `/api/readings/${entry}`));
    expect(undo.map((r) => `${r.action}:${r.actorType}`).sort()).toEqual(["reading.delete:user", "task.close:automation"]);
    expect(new Set(undo.map((r) => r.groupId)).size).toBe(1);
  });

  it("a task done is one entry pointing at its care log", async () => {
    const { rule } = await customRule();
    const [row] = await added(() => api("POST", `/api/tasks/rule:${rule}/done`, {}));
    expect(row).toMatchObject({ action: "task.done", entryType: "maintenance", data: { kind: "custom", task_id: `rule:${rule}` } });
  });
});
