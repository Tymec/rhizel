import {
  type CareKind,
  hasFallback,
  type NotWatchedView,
  PASSIVE_POT_TYPES,
  type PotType,
  type Trigger,
  type WatchView,
} from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { liveness } from "./liveness.js";

type Row = {
  system_id: string | null;
  system_type: string | null;
  role: string;
  node_id: string;
  node_name: string | null;
  power: "usb" | "battery";
  status: string;
  conn: "online" | "offline" | "asleep" | "unknown";
  conn_at: string | Date | null;
  next_wake_at: string | Date | null;
  last_seen_at: string | Date | null;
  report_s: number | null;
  pot_trigger: Trigger | null;
  verified_at: string | Date | null;
  quality: string | null;
  /** Its level sensor has an open `level_fault` alert. */
  faulty: boolean;
};

const date = (v: string | Date | null) => (v ? new Date(v) : null);

/** Open bindings that can watch a care kind: a unit's `level_low`, a pot node's moisture or float. */
async function rows(db: Executor): Promise<Row[]> {
  return (await db.execute(sql`
    SELECT CASE WHEN b.target_type = 'system' THEN b.target_id ELSE r.system_id END AS system_id,
      s.type AS system_type, b.role, n.id AS node_id, n.name AS node_name, n.power, n.status, n.conn, n.conn_at,
      n.next_wake_at, n.last_seen_at, n.report_s, n.pot_trigger, b.verified_at, q.quality,
      EXISTS (SELECT 1 FROM alert a WHERE b.role = 'level_low' AND a.kind = 'level_fault' AND a.scope_type = 'node'
        AND a.scope_id = b.node_id AND a.metric = b.entity_id AND a.closed_at IS NULL) AS faulty
    FROM binding b JOIN node n ON n.id = b.node_id
    LEFT JOIN reservoir r ON b.target_type = 'reservoir' AND r.id = b.target_id
    LEFT JOIN system s ON b.target_type = 'system' AND s.id = b.target_id
    LEFT JOIN LATERAL (
      SELECT x.quality FROM sample x WHERE b.role = 'soil_moisture' AND x.node_id = b.node_id
        AND x.entity_id = b.entity_id ORDER BY x.time DESC LIMIT 1) q ON true
    WHERE b.valid_to IS NULL AND b.role IN ('level_low', 'soil_moisture', 'level_pot') AND n.removed_at IS NULL`)) as unknown as Row[];
}

const live = (r: Row, now: Date) => {
  const l = liveness(
    {
      power: r.power,
      conn: r.conn,
      connAt: date(r.conn_at),
      nextWakeAt: date(r.next_wake_at),
      lastSeenAt: date(r.last_seen_at),
      reportS: r.report_s,
    },
    now,
  );
  return l === "online" || l === "asleep" || l === "late";
};

/**
 * A pot node's binding on a passive pot whose type gives its role meaning (moisture on soil, the float on the
 * rest), with the kind it decides; null for anything else (a node on a non-pot system stays in fallback).
 */
function potBinding(r: Row): { potType: PotType; kind: CareKind } | null {
  if (!r.system_id || r.power !== "battery" || r.status !== "attached") return null;
  if (!(PASSIVE_POT_TYPES as readonly string[]).includes(r.system_type ?? "")) return null;
  const potType = r.system_type as PotType;
  if (r.role === "soil_moisture" && potType === "soil_pot") return { potType, kind: "water" };
  if (r.role === "level_pot" && potType !== "soil_pot") return { potType, kind: "top_up" };
  return null;
}

/** Why a pot binding isn't watching now, or null when it is. */
function notWatchingReason(r: Row, now: Date): WatchView["reason"] {
  if (!live(r, now)) return "offline";
  if ((r.pot_trigger ?? { mode: "off" }).mode === "off") return "trigger_off";
  if (r.role === "soil_moisture" && r.quality !== "ok") return "uncalibrated";
  if (r.role === "level_pot" && !r.verified_at) return "unverified";
  return null;
}

/**
 * The care kinds a node decides now, per system: their timed task steps aside (MG design, Behaviour). A unit's
 * `level_low` watches `top_up` while the node is live and the sensor has no open fault alert; a pot node's
 * calibrated moisture on a soil pot watches `water`, its verified float on the other passive pots `top_up`, while
 * live and its trigger is on.
 */
export async function watchedKinds(db: Executor, now: Date): Promise<Map<string, Set<CareKind>>> {
  const out = new Map<string, Set<CareKind>>();
  const add = (systemId: string, kind: CareKind) => {
    const set = out.get(systemId) ?? new Set<CareKind>();
    set.add(kind);
    out.set(systemId, set);
  };
  for (const r of await rows(db)) {
    if (!r.system_id) continue;
    if (r.role === "level_low") {
      if (live(r, now) && !r.faulty) add(r.system_id, "top_up");
      continue;
    }
    const pot = potBinding(r);
    if (pot && notWatchingReason(r, now) === null) add(r.system_id, pot.kind);
  }
  return out;
}

/** Per pot with a pot node bound: whether it watches its kind, and if not, why and what runs instead. */
export async function potWatch(db: Executor, now: Date): Promise<Map<string, WatchView>> {
  const out = new Map<string, WatchView>();
  for (const r of await rows(db)) {
    const pot = potBinding(r);
    if (!pot || !r.system_id) continue;
    const reason = notWatchingReason(r, now);
    const view: WatchView = {
      state: reason === null ? "watched" : hasFallback(pot.potType) ? "schedule" : "not_watched",
      kind: pot.kind,
      node_id: r.node_id,
      node_name: r.node_name,
      reason,
      since: reason === "offline" ? ((date(r.last_seen_at) ?? date(r.conn_at))?.toISOString() ?? null) : null,
    };
    // Two nodes on one pot: the one watching wins.
    if (!out.has(r.system_id) || view.state === "watched") out.set(r.system_id, view);
  }
  return out;
}

/**
 * GET /api/care/not-watched: pots with a living plant whose node isn't watching and that have no interval to fall
 * back on (hydroculture, water culture). One quiet line each on Today, never a task or an alert. Empty pots stay quiet.
 */
export async function notWatched(db: Executor, now: Date): Promise<NotWatchedView[]> {
  const pots = [...(await potWatch(db, now))].filter(([, w]) => w.state === "not_watched");
  if (pots.length === 0) return [];
  const ids = pots.map(([id]) => id);
  const info = (await db.execute(sql`
    SELECT s.id, s.name, l.name AS room FROM system s LEFT JOIN location l ON l.id = s.location_id
    WHERE s.id IN (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}) AND s.status <> 'retired' AND EXISTS (
      SELECT 1 FROM placement p JOIN site x ON x.id = p.site_id JOIN plant pl ON pl.id = p.plant_id
      WHERE x.system_id = s.id AND p.valid_to IS NULL AND pl.status = 'alive')`)) as unknown as {
    id: string;
    name: string;
    room: string | null;
  }[];
  const byId = new Map(info.map((i) => [i.id, i]));
  return pots.flatMap(([id, w]) => {
    const i = byId.get(id);
    if (!i) return [];
    return [
      {
        system_id: id,
        name: i.name,
        room: i.room,
        node_id: w.node_id,
        node_name: w.node_name,
        reason: w.reason,
        since: w.since,
      },
    ];
  });
}
