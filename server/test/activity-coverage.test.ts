import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { addMaintenance } from "../src/care/logs.js";
import { activity, alert, cameraStill, journalEntry, sample, task } from "../src/db/schema.js";
import { syncBuiltinSpecies } from "../src/species/sync.js";
import { type FakeCamera, fakeCamera, testNet } from "./cameraHelpers.js";
import { makeTestApp, SPECIES_DATA_DIR, type TestApp } from "./helpers.js";
import { nodeId, potMeta, potNode, seedMeta, unitMeta } from "./nodeHelpers.js";

/**
 * Every route that changes data must leave the activity entries listed here (MB design §5.3, §7).
 * A new write route fails this test until it is added to CASES or, with a reason, to NOT_LOGGED.
 */

let t: TestApp;
let cam: FakeCamera;
beforeAll(async () => {
  cam = await fakeCamera();
  t = await makeTestApp({ species: true, nodes: true, cameras: { net: testNet() } });
  t.app.config.appriseUrl = "http://127.0.0.1:9/apprise"; // never called: creating a service needs it set
});
afterAll(async () => {
  await t?.close();
  await cam?.close();
});

type Ids = Record<string, string>;
type Case = {
  setup?: () => Promise<Ids>;
  url?: string | ((ids: Ids) => string);
  body?: ((ids: Ids) => unknown) | Record<string, unknown>;
  /** For requests api() can't make (multipart). */
  call?: (ids: Ids) => Promise<unknown>;
  expect: string[];
  /** Who the entries are by, when not the grower ("You"): the label of the key the case made. */
  by?: string;
};

const api = async (method: string, url: string, payload?: unknown) => {
  const res = await t.app.inject({
    method: method as "POST",
    url,
    headers: { cookie: t.cookie },
    ...(payload !== undefined && { payload: payload as object }),
  });
  if (res.statusCode >= 300) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
  return res.statusCode === 204 ? null : res.json();
};
const uniq = (p: string) => `${p} ${randomUUID().slice(0, 8)}`;

// ---------------------------------------------------------------------------------------------- fixtures

const bucketContainer = { shape: "round_tapered", dims_mm: { top_d: 300, bottom_d: 260, h: 360 }, volume_l: 20 };
const grid = (rows: number, cols: number) => ({ type: "grid", rows, cols, pitch_mm: 125, pot_mm: 50, margin_mm: 20 });
const euroboxContainer = { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 };

const room = async () => (await api("POST", "/api/locations", { name: uniq("Room") })).id as string;
const rack = async () =>
  (await api("POST", "/api/racks", { location_id: await room(), name: uniq("Rack") })).id as string;
const anArea = async () =>
  (await api("POST", "/api/areas", { location_id: await room(), name: uniq("Shelf") })).id as string;
const bucket = async () =>
  (
    await api("POST", "/api/systems", {
      location_id: await room(),
      type: "dwc",
      name: uniq("Bucket"),
      container: bucketContainer,
      layout: { type: "single" },
    })
  ).id as string;
const eurobox = async () =>
  (
    await api("POST", "/api/systems", {
      location_id: await room(),
      type: "dwc",
      name: uniq("Eurobox"),
      container: euroboxContainer,
      layout: grid(2, 3),
    })
  ).id as string;

const SPECIES = "capsicum-chinense";
const plantIn = async (where?: "site") => {
  const body: Record<string, unknown> = {
    name: uniq("Habanero"),
    species_id: SPECIES,
    origin: "bought",
    stage: "vegetative",
  };
  if (where === "site")
    body.target = { type: "site", id: (await api("GET", `/api/systems/${await bucket()}`)).sites[0].id };
  return (await api("POST", "/api/plants", body)).id as string;
};
const freeSite = async () => (await api("GET", `/api/systems/${await bucket()}`)).sites[0].id as string;
const withIssue = async () => {
  const id = await plantIn();
  const issue = (
    await api("POST", `/api/plants/${id}/health-issues`, { kind: "pest", name: "Aphids", severity: "low" })
  ).id as string;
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

const vesselIn = async () =>
  (
    await api("POST", "/api/vessels", {
      location_id: await room(),
      name: uniq("Tray"),
      kind: "cube_tray",
      medium: "rockwool",
    })
  ).id as string;
const wishIn = async () =>
  (await api("POST", "/api/wishes", { species_id: SPECIES, cultivar: "Habanada" })).id as string;
const guideIn = async () =>
  (await api("POST", "/api/guides", { title: "Guide", covers: { type: "system", id: await bucket() } })).id as string;
const packetIn = async () =>
  (await api("POST", "/api/packets", { species_id: SPECIES, count_kind: "exact", count: 10 })).id as string;
const batchIn = async () =>
  (await api("POST", "/api/seed-batches", { vessel_id: await vesselIn(), packet_id: await packetIn(), sown_count: 10 }))
    .id as string;
const withBatchNote = async () => {
  const id = await batchIn();
  return { id, entry: (await api("POST", `/api/seed-batches/${id}/journal`, { text: "Sown thin" })).id as string };
};
const customRule = async () => {
  const sys = await bucket();
  return {
    sys,
    rule: (
      await api("POST", "/api/care/rules", {
        scope_type: "system",
        scope_id: sys,
        kind: "custom",
        every_days: 7,
        text: uniq("Wipe lid"),
      })
    ).id as string,
  };
};
/** A one-off reminder that is long late. */
const lateTask = async () => {
  const [row] = await t.db
    .insert(task)
    .values({ scopeType: "system", scopeId: await bucket(), kind: "clean", due: "2026-01-01", source: "one_off" })
    .returning();
  return row!.id;
};
/** A day a few days ahead. */
const soonDay = () => new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
const logged = async () => {
  const sys = await bucket();
  return {
    id: (
      await api("POST", "/api/maintenance", {
        scope_type: "system",
        scope_id: sys,
        kind: "top_up",
        data: { litres: 2 },
      })
    ).id as string,
  };
};

const speciesDoc = async (id: string) => {
  const { source: _s, edited: _e, ...doc } = await api("GET", "/api/species/capsicum-chinense");
  return { ...doc, id, names: { ...doc.names, common: uniq("Chilli") } };
};
const pushKeys = () => ({
  p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
  auth: randomBytes(16).toString("base64url"),
});
const device = async () =>
  (
    await api("POST", "/api/notify/push/devices", {
      endpoint: `https://push.example.test/${randomUUID()}`,
      keys: pushKeys(),
      label: uniq("Phone"),
    })
  ).id as string;
const targetIn = async () =>
  (
    await api("POST", "/api/notify/targets", {
      name: uniq("Gotify"),
      url: "gotify://example.test/secret",
      topics: ["digest"],
      enabled: true,
    })
  ).id as string;
/** The photo's upload in the app, or through add_photo's one-time link when `ticket` is given. */
async function uploadPhoto(ownerId: string, ticket?: string) {
  const data = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#4a7" } })
    .jpeg()
    .toBuffer();
  const boundary = `b${randomUUID()}`;
  const part = (name: string, v: string) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${v}\r\n`);
  const payload = Buffer.concat([
    ...(ticket ? [] : [part("owner_type", "plant"), part("owner_id", ownerId)]),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await t.app.inject({
    method: "POST",
    url: ticket ? `/mcp/photos/${ticket}` : "/api/photos",
    // The upload link needs no session: its token is the credential.
    headers: { ...(ticket ? {} : { cookie: t.cookie }), "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  if (res.statusCode !== 201) throw new Error(`upload → ${res.statusCode} ${res.body}`);
  return res.json().id as string;
}
const photoIn = async () => ({ id: await uploadPhoto(await plantIn()) });

// ---------------------------------------------------------------------------------------------- the table

const CASES: Record<string, Case> = {
  "POST /api/locations": { url: "/api/locations", body: () => ({ name: uniq("Room") }), expect: ["location.create"] },
  "PATCH /api/locations/:id": {
    setup: async () => ({ id: await room() }),
    url: (i) => `/api/locations/${i.id}`,
    body: () => ({ name: uniq("Renamed") }),
    expect: ["location.update"],
  },
  "DELETE /api/locations/:id": {
    setup: async () => ({ id: await room() }),
    url: (i) => `/api/locations/${i.id}`,
    expect: ["location.delete"],
  },
  "POST /api/racks": {
    setup: async () => ({ room: await room() }),
    url: "/api/racks",
    body: (i) => ({ location_id: i.room, name: uniq("Rack") }),
    expect: ["rack.create"],
  },
  "PATCH /api/racks/:id": {
    setup: async () => ({ id: await rack() }),
    url: (i) => `/api/racks/${i.id}`,
    body: () => ({ name: uniq("Rack") }),
    expect: ["rack.update"],
  },
  "DELETE /api/racks/:id": {
    setup: async () => ({ id: await rack() }),
    url: (i) => `/api/racks/${i.id}`,
    expect: ["rack.delete"],
  },
  "POST /api/areas": {
    setup: async () => ({ room: await room() }),
    url: "/api/areas",
    body: (i) => ({ location_id: i.room, name: uniq("Shelf"), kind: "shelf" }),
    expect: ["area.create"],
  },
  "PATCH /api/areas/:id": {
    setup: async () => ({ id: await anArea() }),
    url: (i) => `/api/areas/${i.id}`,
    body: () => ({ name: uniq("Sill"), kind: "windowsill" }),
    expect: ["area.update"],
  },
  "POST /api/areas/move": {
    setup: async () => {
      const r = await room();
      const a = (await api("POST", "/api/areas", { location_id: r, name: uniq("Shelf") })).id as string;
      const v = (
        await api("POST", "/api/vessels", { location_id: r, name: uniq("Tray"), kind: "jar", medium: "water" })
      ).id as string;
      return { area: a, vessel: v };
    },
    url: "/api/areas/move",
    body: (i) => ({ area_id: i.area, items: [{ type: "vessel", id: i.vessel }] }),
    expect: ["area.move"],
  },
  "DELETE /api/areas/:id": {
    setup: async () => ({ id: await anArea() }),
    url: (i) => `/api/areas/${i.id}`,
    expect: ["area.delete"],
  },
  "POST /api/systems": {
    setup: async () => ({ room: await room() }),
    url: "/api/systems",
    body: (i) => ({
      location_id: i.room,
      type: "dwc",
      name: uniq("Bucket"),
      container: bucketContainer,
      layout: { type: "single" },
    }),
    expect: ["system.create"],
  },
  "PATCH /api/systems/:id": {
    setup: async () => ({ id: await bucket() }),
    url: (i) => `/api/systems/${i.id}`,
    body: () => ({ name: uniq("Bucket") }),
    expect: ["system.update"],
  },
  "POST /api/alerts/:id/ack": {
    setup: async () => {
      const s = await bucket();
      const [a] = await t.db
        .insert(alert)
        .values({
          scopeType: "system",
          scopeId: s,
          kind: "out_of_range",
          metric: "air_c",
          severity: "warning",
          openedAt: new Date(),
        })
        .returning();
      return { id: a!.id };
    },
    url: (i) => `/api/alerts/${i.id}/ack`,
    expect: ["alert.ack"],
  },
  "PUT /api/systems/:id/targets": {
    setup: async () => ({ id: await bucket() }),
    url: (i) => `/api/systems/${i.id}/targets`,
    body: { ph: { min: 5.8, max: 6.2 } },
    expect: ["target.set"],
  },
  "PUT /api/systems/:id/layout": {
    setup: async () => ({ id: await eurobox() }),
    url: (i) => `/api/systems/${i.id}/layout`,
    body: { layout: grid(2, 2) },
    expect: ["system.layout"],
  },
  "POST /api/systems/:id/leak-test": {
    setup: async () => ({ id: await bucket() }),
    url: (i) => `/api/systems/${i.id}/leak-test`,
    body: { own_alarm: true },
    expect: ["system.leak_test"],
  },
  "POST /api/systems/:id/retire": {
    setup: async () => ({ id: await bucket() }),
    url: (i) => `/api/systems/${i.id}/retire`,
    expect: ["system.retire"],
  },
  "POST /api/plants": {
    url: "/api/plants",
    body: () => ({ name: uniq("Habanero"), species_id: SPECIES, origin: "seed" }),
    expect: ["plant.create"],
  },
  "POST /api/plants/import": {
    url: "/api/plants/import",
    body: () => ({ text: `name,species\n${uniq("A")},pepper\n${uniq("B")},pepper\n` }),
    expect: ["plant.create", "plant.create"],
  },
  "PATCH /api/plants/:id": {
    setup: async () => ({ id: await plantIn() }),
    url: (i) => `/api/plants/${i.id}`,
    body: () => ({ name: uniq("Renamed") }),
    expect: ["plant.update"],
  },
  "POST /api/plants/:id/dry-level/accept": {
    setup: async () => {
      const p = await potNode(t, { potType: "soil_pot" });
      // The probe has been on this pot for a month (only its readings since then count).
      await t.db.execute(sql`UPDATE binding SET valid_from = now() - interval '30 days' WHERE node_id = ${p.nodeId}`);
      for (let i = 1; i <= 5; i++) {
        const water = new Date(Date.now() - i * 86_400_000);
        await t.db.insert(sample).values({
          time: new Date(water.getTime() - 1_800_000),
          nodeId: p.nodeId,
          entityId: "soil_moisture",
          value: 45,
        });
        await withActor(USER, () =>
          t.db.transaction((tx) =>
            addMaintenance(tx, { scope_type: "system", scope_id: p.systemId, kind: "water", at: water.toISOString() }),
          ),
        );
      }
      return { id: p.plantId! };
    },
    url: (i) => `/api/plants/${i.id}/dry-level/accept`,
    body: () => ({}),
    expect: ["plant.dry_level"],
  },
  "POST /api/plants/:id/dry-level/dismiss": {
    setup: async () => {
      const p = await potNode(t, { potType: "soil_pot" });
      // The probe has been on this pot for a month (only its readings since then count).
      await t.db.execute(sql`UPDATE binding SET valid_from = now() - interval '30 days' WHERE node_id = ${p.nodeId}`);
      for (let i = 1; i <= 5; i++) {
        const water = new Date(Date.now() - i * 86_400_000);
        await t.db.insert(sample).values({
          time: new Date(water.getTime() - 1_800_000),
          nodeId: p.nodeId,
          entityId: "soil_moisture",
          value: 45,
        });
        await withActor(USER, () =>
          t.db.transaction((tx) =>
            addMaintenance(tx, { scope_type: "system", scope_id: p.systemId, kind: "water", at: water.toISOString() }),
          ),
        );
      }
      return { id: p.plantId! };
    },
    url: (i) => `/api/plants/${i.id}/dry-level/dismiss`,
    body: () => ({}),
    expect: ["plant.dry_level"],
  },
  "POST /api/plants/:id/move": {
    setup: async () => ({ id: await plantIn(), site: await freeSite() }),
    url: (i) => `/api/plants/${i.id}/move`,
    body: (i) => ({ target: { type: "site", id: i.site } }),
    expect: ["plant.move"],
  },
  "POST /api/plants/:id/stage": {
    setup: async () => ({ id: await plantIn() }),
    url: (i) => `/api/plants/${i.id}/stage`,
    body: { stage: "flowering" },
    expect: ["plant.stage"],
  },
  "POST /api/plants/:id/recovery": {
    setup: async () => ({ id: await plantIn("site") }),
    url: (i) => `/api/plants/${i.id}/recovery`,
    body: { action: "start" },
    expect: ["plant.recovery_start"],
  },
  "POST /api/plants/:id/end": {
    setup: async () => ({ id: await plantIn("site") }),
    url: (i) => `/api/plants/${i.id}/end`,
    body: { status: "composted" },
    expect: ["plant.end"],
  },
  "POST /api/activity/:id/undo": {
    setup: async () => {
      const id = await plantIn();
      await api("POST", `/api/plants/${id}/stage`, { stage: "flowering" });
      const page = await api("GET", `/api/activity?target_type=plant&target_id=${id}`);
      return { id: page.entries.find((e: { action: string }) => e.action === "plant.stage").id };
    },
    url: (i) => `/api/activity/${i.id}/undo`,
    body: {},
    expect: ["change.undo"],
  },
  "POST /api/plants/:id/bring-back": {
    setup: async () => {
      const id = await plantIn();
      await api("POST", `/api/plants/${id}/end`, { status: "composted" });
      return { id };
    },
    url: (i) => `/api/plants/${i.id}/bring-back`,
    body: {},
    expect: ["plant.bring_back"],
  },
  "POST /api/plants/:id/harvests": {
    setup: async () => ({ id: await plantIn() }),
    url: (i) => `/api/plants/${i.id}/harvests`,
    body: { weight_g: 40 },
    expect: ["harvest.add"],
  },
  "PATCH /api/plants/:id/harvests/:entryId": {
    setup: withHarvest,
    url: (i) => `/api/plants/${i.id}/harvests/${i.entry}`,
    body: { count: 4 },
    expect: ["harvest.update"],
  },
  "DELETE /api/plants/:id/harvests/:entryId": {
    setup: withHarvest,
    url: (i) => `/api/plants/${i.id}/harvests/${i.entry}`,
    expect: ["harvest.delete"],
  },
  "POST /api/plants/:id/health-issues": {
    setup: async () => ({ id: await plantIn() }),
    url: (i) => `/api/plants/${i.id}/health-issues`,
    body: { kind: "pest", name: "Thrips", severity: "medium" },
    expect: ["health_issue.add"],
  },
  "POST /api/plants/:id/health-issues/:issueId/treatments": {
    setup: withIssue,
    url: (i) => `/api/plants/${i.id}/health-issues/${i.issue}/treatments`,
    body: { what: "Neem oil" },
    expect: ["treatment.add"],
  },
  "DELETE /api/plants/:id/health-issues/:issueId/treatments/:entryId": {
    setup: async () => {
      const w = await withIssue();
      return {
        ...w,
        entry: (await api("POST", `/api/plants/${w.id}/health-issues/${w.issue}/treatments`, { what: "Soap" })).id,
      };
    },
    url: (i) => `/api/plants/${i.id}/health-issues/${i.issue}/treatments/${i.entry}`,
    expect: ["treatment.delete"],
  },
  "PATCH /api/plants/:id/health-issues/:issueId": {
    setup: withIssue,
    url: (i) => `/api/plants/${i.id}/health-issues/${i.issue}`,
    body: { severity: "high" },
    expect: ["health_issue.update"],
  },
  "POST /api/plants/:id/health-issues/:issueId/resolve": {
    setup: withIssue,
    url: (i) => `/api/plants/${i.id}/health-issues/${i.issue}/resolve`,
    body: {},
    expect: ["health_issue.resolve"],
  },
  "POST /api/plants/:id/health-scores": {
    setup: async () => ({ id: await plantIn() }),
    url: (i) => `/api/plants/${i.id}/health-scores`,
    body: { score: 4 },
    expect: ["health_score.add"],
  },
  "PATCH /api/plants/:id/health-scores/:entryId": {
    setup: async () => {
      const id = await plantIn();
      return { id, entry: (await api("POST", `/api/plants/${id}/health-scores`, { score: 2 })).id };
    },
    url: (i) => `/api/plants/${i.id}/health-scores/${i.entry}`,
    body: { score: 4 },
    expect: ["health_score.update"],
  },
  "DELETE /api/plants/:id/health-scores/:entryId": {
    setup: async () => {
      const id = await plantIn();
      return { id, entry: (await api("POST", `/api/plants/${id}/health-scores`, { score: 2 })).id };
    },
    url: (i) => `/api/plants/${i.id}/health-scores/${i.entry}`,
    expect: ["health_score.delete"],
  },
  "POST /api/plants/:id/journal": {
    setup: async () => ({ id: await plantIn() }),
    url: (i) => `/api/plants/${i.id}/journal`,
    body: { text: "Looks happy" },
    expect: ["journal.add"],
  },
  "PATCH /api/plants/:id/journal/:entryId": {
    setup: withJournal,
    url: (i) => `/api/plants/${i.id}/journal/${i.entry}`,
    body: { text: "Second flower" },
    expect: ["journal.update"],
  },
  "DELETE /api/plants/:id/journal/:entryId": {
    setup: withJournal,
    url: (i) => `/api/plants/${i.id}/journal/${i.entry}`,
    expect: ["journal.delete"],
  },
  "POST /api/plants/:id/journal/:entryId/restore": {
    setup: async () => {
      const w = await withJournal();
      await api("DELETE", `/api/plants/${w.id}/journal/${w.entry}`);
      return w;
    },
    url: (i) => `/api/plants/${i.id}/journal/${i.entry}/restore`,
    expect: ["journal.restore"],
  },
  "POST /api/vessels": {
    setup: async () => ({ room: await room() }),
    url: "/api/vessels",
    body: (i) => ({ location_id: i.room, name: uniq("Tray"), kind: "jar", medium: "water" }),
    expect: ["vessel.create"],
  },
  "PATCH /api/vessels/:id": {
    setup: async () => ({ id: await vesselIn() }),
    url: (i) => `/api/vessels/${i.id}`,
    body: () => ({ name: uniq("Tray") }),
    expect: ["vessel.update"],
  },
  "POST /api/seed-batches": {
    setup: async () => ({ v: await vesselIn(), p: await packetIn() }),
    url: "/api/seed-batches",
    body: (i) => ({ vessel_id: i.v, packet_id: i.p, sown_count: 6 }),
    expect: ["batch.create"],
  },
  "POST /api/seed-batches/:id/journal": {
    setup: async () => ({ id: await batchIn() }),
    url: (i) => `/api/seed-batches/${i.id}/journal`,
    body: { text: "First sprouts" },
    expect: ["journal.add"],
  },
  "PATCH /api/seed-batches/:id/journal/:entryId": {
    setup: withBatchNote,
    url: (i) => `/api/seed-batches/${i.id}/journal/${i.entry}`,
    body: { text: "Second tray" },
    expect: ["journal.update"],
  },
  "DELETE /api/seed-batches/:id/journal/:entryId": {
    setup: withBatchNote,
    url: (i) => `/api/seed-batches/${i.id}/journal/${i.entry}`,
    expect: ["journal.delete"],
  },
  "POST /api/seed-batches/:id/journal/:entryId/restore": {
    setup: async () => {
      const w = await withBatchNote();
      await api("DELETE", `/api/seed-batches/${w.id}/journal/${w.entry}`);
      return w;
    },
    url: (i) => `/api/seed-batches/${i.id}/journal/${i.entry}/restore`,
    expect: ["journal.restore"],
  },
  "POST /api/packets": {
    url: "/api/packets",
    body: { species_id: SPECIES, cultivar: "Habanada", count_kind: "unknown" },
    expect: ["packet.create"],
  },
  "PATCH /api/packets/:id": {
    setup: async () => ({ id: await packetIn() }),
    url: (i) => `/api/packets/${i.id}`,
    body: { notes: "Sweet" },
    expect: ["packet.update"],
  },
  "POST /api/packets/:id/use-up": {
    setup: async () => ({ id: await packetIn() }),
    url: (i) => `/api/packets/${i.id}/use-up`,
    expect: ["packet.use_up"],
  },
  "POST /api/packets/:id/restore": {
    setup: async () => {
      const id = await packetIn();
      await api("POST", `/api/packets/${id}/use-up`);
      return { id };
    },
    url: (i) => `/api/packets/${i.id}/restore`,
    expect: ["packet.restore"],
  },
  "DELETE /api/packets/:id": {
    setup: async () => ({ id: await packetIn() }),
    url: (i) => `/api/packets/${i.id}`,
    expect: ["packet.delete"],
  },
  "PATCH /api/seed-batches/:id": {
    setup: async () => ({ id: await batchIn() }),
    url: (i) => `/api/seed-batches/${i.id}`,
    body: { status: "done" },
    expect: ["batch.update"],
  },
  "POST /api/seed-batches/:id/counts": {
    setup: async () => ({ id: await batchIn() }),
    url: (i) => `/api/seed-batches/${i.id}/counts`,
    body: { sprouted: 7, alive: 7 },
    expect: ["batch.count"],
  },
  "POST /api/seed-batches/:id/graduate": {
    setup: async () => ({ id: await batchIn() }),
    url: (i) => `/api/seed-batches/${i.id}/graduate`,
    body: () => ({
      plants: [
        { name: uniq("Seedling"), target: null },
        { name: uniq("Seedling"), target: null },
      ],
    }),
    expect: ["batch.graduate", "plant.create", "plant.create"],
  },
  "POST /api/plants/:id/ungraduate": {
    setup: async () => {
      const b = await batchIn();
      await api("POST", `/api/seed-batches/${b}/counts`, { sprouted: 1, alive: 1 });
      const g = await api("POST", `/api/seed-batches/${b}/graduate`, { plants: [{ name: uniq("S"), target: null }] });
      return { id: g.plants[0].id };
    },
    url: (i) => `/api/plants/${i.id}/ungraduate`,
    expect: ["batch.ungraduate"],
  },
  "POST /api/maintenance": {
    setup: async () => ({ sys: await bucket() }),
    url: "/api/maintenance",
    body: (i) => ({ scope_type: "system", scope_id: i.sys, kind: "top_up", data: { litres: 1.5 } }),
    expect: ["care.log"],
  },
  "DELETE /api/maintenance/:id": { setup: logged, url: (i) => `/api/maintenance/${i.id}`, expect: ["care.delete"] },
  "POST /api/readings": {
    setup: async () => ({ sys: await bucket() }),
    url: "/api/readings",
    body: (i) => ({ scope_type: "system", scope_id: i.sys, ph: 6 }),
    expect: ["reading.add"],
  },
  "DELETE /api/readings/:id": {
    setup: async () => {
      const sys = await bucket();
      return { id: (await api("POST", "/api/readings", { scope_type: "system", scope_id: sys, ec: 1.4 })).entry_id };
    },
    url: (i) => `/api/readings/${i.id}`,
    expect: ["reading.delete"],
  },
  "POST /api/care/rules": {
    setup: async () => ({ sys: await bucket() }),
    url: "/api/care/rules",
    body: (i) => ({ scope_type: "system", scope_id: i.sys, kind: "custom", every_days: 3, text: "Check tubing" }),
    expect: ["rule.create"],
  },
  "PATCH /api/care/rules/:id": {
    setup: async () => ({ id: (await customRule()).rule }),
    url: (i) => `/api/care/rules/${i.id}`,
    body: { every_days: 10 },
    expect: ["rule.update"],
  },
  "DELETE /api/care/rules/:id": {
    setup: async () => ({ id: (await customRule()).rule }),
    url: (i) => `/api/care/rules/${i.id}`,
    expect: ["rule.delete"],
  },
  "POST /api/tasks/:id/done": {
    setup: async () => ({ id: `rule:${(await customRule()).rule}` }),
    url: (i) => `/api/tasks/${i.id}/done`,
    body: {},
    expect: ["task.done"],
  },
  "POST /api/tasks/:id/snooze": {
    setup: async () => ({ id: `rule:${(await customRule()).rule}` }),
    url: (i) => `/api/tasks/${i.id}/snooze`,
    body: { days: 2 },
    expect: ["task.snooze"],
  },
  "POST /api/tasks/:id/skip": {
    setup: async () => ({ id: `rule:${(await customRule()).rule}` }),
    url: (i) => `/api/tasks/${i.id}/skip`,
    expect: ["task.skip"],
  },
  "POST /api/tasks/catch-up": {
    setup: async () => ({ id: await lateTask() }),
    url: "/api/tasks/catch-up",
    body: (i) => ({ skip: [i.id] }),
    expect: ["task.skip"],
  },
  "POST /api/tasks/catch-up/:id/undo": {
    setup: async () => ({ id: (await api("POST", "/api/tasks/catch-up", { skip: [await lateTask()] })).group_id }),
    url: (i) => `/api/tasks/catch-up/${i.id}/undo`,
    expect: ["task.reopen"],
  },
  "POST /api/species": {
    url: "/api/species",
    body: () => ({}),
    call: async () => api("POST", "/api/species", await speciesDoc(`test-${randomUUID().slice(0, 8)}`)),
    expect: ["species.create"],
  },
  "PUT /api/species/:id": {
    setup: async () => {
      const id = `test-${randomUUID().slice(0, 8)}`;
      await api("POST", "/api/species", await speciesDoc(id));
      return { id };
    },
    call: async (i) => api("PUT", `/api/species/${i.id}`, await speciesDoc(i.id!)),
    expect: ["species.update"],
  },
  "POST /api/photos": {
    setup: async () => ({ plant: await plantIn() }),
    call: (i) => uploadPhoto(i.plant!),
    expect: ["photo.add"],
  },
  "POST /mcp/photos/:token": {
    setup: async () => {
      const plant = await plantIn();
      const key = await api("POST", "/api/keys", { name: uniq("Photo key") });
      // The label is the ticket's, so the case can name it.
      const { token } = t.app.photoTickets.issue({
        keyId: key.id,
        keyName: "Photo key",
        owner_type: "plant",
        owner_id: plant,
      });
      return { plant, id: token };
    },
    call: (i) => uploadPhoto(i.plant!, i.id),
    expect: ["photo.add"],
    by: "Photo key",
  },
  "PATCH /api/photos/:id": {
    setup: photoIn,
    url: (i) => `/api/photos/${i.id}`,
    body: { caption: "First fruit" },
    expect: ["photo.update"],
  },
  "DELETE /api/photos/:id": { setup: photoIn, url: (i) => `/api/photos/${i.id}`, expect: ["photo.delete"] },
  "PATCH /api/settings": {
    // Always a different time: an unchanged setting rightly logs nothing.
    setup: async () => ({ time: (await api("GET", "/api/settings")).digest_time === "06:15" ? "06:45" : "06:15" }),
    url: "/api/settings",
    body: (i) => ({ digest_time: i.time }),
    expect: ["settings.update"],
  },
  "PUT /api/away": {
    url: "/api/away",
    body: () => ({ until: soonDay() }),
    expect: ["settings.update"],
  },
  "DELETE /api/away": {
    setup: async () => {
      await api("PUT", "/api/away", { until: soonDay() });
      return {};
    },
    url: "/api/away",
    expect: ["settings.update"],
  },
  "POST /api/notify/targets": {
    url: "/api/notify/targets",
    body: () => ({ name: uniq("Discord"), url: "discord://1/secret", topics: ["*"], enabled: true }),
    expect: ["notify_target.create"],
  },
  "PATCH /api/notify/targets/:id": {
    setup: async () => ({ id: await targetIn() }),
    url: (i) => `/api/notify/targets/${i.id}`,
    body: { enabled: false },
    expect: ["notify_target.update"],
  },
  "DELETE /api/notify/targets/:id": {
    setup: async () => ({ id: await targetIn() }),
    url: (i) => `/api/notify/targets/${i.id}`,
    expect: ["notify_target.delete"],
  },
  "PUT /api/notify/heartbeat": {
    url: "/api/notify/heartbeat",
    body: () => ({ enabled: true, url: `https://hc.example.test/${randomUUID()}`, every_min: 7 }),
    expect: ["heartbeat.update"],
  },
  "POST /api/notify/push/devices": {
    url: "/api/notify/push/devices",
    body: () => ({ endpoint: `https://push.example.test/${randomUUID()}`, keys: pushKeys(), label: "Tablet" }),
    expect: ["push_device.create"],
  },
  "PATCH /api/notify/push/devices/:id": {
    setup: async () => ({ id: await device() }),
    url: (i) => `/api/notify/push/devices/${i.id}`,
    body: { topics: ["urgent"] },
    expect: ["push_device.update"],
  },
  "DELETE /api/notify/push/devices/:id": {
    setup: async () => ({ id: await device() }),
    url: (i) => `/api/notify/push/devices/${i.id}`,
    expect: ["push_device.delete"],
  },
  "POST /api/keys": {
    url: "/api/keys",
    body: () => ({ name: uniq("Key") }),
    expect: ["key.create"],
  },
  "POST /api/backups": {
    setup: async () => {
      t.app.config.backupDir = await mkdtemp(join(tmpdir(), "rhizel-backups-"));
      return {};
    },
    url: "/api/backups",
    expect: ["backup.create"],
  },
  "POST /api/keys/:id/revoke": {
    setup: async () => ({ id: (await api("POST", "/api/keys", { name: uniq("Key") })).id as string }),
    url: (i) => `/api/keys/${i.id}/revoke`,
    expect: ["key.revoke"],
  },
  "POST /api/nodes": {
    url: "/api/nodes",
    body: () => ({ id: newNodeId() }),
    expect: ["node.add"],
  },
  "POST /api/nodes/:id/password": {
    setup: async () => ({ id: await addedNode() }),
    url: (i) => `/api/nodes/${i.id}/password`,
    expect: ["node.password"],
  },
  "PATCH /api/nodes/:id": {
    setup: async () => ({ id: await addedNode() }),
    url: (i) => `/api/nodes/${i.id}`,
    body: { name: "Renamed node" },
    expect: ["node.update"],
  },
  "POST /api/nodes/:id/attach": {
    setup: async () => ({ id: await addedNode(), system: await bucket() }),
    url: (i) => `/api/nodes/${i.id}/attach`,
    body: (i) => ({ system_id: i.system }),
    expect: ["node.attach"],
  },
  "POST /api/nodes/:id/detach": {
    setup: async () => {
      const id = await addedNode();
      await api("POST", `/api/nodes/${id}/attach`, { system_id: await bucket() });
      return { id };
    },
    url: (i) => `/api/nodes/${i.id}/detach`,
    expect: ["node.detach"],
  },
  "DELETE /api/nodes/:id": {
    setup: async () => ({ id: await addedNode() }),
    url: (i) => `/api/nodes/${i.id}`,
    expect: ["node.remove"],
  },
  "POST /api/guides": {
    setup: async () => ({ id: await bucket() }),
    url: "/api/guides",
    body: (i) => ({ title: "Topping up", covers: { type: "system", id: i.id } }),
    expect: ["guide.create"],
  },
  "PATCH /api/guides/:id": {
    setup: async () => ({ id: await guideIn() }),
    url: (i) => `/api/guides/${i.id}`,
    body: { title: "Topping up slowly" },
    expect: ["guide.update"],
  },
  "DELETE /api/guides/:id": {
    setup: async () => ({ id: await guideIn() }),
    url: (i) => `/api/guides/${i.id}`,
    expect: ["guide.delete"],
  },
  "POST /api/wishes": {
    url: "/api/wishes",
    body: { species_text: "Moon flower", form: "plant" },
    expect: ["wish.create"],
  },
  "PATCH /api/wishes/:id": {
    setup: async () => ({ id: await wishIn() }),
    url: (i) => `/api/wishes/${i.id}`,
    body: { notes: "Sweet" },
    expect: ["wish.update"],
  },
  "DELETE /api/wishes/:id": {
    setup: async () => ({ id: await wishIn() }),
    url: (i) => `/api/wishes/${i.id}`,
    expect: ["wish.delete"],
  },
  "POST /api/wishes/:id/got": {
    setup: async () => ({ id: await wishIn(), p: await packetIn() }),
    url: (i) => `/api/wishes/${i.id}/got`,
    body: (i) => ({ packet_id: i.p }),
    expect: ["wish.got"],
  },
  "POST /api/wishes/:id/back": {
    setup: async () => {
      const id = await wishIn();
      await api("POST", `/api/wishes/${id}/got`, { packet_id: await packetIn() });
      return { id };
    },
    url: (i) => `/api/wishes/${i.id}/back`,
    expect: ["wish.back"],
  },
};

/** Developer mode on, and a simulated unit node to throw faults at. */
const sim = async () => {
  await api("PATCH", "/api/settings", { developer_mode: true });
  return { id: (await api("POST", "/api/dev/sims", { kind: "unit" })).id as string };
};
const devOn = async () => {
  await api("PATCH", "/api/settings", { developer_mode: true });
  return {};
};
const fault = (name: string, body: Record<string, unknown>): Case => ({
  setup: sim,
  url: (i) => `/api/dev/sims/${i.id}/${name}`,
  body,
  expect: ["sim.inject"],
});
for (const [name, body] of [
  ["set", { entity: "water_temp", value: 50, for_s: 60 }],
  ["drift", { entity: "ph", per_hour: 0.1 }],
  ["drop", { entity: "ec", for_s: 60 }],
  ["offline", { for_s: 1 }],
  ["online", {}],
  ["wake", {}],
  ["reset", {}],
  ["raw", { suffix: "e/ph/state", payload: "{bad" }],
] as const)
  CASES[`POST /api/dev/sims/:id/${name}`] = fault(name, body);
CASES["POST /api/dev/sims"] = { setup: devOn, url: "/api/dev/sims", body: { kind: "unit" }, expect: ["sim.create"] };
CASES["DELETE /api/dev/sims/:id"] = { setup: sim, url: (i) => `/api/dev/sims/${i.id}`, expect: ["sim.remove"] };
CASES["POST /api/dev/sims/:id/press"] = {
  setup: async () => {
    await devOn();
    return { id: (await api("POST", "/api/dev/sims", { kind: "pot" })).id as string };
  },
  url: (i) => `/api/dev/sims/${i.id}/press`,
  body: {},
  expect: ["sim.inject"],
};
CASES["POST /api/dev/sims/:id/safety"] = {
  setup: async () => {
    await devOn();
    const s = await api("POST", "/api/dev/sims", { kind: "rack" });
    return { id: s.id as string };
  },
  url: (i) => `/api/dev/sims/${i.id}/safety`,
  body: { action: "button_maint" },
  expect: ["sim.inject"],
};
CASES["POST /api/safety/tests"] = {
  setup: async () => {
    await devOn();
    const s = await api("POST", "/api/dev/sims", { kind: "rack" });
    await seedMeta(t, {
      v: 1,
      id: s.id,
      role: "rack",
      entities: [{ id: "leak_tray_1", kind: "binary_sensor", class: "leak" }],
    });
    return { id: s.id as string };
  },
  url: "/api/safety/tests",
  body: (i) => ({ node_id: i.id, entity_id: "leak_tray_1", result: "passed" }),
  expect: ["safety.test_record"],
};

const newNodeId = () => nodeId("unit", 0xe00000);
/** A node that has connected once (its meta is in). */
const addedNode = async () => {
  const id = newNodeId();
  await api("POST", "/api/nodes", { id });
  await seedMeta(t, unitMeta(id));
  return id;
};
CASES["POST /api/nodes/:id/adopt"] = {
  setup: async () => ({ id: await addedNode(), sys: await bucket() }),
  url: (i) => `/api/nodes/${i.id}/adopt`,
  body: (i) => ({
    name: "Adopted unit",
    bindings: [{ entity_id: "level_low", target_type: "system", target_id: i.sys, role: "level_low" }],
  }),
  expect: ["node.adopt"],
};
CASES["PUT /api/nodes/:id/bindings"] = {
  setup: async () => {
    const id = await addedNode();
    const sys = await bucket();
    await api("POST", `/api/nodes/${id}/adopt`, {
      name: "Adopted unit",
      bindings: [{ entity_id: "level_low", target_type: "system", target_id: sys, role: "level_low" }],
    });
    return { id, sys };
  },
  url: (i) => `/api/nodes/${i.id}/bindings`,
  body: (i) => ({
    bindings: [{ entity_id: "level_critical", target_type: "system", target_id: i.sys, role: "level_critical" }],
  }),
  expect: ["node.bindings"],
};
CASES["POST /api/nodes/:id/verify-bindings"] = {
  setup: async () => {
    const id = await addedNode();
    const sys = await bucket();
    await api("POST", `/api/nodes/${id}/adopt`, {
      name: "Adopted unit",
      bindings: [{ entity_id: "level_low", target_type: "system", target_id: sys, role: "level_low" }],
    });
    return { id };
  },
  url: (i) => `/api/nodes/${i.id}/verify-bindings`,
  body: { entities: ["level_low"] },
  expect: ["node.verify"],
};

// Node templates and a pot node's settings (MG).
const tplBody = (name: string) => ({
  name,
  icon: "🪴",
  pot_type: "soil_pot",
  ports: { a: "moisture", b: "none" },
  trigger: { mode: "now" },
  button: "watered",
  report_s: 10_800,
  light: null,
});
const aTemplate = async () => ({ id: (await api("POST", "/api/node-templates", tplBody(uniq("Tpl")))).id as string });
/** A battery pot node that has connected once; `onPot` also adopts it onto a new soil pot. */
const addedPotNode = async (onPot = false) => {
  const id = nodeId("pot", 0xe10000);
  await api("POST", "/api/nodes", { id });
  await seedMeta(t, potMeta(id));
  if (onPot) {
    const sys = await api("POST", "/api/systems", {
      location_id: await room(),
      type: "soil_pot",
      name: uniq("Pot"),
      container: { shape: "round", dims_mm: { top_d: 200, h: 200 }, volume_l: 5 },
      layout: { type: "single" },
    });
    await api("POST", `/api/nodes/${id}/adopt`, {
      bindings: [{ entity_id: "soil_moisture", target_type: "system", target_id: sys.id, role: "soil_moisture" }],
    });
  }
  return id;
};
CASES["POST /api/node-templates"] = {
  url: "/api/node-templates",
  body: () => tplBody(uniq("Tpl")),
  expect: ["node_template.create"],
};
CASES["PATCH /api/node-templates/:id"] = {
  setup: aTemplate,
  url: (i) => `/api/node-templates/${i.id}`,
  body: { button: "fed" },
  expect: ["node_template.update"],
};
CASES["DELETE /api/node-templates/:id"] = {
  setup: aTemplate,
  url: (i) => `/api/node-templates/${i.id}`,
  expect: ["node_template.delete"],
};
CASES["POST /api/node-templates/apply"] = {
  setup: async () => ({ node: await addedPotNode(true) }),
  url: "/api/node-templates/apply",
  body: (i) => ({ template: { builtin: "soil_pot" }, node_ids: [i.node] }),
  expect: ["node.apply_template"],
};
CASES["PATCH /api/nodes/:id/pot"] = {
  setup: async () => ({ id: await addedPotNode() }),
  url: (i) => `/api/nodes/${i.id}/pot`,
  body: { button: "fed" },
  expect: ["node.pot"],
};

const product = async () => ({
  id: (await api("POST", "/api/products", { name: uniq("Part A"), product_role: "nutrient", unit: "l", size: 5 }))
    .id as string,
});
CASES["POST /api/products"] = {
  url: "/api/products",
  body: () => ({ name: uniq("Part A"), product_role: "nutrient", unit: "l", size: 5 }),
  expect: ["product.create"],
};
CASES["PATCH /api/products/:id"] = {
  setup: product,
  url: (i) => `/api/products/${i.id}`,
  body: () => ({ name: uniq("Renamed") }),
  expect: ["product.update"],
};
CASES["POST /api/products/:id/containers"] = {
  setup: product,
  url: (i) => `/api/products/${i.id}/containers`,
  body: {},
  expect: ["product.open_container"],
};
CASES["PATCH /api/products/:id/containers/:cid"] = {
  setup: async () => {
    const { id } = await product();
    const p = await api("GET", `/api/products/${id}`);
    return { id, cid: (p.container as { id: string }).id };
  },
  url: (i) => `/api/products/${i.id}/containers/${i.cid}`,
  body: { price_minor: 4000 },
  expect: ["purchase.create", "product.update"],
};
CASES["POST /api/products/:id/archive"] = {
  setup: product,
  url: (i) => `/api/products/${i.id}/archive`,
  expect: ["product.archive"],
};
CASES["POST /api/products/:id/restore"] = {
  setup: async () => {
    const i = await product();
    await api("POST", `/api/products/${i.id}/archive`);
    return i;
  },
  url: (i) => `/api/products/${i.id}/restore`,
  expect: ["product.restore"],
};
CASES["DELETE /api/products/:id"] = {
  setup: product,
  url: (i) => `/api/products/${i.id}`,
  expect: ["product.delete"],
};

const gear = async () => {
  const r = await room();
  return {
    room: r,
    id: (await api("POST", "/api/equipment", { location_id: r, kind: "light", name: uniq("Light") })).id,
  };
};
CASES["POST /api/equipment"] = {
  setup: async () => ({ room: await room() }),
  url: "/api/equipment",
  body: (i) => ({ location_id: i.room, kind: "light", name: uniq("Light"), watts: 40 }),
  expect: ["equipment.create"],
};
CASES["PATCH /api/equipment/:id"] = {
  setup: gear,
  url: (i) => `/api/equipment/${i.id}`,
  body: () => ({ name: uniq("Renamed") }),
  expect: ["equipment.update"],
};
const heatMat = async (warm = false) => {
  const place = await room();
  const v = (
    await api("POST", "/api/vessels", { location_id: place, name: uniq("Tray"), kind: "cube_tray", medium: "rockwool" })
  ).id as string;
  const serves = warm ? [{ type: "vessel", id: v }] : [];
  const mat = await api("POST", "/api/equipment", { location_id: place, kind: "heater", name: uniq("Mat"), serves });
  return { id: mat.id as string, vessel: v };
};
CASES["PUT /api/equipment/:id/warms"] = {
  setup: () => heatMat(),
  url: (i) => `/api/equipment/${i.id}/warms`,
  body: (i) => ({ places: [{ type: "vessel", id: i.vessel }] }),
  expect: ["equipment.update"],
};
CASES["POST /api/vessels/:id/heat"] = {
  setup: () => heatMat(),
  url: (i) => `/api/vessels/${i.vessel}/heat`,
  body: (i) => ({ equipment_id: i.id }),
  expect: ["equipment.update"],
};
CASES["DELETE /api/vessels/:id/heat"] = {
  setup: () => heatMat(true),
  url: (i) => `/api/vessels/${i.vessel}/heat`,
  expect: ["equipment.update"],
};
CASES["POST /api/equipment/:id/retire"] = {
  setup: gear,
  url: (i) => `/api/equipment/${i.id}/retire`,
  expect: ["equipment.retire"],
};
CASES["POST /api/equipment/:id/restore"] = {
  setup: async () => {
    const i = await gear();
    await api("POST", `/api/equipment/${i.id}/retire`);
    return i;
  },
  url: (i) => `/api/equipment/${i.id}/restore`,
  expect: ["equipment.restore"],
};
CASES["DELETE /api/equipment/:id"] = {
  setup: gear,
  url: (i) => `/api/equipment/${i.id}`,
  expect: ["equipment.delete"],
};

const aVessel = async () => {
  const r = await room();
  return {
    id: (
      await api("POST", "/api/vessels", { location_id: r, name: uniq("Tray"), kind: "cube_tray", medium: "rockwool" })
    ).id,
  };
};
CASES["POST /api/env-readings"] = {
  setup: aVessel,
  url: "/api/env-readings",
  body: (i) => ({ target_type: "vessel", target_id: i.id, metric: "lux", value: 12000 }),
  expect: ["env_reading.create"],
};
CASES["DELETE /api/env-readings/:id"] = {
  setup: async () => {
    const v = await aVessel();
    const r = await api("POST", "/api/env-readings", {
      target_type: "vessel",
      target_id: v.id,
      metric: "lux",
      value: 1,
    });
    return { id: r.id as string };
  },
  url: (i) => `/api/env-readings/${i.id}`,
  expect: ["env_reading.delete"],
};

const used = async () => {
  const sys = await bucket();
  const p = await product();
  const res = await api("POST", "/api/uses", { product_id: p.id, amount: 5, target_type: "system", target_id: sys });
  return { sys, product: p.id, id: res.id as string };
};
CASES["PUT /api/uses"] = {
  setup: async () => ({ ...(await logged()), product: (await product()).id }),
  url: "/api/uses",
  body: (i) => ({ maintenance_id: i.id, uses: [{ product_id: i.product, amount: 20 }] }),
  expect: ["use.set"],
};
CASES["POST /api/uses"] = {
  setup: async () => ({ sys: await bucket(), product: (await product()).id }),
  url: "/api/uses",
  body: (i) => ({ product_id: i.product, amount: 5, target_type: "system", target_id: i.sys }),
  expect: ["use.log"],
};
CASES["DELETE /api/uses/:id"] = { setup: used, url: (i) => `/api/uses/${i.id}`, expect: ["use.delete"] };

const purchaseIn = async () => ({
  id: (
    await api("POST", "/api/purchases", {
      bought_on: "2026-11-20",
      shop: uniq("Shop"),
      lines: [{ what: "Soil", amount_minor: 1000 }],
    })
  ).id as string,
});
CASES["POST /api/purchases"] = {
  url: "/api/purchases",
  body: { bought_on: "2026-11-20", lines: [{ what: "Soil", amount_minor: 1000 }] },
  expect: ["purchase.create"],
};
CASES["PATCH /api/purchases/:id"] = {
  setup: purchaseIn,
  url: (i) => `/api/purchases/${i.id}`,
  body: () => ({ shop: uniq("Other") }),
  expect: ["purchase.update"],
};
CASES["DELETE /api/purchases/:id"] = {
  setup: purchaseIn,
  url: (i) => `/api/purchases/${i.id}`,
  expect: ["purchase.delete"],
};
CASES["PUT /api/prices/:type/:id"] = {
  setup: async () => ({ id: await packetIn() }),
  url: (i) => `/api/prices/packet/${i.id}`,
  body: { amount_minor: 1099 },
  expect: ["purchase.create"],
};

CASES["POST /api/energy-prices"] = {
  url: "/api/energy-prices",
  body: () => ({ from_on: "2019-01-01", per_kwh: 1.2 }),
  expect: ["energy_price.set"],
};
CASES["DELETE /api/energy-prices/:id"] = {
  setup: async () => ({
    id: (await api("POST", "/api/energy-prices", { from_on: "2018-01-01", per_kwh: 1 })).id as string,
  }),
  url: (i) => `/api/energy-prices/${i.id}`,
  expect: ["energy_price.delete"],
};
CASES["POST /api/species/:id/prices"] = {
  url: "/api/species/capsicum-annuum/prices",
  body: { from_on: "2019-01-01", per_kg: 10 },
  expect: ["market_price.set"],
};
CASES["DELETE /api/species/:id/prices/:priceId"] = {
  setup: async () => ({
    id: (await api("POST", "/api/species/capsicum-annuum/prices", { from_on: "2018-01-01", per_kg: 10 })).id as string,
  }),
  url: (i) => `/api/species/capsicum-annuum/prices/${i.id}`,
  expect: ["market_price.delete"],
};

const extTopic = () => `covtest/${randomUUID().slice(0, 8)}`;
const extDevice = async () =>
  (await api("POST", "/api/external/devices", { name: uniq("Sensor"), topic: extTopic() })).id as string;
const extLogin = async () =>
  (
    (await api("POST", "/api/external/logins", { name: uniq("Plugs"), prefixes: [extTopic()] })) as {
      login: { id: string };
    }
  ).login.id;
CASES["POST /api/external/devices"] = {
  url: "/api/external/devices",
  body: () => ({ name: uniq("Sensor"), topic: extTopic() }),
  expect: ["external_device.create"],
};
CASES["PATCH /api/external/devices/:id"] = {
  setup: async () => ({ id: await extDevice() }),
  url: (i) => `/api/external/devices/${i.id}`,
  body: { name: "Renamed sensor" },
  expect: ["external_device.update"],
};
CASES["DELETE /api/external/devices/:id"] = {
  setup: async () => ({ id: await extDevice() }),
  url: (i) => `/api/external/devices/${i.id}`,
  expect: ["external_device.delete"],
};
CASES["POST /api/external/logins"] = {
  url: "/api/external/logins",
  body: () => ({ name: uniq("Plugs"), prefixes: [extTopic()] }),
  expect: ["external_login.create"],
};
CASES["PATCH /api/external/logins/:id"] = {
  setup: async () => ({ id: await extLogin() }),
  url: (i) => `/api/external/logins/${i.id}`,
  body: { name: "Renamed login" },
  expect: ["external_login.update"],
};
CASES["POST /api/external/logins/:id/password"] = {
  setup: async () => ({ id: await extLogin() }),
  url: (i) => `/api/external/logins/${i.id}/password`,
  expect: ["external_login.password"],
};
CASES["DELETE /api/external/logins/:id"] = {
  setup: async () => ({ id: await extLogin() }),
  url: (i) => `/api/external/logins/${i.id}`,
  expect: ["external_login.delete"],
};

const newCamera = (location_id: string) => ({
  location_id,
  name: uniq("Camera"),
  power: "none",
  whole_room: true,
  connection: { url: `${cam.origin}/snap.jpg`, login: { kind: "none" }, save_pictures: true },
});
CASES["POST /api/cameras"] = {
  setup: async () => ({ room: await room() }),
  url: () => "/api/cameras",
  body: (i) => newCamera(i.room!),
  expect: ["equipment.create"],
};
CASES["PUT /api/equipment/:id/camera"] = {
  setup: async () => ({ id: (await api("POST", "/api/cameras", newCamera(await room()))).id }),
  url: (i) => `/api/equipment/${i.id}/camera`,
  body: () => ({ url: `${cam.origin}/other.jpg`, login: { kind: "none" } }),
  expect: ["equipment.connect"],
};
CASES["PATCH /api/equipment/:id/camera"] = {
  setup: async () => ({ id: (await api("POST", "/api/cameras", newCamera(await room()))).id }),
  url: (i) => `/api/equipment/${i.id}/camera`,
  body: () => ({ timelapse: true, keep_days: 30 }),
  expect: ["equipment.timelapse", "equipment.camera_options"],
};
CASES["POST /api/equipment/:id/camera/space"] = {
  setup: async () => {
    const { id } = await api("POST", "/api/cameras", newCamera(await room()));
    await api("PATCH", `/api/equipment/${id}/camera`, { timelapse: true });
    await t.app.timelapse.tick(new Date("2026-01-05T12:00:00Z"));
    return { id };
  },
  url: (i) => `/api/equipment/${i.id}/camera/space`,
  body: () => ({ action: "all" }),
  expect: ["equipment.free_space"],
};
CASES["POST /api/equipment/:id/camera/timelapse/pictures/:picture/save"] = {
  setup: async () => {
    const vessel = await vesselIn();
    const { location_id } = await api("GET", `/api/vessels/${vessel}`);
    const { id } = await api("POST", "/api/cameras", newCamera(location_id));
    await api("PATCH", `/api/equipment/${id}/camera`, { timelapse: true });
    await t.app.timelapse.tick(new Date("2026-01-05T12:00:00Z"));
    const [picture] = await t.db.select().from(cameraStill).where(eq(cameraStill.equipmentId, id));
    return { id, vessel, picture: picture!.id };
  },
  url: (i) => `/api/equipment/${i.id}/camera/timelapse/pictures/${i.picture}/save`,
  body: (i) => ({ target: { type: "vessel", id: i.vessel } }),
  expect: ["photo.add"],
};
CASES["POST /api/equipment/:id/camera/save"] = {
  setup: async () => {
    const vessel = await vesselIn();
    const { location_id } = await api("GET", `/api/vessels/${vessel}`);
    const { id } = await api("POST", "/api/cameras", newCamera(location_id));
    return { id, vessel, frame: (await api("GET", `/api/equipment/${id}/camera/live`)).frame.id };
  },
  url: (i) => `/api/equipment/${i.id}/camera/save`,
  body: (i) => ({ frame: i.frame, target: { type: "vessel", id: i.vessel } }),
  expect: ["photo.add"],
};

/** Changes nothing the log is about (MB design §5.3). */
const NOT_LOGGED = new Set([
  // The grower closed "What's new": UI state, not a change.
  "POST /api/about/seen",
  // The grower hid the welcome guide: UI state, not a change.
  "POST /api/welcome/hide",
  "POST /api/welcome/show",
  "POST /api/auth/login",
  "POST /api/auth/logout",
  // Logged, but they log out the session this file runs on; auth-password.test.ts checks their entries.
  "POST /api/auth/password",
  "POST /api/auth/recover",
  "POST /api/plants/import/preview",
  "POST /api/notify/targets/:id/test",
  "POST /api/notify/heartbeat/test",
  "POST /api/notify/push/devices/:id/test",
  "POST /api/notify/push/test",
  "POST /api/notify/push/resubscribe",
  // Reads a backup's manifest; the upload is kept 15 min for the restore. Changes nothing.
  "POST /api/restore/preview",
  // Clears the node page's bad-message box: a view reset for firmware debugging, not the grower's data.
  "POST /api/nodes/:id/bad/clear",
  // Live MQTT RPC commands (need an online node responder; nodes-m5b.test.ts / safety-sim-mcp.test.ts check their activity entries).
  "POST /api/nodes/:id/identify",
  "POST /api/nodes/:id/test-light",
  "POST /api/nodes/:id/calibrate",
  "POST /api/safety/nodes/:id/ack",
  "POST /api/safety/nodes/:id/silence",
  "POST /api/safety/nodes/:id/maintenance",
  "POST /api/safety/nodes/:id/test-mode",
  // Interactive WS-VER-01b simulator trigger helper; not grower data.
  "POST /api/nodes/:id/sim-trigger",
  // Needs an empty Rhizel, which this file's isn't; backup-routes.test.ts checks its backup.restore entry.
  "POST /api/restore",
  // Developer feedback: dev bookkeeping, not grow history (design: feedback).
  "POST /api/feedback",
  "PATCH /api/feedback/:id",
  "DELETE /api/feedback/:id",
  // The MCP transport itself; each write tool logs its own entries (mcp-write.test.ts).
  "POST /mcp",
  "DELETE /mcp",
  // The external devices' test view and topic browser: listen to topics or read a message, change nothing.
  "POST /api/external/peek",
  "POST /api/external/browse",
  "POST /api/external/preview",
  // Ask a camera for a picture: only its state in memory (or a refused login) changes.
  "POST /api/cameras/test",
  "POST /api/cameras/test-live",
  "POST /api/equipment/:id/camera/try",
]);

const ids = async () => new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
/** Runs fn and returns the activity rows it added. */
async function added(fn: () => Promise<unknown>) {
  const before = await ids();
  await fn();
  return (await t.db.select().from(activity)).filter((r) => !before.has(r.id));
}

describe("activity coverage", () => {
  it("every write route is logged or on the not-logged list", () => {
    const missing = t.app.writeRoutes.filter((r) => !(r in CASES) && !NOT_LOGGED.has(r));
    expect(missing).toEqual([]);
  });

  it("the lists name only routes that exist", () => {
    const real = new Set(t.app.writeRoutes);
    expect([...Object.keys(CASES), ...NOT_LOGGED].filter((r) => !real.has(r))).toEqual([]);
  });

  for (const [route, c] of Object.entries(CASES)) {
    it(`${route} → ${c.expect.join(", ")}`, async () => {
      const [method] = route.split(" ");
      const i = (await c.setup?.()) ?? {};
      const url = typeof c.url === "function" ? c.url(i) : c.url!;
      const body = typeof c.body === "function" ? c.body(i) : c.body;
      const rows = await added(() => (c.call ? c.call(i) : api(method!, url, body)));
      expect(rows.map((r) => r.action).sort()).toEqual([...c.expect].sort());
      const [type, label] = c.by ? ["assistant", c.by] : ["user", "You"];
      expect(rows.every((r) => r.actorType === type && r.actorLabel === label)).toBe(true);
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
    const rows = await added(() =>
      api("POST", "/api/plants/import", {
        text: `name,species\n${uniq("A")},pepper\n${uniq("B")},pepper\n${uniq("C")},pepper\n`,
      }),
    );
    expect(rows.length).toBe(3);
    expect(rows[0]!.groupId).not.toBeNull();
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
  });

  it("a refused move (the plant has ended) leaves no entry", async () => {
    const id = await plantIn();
    await api("POST", `/api/plants/${id}/end`, { status: "dead" });
    const site = await freeSite();
    expect(
      await added(() =>
        api("POST", `/api/plants/${id}/move`, { target: { type: "site", id: site } }).catch(() => null),
      ),
    ).toEqual([]);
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
    expect(row).toMatchObject({
      action: "journal.delete",
      entryType: "journal",
      entryId: w.entry,
      data: { text: "First flower" },
    });
  });

  it("purging old deleted entries is logged once, as the system", async () => {
    const w = await withJournal();
    await api("DELETE", `/api/plants/${w.id}/journal/${w.entry}`);
    await t.db
      .update(journalEntry)
      .set({ deletedAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(journalEntry.id, w.entry));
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
    const rows = await added(() =>
      api("POST", `/api/seed-batches/${id}/graduate`, {
        plants: [
          { name: uniq("S"), target: null },
          { name: uniq("S"), target: null },
        ],
      }),
    );
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
    expect(rows[0]!.groupId).not.toBeNull();
    const grad = rows.find((r) => r.action === "batch.graduate")!;
    expect(grad).toMatchObject({ targetType: "batch", targetLabel: "Hot pepper", data: { plants: 2 } });
    expect(grad.placeId).not.toBeNull();
  });
});

describe("the reading check", () => {
  const read = (sys: string, ph: number) =>
    added(() => api("POST", "/api/readings", { scope_type: "system", scope_id: sys, ph }));

  it("opens, updates and closes adjust tasks as the automation, grouped with the reading", async () => {
    const sys = await bucket();
    const site = (await api("GET", `/api/systems/${sys}`)).sites[0].id;
    await api("POST", "/api/plants", {
      name: uniq("Chilli"),
      species_id: SPECIES,
      origin: "bought",
      stage: "vegetative",
      target: { type: "site", id: site },
    });

    const first = await read(sys, 6.9);
    const reading = first.find((r) => r.action === "reading.add")!;
    const open = first.find((r) => r.action === "task.open")!;
    expect(reading).toMatchObject({ actorType: "user" });
    expect(open).toMatchObject({
      actorType: "automation",
      actorLabel: "Reading check",
      entryType: "task",
      targetType: "system",
    });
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
    expect(undo.map((r) => `${r.action}:${r.actorType}`).sort()).toEqual([
      "reading.delete:user",
      "task.close:automation",
    ]);
    expect(new Set(undo.map((r) => r.groupId)).size).toBe(1);
  });

  it("a task done is one entry pointing at its care log", async () => {
    const { rule } = await customRule();
    const [row] = await added(() => api("POST", `/api/tasks/rule:${rule}/done`, {}));
    expect(row).toMatchObject({
      action: "task.done",
      entryType: "maintenance",
      data: { kind: "custom", task_id: `rule:${rule}` },
    });
  });
});

describe("secrets and the start-up sync", () => {
  it("a changed notification link is logged without the link", async () => {
    const id = await targetIn();
    const [row] = await added(() =>
      api("PATCH", `/api/notify/targets/${id}`, { url: "gotify://example.test/new-secret" }),
    );
    expect(row!.data).toEqual({ changes: { url: ["(hidden)", "(new link, hidden)"] } });
    expect(JSON.stringify(row)).not.toContain("secret");
  });

  it("the heartbeat link never shows", async () => {
    const rows = await added(() =>
      api("PUT", "/api/notify/heartbeat", { enabled: true, url: "https://hc.example.test/very-secret", every_min: 3 }),
    );
    expect(JSON.stringify(rows)).not.toContain("very-secret");
  });

  it("the first sync (at set-up) was logged once, as the system", async () => {
    const builtinCount = readdirSync(SPECIES_DATA_DIR).filter((f) => f.endsWith(".yaml")).length;
    const rows = (await t.db.select().from(activity)).filter((r) => r.action === "species.sync");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorType: "system",
      actorLabel: "Kind sync",
      data: { added: builtinCount, updated: 0 },
    });
  });

  it("species sync logs only when it changed something", async () => {
    const rows = await added(() => syncBuiltinSpecies(t.db, SPECIES_DATA_DIR));
    expect(rows).toEqual([]);
  });
});

describe("review fixes", () => {
  it("undoing the care log of a done task reopens it, logged and grouped", async () => {
    const sys = await bucket();
    const site = (await api("GET", `/api/systems/${sys}`)).sites[0].id;
    await api("POST", "/api/plants", {
      name: uniq("Chilli"),
      species_id: SPECIES,
      origin: "bought",
      stage: "vegetative",
      target: { type: "site", id: site },
    });
    const opened = (
      await added(() => api("POST", "/api/readings", { scope_type: "system", scope_id: sys, ph: 7 }))
    ).find((r) => r.action === "task.open")!;
    const done = await api("POST", `/api/tasks/${opened.entryId}/done`, {});
    const undo = await added(() => api("DELETE", `/api/maintenance/${done.maintenance_id}`));
    expect(undo.map((r) => r.action).sort()).toEqual(["care.delete", "task.reopen"]);
    expect(new Set(undo.map((r) => r.groupId)).size).toBe(1);
  });

  it("the same browser registering again is not a new device", async () => {
    const body = { endpoint: `https://push.example.test/${randomUUID()}`, keys: pushKeys(), label: "Phone" };
    expect((await added(() => api("POST", "/api/notify/push/devices", body))).map((r) => r.action)).toEqual([
      "push_device.create",
    ]);
    expect(await added(() => api("POST", "/api/notify/push/devices", { ...body, keys: pushKeys() }))).toEqual([]);
  });
});
