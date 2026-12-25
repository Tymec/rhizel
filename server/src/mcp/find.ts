import type { Species } from "@rhizel/shared";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { scopeInfos } from "../care/logs.js";
import type { Executor } from "../db/client.js";
import {
  area,
  batchCount,
  equipment,
  extDevice,
  location,
  node,
  placement,
  plant,
  product,
  purchase,
  purchaseLine,
  rack,
  seedBatch,
  seedPacket,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { listGuides } from "../guides/service.js";
import { attachedSystems } from "../nodes/views.js";

export const FIND_KINDS = [
  "plant",
  "system",
  "room",
  "rack",
  "area",
  "vessel",
  "species",
  "packet",
  "node",
  "product",
  "equipment",
  "device",
  "purchase",
  "guide",
] as const;
export type FindKind = (typeof FIND_KINDS)[number];
/** Searched when no kinds are given: purchases only on request (every priced thing would have a purchase twin). */
const DEFAULT_FIND_KINDS = FIND_KINDS.filter((k) => k !== "purchase");

export type FindMatch = {
  id: string;
  kind: FindKind;
  name: string;
  /** Where it is ("Tote · Top shelf · Bedroom"), or a species' latin name. */
  where: string;
  /** Vessels: what's in it ("Basil 'Genovese' sown 2 Dec, 14 up · 2 plants"). */
  contents?: string;
  /** Set when it isn't in use any more: an ended plant, a retired system, vessel or equipment, a finished product, a device turned off. */
  status?: string;
  /** Set when it was found by one of its aliases (and no real name matched as well): that alias. */
  matched?: string;
};

/** Lower case without accents or extra spaces: " Jalapeño " → "jalapeno". */
const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** True when a and b differ by at most one inserted, deleted or changed letter. */
function withinOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** How well a query matches a name: 0 = not at all. */
function score(q: string, name: string): number {
  const n = normalize(name);
  if (!n) return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  const words = n.split(" ");
  if (words.some((w) => w.startsWith(q))) return 70;
  if (n.includes(q)) return 60;
  if (q.length >= 4 && (withinOne(q, n) || words.some((w) => withinOne(q, w)))) return 40;
  return 0;
}

type Candidate = Omit<FindMatch, "matched"> & { names: string[]; aliases?: string[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-02" → "2 Dec". */
const shortDay = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** Per vessel, a short line of what's in it: its active batches, then how many plants. */
async function vesselContents(db: Executor, vesselIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (vesselIds.length === 0) return out;
  const batches = await db
    .select()
    .from(seedBatch)
    .where(and(inArray(seedBatch.vesselId, vesselIds), eq(seedBatch.status, "active")))
    .orderBy(seedBatch.sownAt);
  const counts = batches.length
    ? await db
        .selectDistinctOn([batchCount.batchId], { batchId: batchCount.batchId, sprouted: batchCount.sprouted })
        .from(batchCount)
        .where(
          inArray(
            batchCount.batchId,
            batches.map((b) => b.id),
          ),
        )
        .orderBy(batchCount.batchId, desc(batchCount.time))
    : [];
  const sprouted = new Map(counts.map((c) => [c.batchId, c.sprouted]));
  const speciesIds = [...new Set(batches.map((b) => b.speciesId))];
  const common = new Map(
    (speciesIds.length
      ? await db.select({ id: species.id, data: species.data }).from(species).where(inArray(species.id, speciesIds))
      : []
    ).map((s) => [s.id, (s.data as Species).names.common]),
  );
  const plants = await db
    .select({ vesselId: placement.vesselId })
    .from(placement)
    .where(and(inArray(placement.vesselId, vesselIds), isNull(placement.validTo)));
  for (const id of vesselIds) {
    const lines = batches
      .filter((b) => b.vesselId === id)
      .map((b) => {
        const name = `${common.get(b.speciesId) ?? b.speciesId}${b.cultivar ? ` '${b.cultivar}'` : ""}`;
        const up = sprouted.get(b.id);
        return `${name} sown ${shortDay(b.sownAt)}${up !== undefined ? `, ${up} up` : ""}`;
      });
    const n = plants.filter((p) => p.vesselId === id).length;
    if (n) lines.push(`${n} plant${n === 1 ? "" : "s"}`);
    out.set(id, lines.length ? lines.join(" · ") : "empty");
  }
  return out;
}

async function candidates(db: Executor, kinds: Set<FindKind>): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const rooms = await db.select({ id: location.id, name: location.name, aliases: location.aliases }).from(location);
  const roomName = new Map(rooms.map((r) => [r.id, r.name]));
  const areas = await db
    .select({ id: area.id, name: area.name, locationId: area.locationId, aliases: area.aliases })
    .from(area);
  const areaName = new Map(areas.map((a) => [a.id, a.name]));
  /** "Top shelf · Bedroom", or just the room. */
  const spot = (roomId: string, areaId: string | null) =>
    [areaId ? areaName.get(areaId) : undefined, roomName.get(roomId)].filter(Boolean).join(" · ");
  if (kinds.has("room"))
    for (const r of rooms)
      out.push({ id: r.id, kind: "room", name: r.name, where: "", names: [r.name], aliases: r.aliases });
  if (kinds.has("rack")) {
    for (const r of await db.select().from(rack))
      out.push({
        id: r.id,
        kind: "rack",
        name: r.name,
        where: roomName.get(r.locationId) ?? "",
        names: [r.name],
        aliases: r.aliases,
      });
  }
  if (kinds.has("area")) {
    for (const a of areas)
      out.push({
        id: a.id,
        kind: "area",
        name: a.name,
        where: roomName.get(a.locationId) ?? "",
        names: [a.name],
        aliases: a.aliases,
      });
  }
  if (kinds.has("system")) {
    for (const s of await db.select().from(system))
      out.push({
        id: s.id,
        kind: "system",
        name: s.name,
        where: spot(s.locationId, s.areaId),
        names: [s.name],
        aliases: s.aliases,
        ...(s.status === "retired" && { status: s.status }),
      });
  }
  if (kinds.has("node")) {
    const rows = (await db.select().from(node)).filter((n) => n.status !== "removed");
    const systems = await attachedSystems(
      db,
      rows.map((n) => n.id),
    );
    for (const n of rows)
      out.push({
        id: n.id,
        kind: "node",
        name: n.name ?? n.id,
        where: systems.get(n.id)?.name ?? "not attached",
        names: [n.id, ...(n.name ? [n.name] : [])],
        aliases: n.aliases,
      });
  }
  if (kinds.has("vessel")) {
    for (const v of await db.select().from(vessel))
      out.push({
        id: v.id,
        kind: "vessel",
        name: v.name,
        where: spot(v.locationId, v.areaId),
        names: [v.name],
        aliases: v.aliases,
        ...(v.status !== "active" && { status: v.status }),
      });
  }
  if (kinds.has("plant")) {
    const plants = await db
      .select({ id: plant.id, name: plant.name, status: plant.status, aliases: plant.aliases })
      .from(plant);
    const { info, homes } = await scopeInfos(
      db,
      plants.map((p) => ({ type: "plant" as const, id: p.id })),
    );
    const homeAreas = await homeAreasOf(db, [...homes.values()]);
    for (const p of plants) {
      const home = homes.get(p.id);
      const homeName = home ? info.get(`${home.type}:${home.id}`)?.name : undefined;
      const homeArea = home ? homeAreas.get(`${home.type}:${home.id}`) : undefined;
      const room = info.get(`plant:${p.id}`)?.room ?? "";
      out.push({
        id: p.id,
        kind: "plant",
        name: p.name,
        where: [homeName, homeArea ? areaName.get(homeArea) : undefined, room].filter(Boolean).join(" · "),
        names: [p.name],
        aliases: p.aliases,
        ...(p.status !== "alive" && { status: p.status }),
      });
    }
  }
  const allSpecies =
    kinds.has("species") || kinds.has("packet")
      ? await db.select({ id: species.id, data: species.data, aliases: species.aliases }).from(species)
      : [];
  if (kinds.has("packet")) {
    const common = new Map(allSpecies.map((s) => [s.id, (s.data as Species).names]));
    for (const p of await db.select().from(seedPacket)) {
      const names = common.get(p.speciesId);
      out.push({
        id: p.id,
        kind: "packet",
        name: p.cultivar ?? names?.common ?? p.speciesId,
        where: names?.common ?? p.speciesId,
        names: [p.cultivar ?? "", names?.common ?? "", names?.latin ?? "", p.source ?? ""],
        aliases: p.aliases,
        ...(p.usedUpAt || (p.countKind === "exact" && p.count === 0) ? { status: "used_up" } : {}),
      });
    }
  }
  if (kinds.has("product")) {
    for (const p of await db.select().from(product))
      out.push({
        id: p.id,
        kind: "product",
        name: p.name,
        where: p.productRole.replace(/_/g, " "),
        names: [p.name],
        aliases: p.aliases,
        ...(p.archivedAt && { status: "archived" }),
      });
  }
  if (kinds.has("equipment")) {
    for (const e of await db.select().from(equipment))
      out.push({
        id: e.id,
        kind: "equipment",
        name: e.name,
        where: roomName.get(e.locationId) ?? "",
        names: [e.name],
        aliases: e.aliases,
        ...(e.status !== "active" && { status: e.status }),
      });
  }
  if (kinds.has("guide")) {
    const guides = await listGuides(db);
    for (const g of guides)
      out.push({
        id: g.id,
        kind: "guide",
        name: g.title,
        where: g.covers.name ?? "deleted thing",
        names: [g.title],
        aliases: [],
      });
  }
  if (kinds.has("device"))
    for (const d of await db.select().from(extDevice))
      out.push({
        id: d.id,
        kind: "device",
        name: d.name,
        where: d.topic,
        names: [d.name],
        aliases: d.aliases,
        ...(!d.enabled && { status: "off" }),
      });
  if (kinds.has("purchase")) {
    const lines = await db
      .select({ purchaseId: purchaseLine.purchaseId, what: purchaseLine.what, linkType: purchaseLine.linkType })
      .from(purchaseLine)
      .orderBy(purchaseLine.position);
    const whats = new Map<string, string[]>();
    const unlinked = new Map<string, string[]>();
    for (const l of lines) {
      whats.set(l.purchaseId, [...(whats.get(l.purchaseId) ?? []), l.what]);
      // A linked line is named after its thing: matching it would only find the thing again.
      if (!l.linkType) unlinked.set(l.purchaseId, [...(unlinked.get(l.purchaseId) ?? []), l.what]);
    }
    for (const p of await db.select().from(purchase))
      out.push({
        id: p.id,
        kind: "purchase",
        name: [p.shop, p.boughtOn].filter(Boolean).join(", "),
        where: (whats.get(p.id) ?? []).slice(0, 3).join(", "),
        names: [p.shop ?? "", ...(unlinked.get(p.id) ?? [])],
      });
  }
  if (kinds.has("species")) {
    for (const s of allSpecies) {
      const names = (s.data as Species).names;
      out.push({
        id: s.id,
        kind: "species",
        name: names.common,
        where: names.latin ?? "",
        names: [names.common, names.latin ?? "", s.id.replaceAll("-", " ")],
        aliases: s.aliases,
      });
    }
  }
  return out;
}

/** The area each system or vessel stands in, by "type:id". */
async function homeAreasOf(db: Executor, homes: { type: string; id: string }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = (type: string) => [...new Set(homes.filter((h) => h.type === type).map((h) => h.id))];
  const [systems, vessels] = [ids("system"), ids("vessel")];
  if (systems.length)
    for (const r of await db
      .select({ id: system.id, a: system.areaId })
      .from(system)
      .where(inArray(system.id, systems)))
      if (r.a) out.set(`system:${r.id}`, r.a);
  if (vessels.length)
    for (const r of await db
      .select({ id: vessel.id, a: vessel.areaId })
      .from(vessel)
      .where(inArray(vessel.id, vessels)))
      if (r.a) out.set(`vessel:${r.id}`, r.a);
  return out;
}

/**
 * Typo-tolerant lookup across plants, places, species, packets, nodes, products and equipment: exact, prefix, word prefix, substring, then one
 * letter off. Best first; everything that ties with the last one kept is returned too (two rooms called
 * "Bedroom" both come back, so the assistant asks which).
 */
export async function findEntities(
  db: Executor,
  query: string,
  opts: { kinds?: readonly FindKind[]; limit?: number } = {},
): Promise<FindMatch[]> {
  const q = normalize(query);
  if (!q) return [];
  const limit = opts.limit ?? 10;
  const scored = (await candidates(db, new Set(opts.kinds?.length ? opts.kinds : DEFAULT_FIND_KINDS)))
    .map((c) => {
      const real = Math.max(...c.names.map((n) => score(q, n)));
      let alias = 0;
      let matched: string | undefined;
      for (const a of c.aliases ?? []) {
        const sc = score(q, a);
        if (sc > alias) {
          alias = sc;
          matched = a;
        }
      }
      // An alias only shows when it beats every real name.
      const viaAlias = alias > real;
      return { c, s: Math.max(real, alias) - (c.status ? 1 : 0), matched: viaAlias ? matched : undefined };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name));
  const cut = scored.length > limit ? scored[limit - 1]!.s : -1;
  const found = scored
    .filter((x, i) => i < limit || x.s === cut)
    .map(({ c: { names: _names, aliases: _aliases, ...m }, matched }) => (matched ? { ...m, matched } : m));
  // Contents only for the vessels returned (it takes a few queries).
  const contents = await vesselContents(
    db,
    found.filter((m) => m.kind === "vessel").map((m) => m.id),
  );
  return found.map((m) => (m.kind === "vessel" ? { ...m, contents: contents.get(m.id) ?? "empty" } : m));
}
