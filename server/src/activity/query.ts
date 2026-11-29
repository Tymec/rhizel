import type {
  ActivityAction,
  ActivityEntry,
  ActivityPage,
  ActivityQuery,
  ActorType,
  TimelineEvent,
} from "@rhizel/shared";
import { and, count, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import { type Executor, isUuid } from "../db/client.js";
import { activity, location, plant, seedBatch, species, system, vessel } from "../db/schema.js";
import { HttpError } from "../errors.js";
import { timezoneFor } from "../settings/service.js";

type Row = typeof activity.$inferSelect;

const toEntry = (r: Row): ActivityEntry => ({
  id: r.id,
  time: r.time.toISOString(),
  actor: { type: r.actorType as ActorType, id: r.actorId, label: r.actorLabel },
  action: r.action as ActivityAction,
  target: r.targetType && r.targetId ? { type: r.targetType, id: r.targetId, label: r.targetLabel ?? "" } : null,
  entry: r.entryType && r.entryId ? { type: r.entryType, id: r.entryId } : null,
  place_id: r.placeId,
  data: r.data as Record<string, unknown>,
  reason: (r.reason as Record<string, unknown> | null) ?? null,
  group_id: r.groupId,
});

/** A timestamptz as Postgres prints it: "2026-11-20 10:00:00.123456+00". */
const PG_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/;

/** The cursor keeps Postgres' microseconds: a JS Date would round them and skip or repeat rows. */
const encode = (time: string, id: string) => Buffer.from(JSON.stringify([time, id])).toString("base64url");
function decode(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString());
    const ok =
      Array.isArray(v) && typeof v[0] === "string" && PG_TIME.test(v[0]) && typeof v[1] === "string" && isUuid(v[1]);
    if (ok) return [v[0], v[1]];
  } catch {}
  throw new HttpError(400, "invalid_input", "Bad page cursor");
}

/** Newest first, filtered; `next` is the cursor for the page after this one. */
export async function listActivity(db: Executor, config: Config, q: ActivityQuery): Promise<ActivityPage> {
  const where: SQL[] = [];
  if (q.actor_type) where.push(eq(activity.actorType, q.actor_type));
  if (q.place_id) where.push(eq(activity.placeId, q.place_id));
  if (q.target_type) where.push(eq(activity.targetType, q.target_type));
  if (q.target_id) where.push(eq(activity.targetId, q.target_id));
  if (q.group_id) where.push(eq(activity.groupId, q.group_id));
  if (q.until) {
    const tz = await timezoneFor(db, config);
    where.push(sql`${activity.time} < ((${q.until}::date + 1)::timestamp at time zone ${tz})`);
  }
  if (q.before) {
    const [time, id] = decode(q.before);
    where.push(sql`(${activity.time}, ${activity.id}) < (${time}::timestamptz, ${id}::uuid)`);
  }
  const rows = await db
    .select({ row: activity, cursor: sql<string>`${activity.time}::text` })
    .from(activity)
    .where(and(...where))
    .orderBy(desc(activity.time), desc(activity.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  // Whole-group counts, so the page can collapse an import or a graduation even when it spans pages.
  const ids = [...new Set(page.map((r) => r.row.groupId).filter((g): g is string => g !== null))];
  const counts = ids.length
    ? await db
        .select({ group: activity.groupId, action: activity.action, n: count() })
        .from(activity)
        .where(inArray(activity.groupId, ids))
        .groupBy(activity.groupId, activity.action)
    : [];
  const groups: ActivityPage["groups"] = {};
  for (const c of counts) {
    const key = c.group!;
    groups[key] ??= {};
    groups[key][c.action as ActivityAction] = c.n;
  }
  return {
    entries: await withLiveTargets(
      db,
      page.map((r) => toEntry(r.row)),
    ),
    next: rows.length > q.limit && last ? encode(last.cursor, last.row.id) : null,
    groups,
  };
}

/** The tables behind the targets the app can open (`targetPath` on the web). */
const OPENABLE = { plant, system, location, vessel, batch: seedBatch, species } as const;

/**
 * Targets removed since get `gone`, so the app doesn't open a missing page. A plant put back in its batch
 * (`batch.ungraduate`) points at that batch instead, when the batch is still there.
 */
export async function withLiveTargets(db: Executor, entries: ActivityEntry[]): Promise<ActivityEntry[]> {
  const live = new Set<string>();
  for (const [type, table] of Object.entries(OPENABLE)) {
    const ids = [
      ...new Set(
        entries
          .filter((e) => e.target?.type === type && (type === "species" || isUuid(e.target.id)))
          .map((e) => e.target!.id),
      ),
    ];
    if (!ids.length) continue;
    const found = await db.select({ id: table.id }).from(table).where(inArray(table.id, ids));
    for (const f of found) live.add(`${type}:${f.id}`);
  }
  const isGone = (t: NonNullable<ActivityEntry["target"]>) => t.type in OPENABLE && !live.has(`${t.type}:${t.id}`);
  const gonePlants = [
    ...new Set(entries.flatMap((e) => (e.target?.type === "plant" && isGone(e.target) ? [e.target.id] : []))),
  ];
  const backIn = new Map<string, { id: string; label: string }>();
  if (gonePlants.length) {
    const rows = await db
      .select({
        plantId: sql<string>`${activity.data}->'plant'->>'id'`,
        id: activity.targetId,
        label: activity.targetLabel,
      })
      .from(activity)
      .innerJoin(seedBatch, sql`${seedBatch.id}::text = ${activity.targetId}`)
      .where(and(eq(activity.action, "batch.ungraduate"), inArray(sql`${activity.data}->'plant'->>'id'`, gonePlants)));
    for (const r of rows) if (r.id) backIn.set(r.plantId, { id: r.id, label: r.label ?? "" });
  }
  return entries.map((e) => {
    if (!e.target || !isGone(e.target)) return e;
    const batch = e.target.type === "plant" ? backIn.get(e.target.id) : undefined;
    const moved = batch && { moved_to: { type: "batch", id: batch.id, label: batch.label } };
    return { ...e, target: { ...e.target, gone: true, ...moved } };
  });
}

/**
 * Marks timeline events made by an assistant or an automation: `data.via = { type, label }`.
 * Events are matched by their id, "<entry_type>:<entry_id>" (MB design §5.4).
 */
export async function withVia(db: Executor, events: TimelineEvent[]): Promise<TimelineEvent[]> {
  if (!events.length) return events;
  // (entry_type, entry_id) pairs, so activity_entry_idx serves the lookup.
  const pairs = events.map((e) => {
    const i = e.id.indexOf(":");
    return sql`(${e.id.slice(0, i)}, ${e.id.slice(i + 1)})`;
  });
  const rows = await db
    .select({
      key: sql<string>`${activity.entryType} || ':' || ${activity.entryId}`,
      type: activity.actorType,
      label: activity.actorLabel,
      time: activity.time,
    })
    .from(activity)
    .where(
      and(
        inArray(activity.actorType, ["assistant", "automation"]),
        sql`(${activity.entryType}, ${activity.entryId}) in (${sql.join(pairs, sql`, `)})`,
      ),
    )
    .orderBy(activity.time);
  const by = new Map<string, { type: string; label: string }>();
  for (const r of rows) if (!by.has(r.key)) by.set(r.key, { type: r.type, label: r.label });
  for (const e of events) {
    const via = by.get(e.id);
    if (via) e.data.via = via;
  }
  return events;
}
