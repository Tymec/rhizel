import type { Species } from "@rhizel/shared";
import { scopeInfos } from "../care/logs.js";
import type { Executor } from "../db/client.js";
import {
  equipment,
  location,
  node,
  plant,
  product,
  purchase,
  purchaseLine,
  rack,
  seedPacket,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { attachedSystems } from "../nodes/views.js";

export const FIND_KINDS = [
  "plant",
  "system",
  "room",
  "rack",
  "vessel",
  "species",
  "packet",
  "node",
  "product",
  "equipment",
  "purchase",
] as const;
export type FindKind = (typeof FIND_KINDS)[number];
/** Searched when no kinds are given: purchases only on request (every priced thing would have a purchase twin). */
export const DEFAULT_FIND_KINDS = FIND_KINDS.filter((k) => k !== "purchase");

export type FindMatch = {
  id: string;
  kind: FindKind;
  name: string;
  /** Where it is ("Tote · Bedroom"), or a species' latin name. */
  where: string;
  /** Set when it isn't in use any more: an ended plant, a retired system, vessel or equipment, a finished product. */
  status?: string;
};

/** Lower case without accents or extra spaces: " Jalapeño " → "jalapeno". */
export const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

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

type Candidate = FindMatch & { names: string[] };

async function candidates(db: Executor, kinds: Set<FindKind>): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const rooms = await db.select({ id: location.id, name: location.name }).from(location);
  const roomName = new Map(rooms.map((r) => [r.id, r.name]));
  if (kinds.has("room"))
    for (const r of rooms) out.push({ id: r.id, kind: "room", name: r.name, where: "", names: [r.name] });
  if (kinds.has("rack")) {
    for (const r of await db.select().from(rack))
      out.push({ id: r.id, kind: "rack", name: r.name, where: roomName.get(r.locationId) ?? "", names: [r.name] });
  }
  if (kinds.has("system")) {
    for (const s of await db.select().from(system))
      out.push({
        id: s.id,
        kind: "system",
        name: s.name,
        where: roomName.get(s.locationId) ?? "",
        names: [s.name],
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
      });
  }
  if (kinds.has("vessel")) {
    for (const v of await db.select().from(vessel))
      out.push({
        id: v.id,
        kind: "vessel",
        name: v.name,
        where: roomName.get(v.locationId) ?? "",
        names: [v.name],
        ...(v.status !== "active" && { status: v.status }),
      });
  }
  if (kinds.has("plant")) {
    const plants = await db.select({ id: plant.id, name: plant.name, status: plant.status }).from(plant);
    const { info, homes } = await scopeInfos(
      db,
      plants.map((p) => ({ type: "plant" as const, id: p.id })),
    );
    for (const p of plants) {
      const home = homes.get(p.id);
      const homeName = home ? info.get(`${home.type}:${home.id}`)?.name : undefined;
      const room = info.get(`plant:${p.id}`)?.room ?? "";
      out.push({
        id: p.id,
        kind: "plant",
        name: p.name,
        where: [homeName, room].filter(Boolean).join(" · "),
        names: [p.name],
        ...(p.status !== "alive" && { status: p.status }),
      });
    }
  }
  const allSpecies =
    kinds.has("species") || kinds.has("packet")
      ? await db.select({ id: species.id, data: species.data }).from(species)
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
        ...(e.status !== "active" && { status: e.status }),
      });
  }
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
      });
    }
  }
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
    .map((c) => ({ c, s: Math.max(...c.names.map((n) => score(q, n))) - (c.status ? 1 : 0) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name));
  const cut = scored.length > limit ? scored[limit - 1]!.s : -1;
  return scored.filter((x, i) => i < limit || x.s === cut).map(({ c: { names: _names, ...m } }) => m);
}
