import type { TimelineEvent, UpkeepScope } from "@rhizel/shared";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { withVia } from "../activity/query.js";
import { logCosts } from "../costs/scope.js";
import type { Executor } from "../db/client.js";
import { maintenance, manualReading, node, photo, system, systemLog } from "../db/schema.js";
import { timelineUses } from "../gear/uses.js";
import { nodeTimeline } from "../nodes/timeline.js";
import { alertTimeline } from "../rules/alerts.js";
import { assertScope } from "./logs.js";

/** A scope, optionally limited to a time window (a plant's stay in a system or vessel); `name` is shown on events of shared scopes. */
export type CareWindow = { type: UpkeepScope; id: string; from?: Date; to?: Date | null; name?: string };

const inWindow = (time: AnyPgColumn, w: CareWindow) =>
  and(
    w.from ? sql`${time} >= ${w.from.toISOString()}` : undefined,
    w.to ? sql`${time} <= ${w.to.toISOString()}` : undefined,
  );

/**
 * Care log entries and readings of the given scopes, as timeline events. `costs` gives each log's priced uses at the
 * scope shown (`cost_minor`, null when none).
 */
export async function careEvents(
  db: Executor,
  windows: CareWindow[],
  costs?: Map<string, number>,
): Promise<TimelineEvent[]> {
  if (!windows.length) return [];
  const logs = await db
    .select()
    .from(maintenance)
    .where(
      or(
        ...windows.map((w) =>
          and(eq(maintenance.scopeType, w.type), eq(maintenance.scopeId, w.id), inWindow(maintenance.time, w)),
        ),
      ),
    );
  const reads = await db
    .select()
    .from(manualReading)
    .where(
      or(
        ...windows.map((w) =>
          and(eq(manualReading.scopeType, w.type), eq(manualReading.scopeId, w.id), inWindow(manualReading.time, w)),
        ),
      ),
    );
  const nameOf = (type: string, id: string) => windows.find((w) => w.type === type && w.id === id)?.name;
  const uses = await timelineUses(db, { maintenance: logs.map((m) => m.id) });
  // A log a pot node's button made names that node ("button on <node>").
  const buttonIds = [
    ...new Set(
      logs.flatMap((m) => (m.data.via === "button" && typeof m.data.node_id === "string" ? [m.data.node_id] : [])),
    ),
  ];
  const nodeNames = new Map(
    buttonIds.length
      ? (await db.select({ id: node.id, name: node.name }).from(node).where(inArray(node.id, buttonIds))).map((n) => [
          n.id,
          n.name,
        ])
      : [],
  );
  const events: TimelineEvent[] = logs.map((m) => ({
    id: `maintenance:${m.id}`,
    time: m.time.toISOString(),
    kind: "maintenance",
    data: {
      maintenance_id: m.id,
      kind: m.kind,
      ...m.data,
      note: m.note,
      // Where it was logged, so the entry can open What you used on that scope.
      scope_type: m.scopeType,
      scope_id: m.scopeId,
      ...(nameOf(m.scopeType, m.scopeId) && { scope_name: nameOf(m.scopeType, m.scopeId) }),
      ...(m.data.via === "button" && {
        // The node's name, never its raw id: null when it has none (or is gone).
        via_button: nodeNames.get(String(m.data.node_id)) ?? null,
      }),
      uses: uses.get(m.id) ?? [],
      cost_minor: costs?.get(m.id) ?? null,
    },
  }));
  const entries = new Map<string, TimelineEvent>();
  for (const r of reads) {
    const e = entries.get(r.entryId) ?? {
      id: `reading:${r.entryId}`,
      time: r.time.toISOString(),
      kind: "reading" as const,
      data: {
        entry_id: r.entryId,
        note: r.note,
        ...(nameOf(r.scopeType, r.scopeId) && { scope_name: nameOf(r.scopeType, r.scopeId) }),
      },
    };
    e.data[r.metric] = r.value;
    entries.set(r.entryId, e);
  }
  return [...events, ...entries.values()];
}

export const newestFirst = (a: TimelineEvent, b: TimelineEvent) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0);

/** A photo as a timeline event. */
export const photoEvent = (ph: typeof photo.$inferSelect): TimelineEvent => ({
  id: `photo:${ph.id}`,
  time: ph.takenAt.toISOString(),
  kind: "photo",
  data: {
    photo_id: ph.id,
    owner_type: ph.ownerType,
    owner_id: ph.ownerId,
    caption: ph.caption,
    thumb_url: `/api/photos/${ph.id}/thumb`,
    full_url: `/api/photos/${ph.id}/full`,
  },
});

/** A system's, vessel's or equipment's own history: system log, care, readings, photos (UI design §6.5). */
export async function scopeTimeline(
  db: Executor,
  type: "system" | "vessel" | "equipment",
  id: string,
  tz: string,
): Promise<TimelineEvent[]> {
  await assertScope(db, type, id);
  const events = await careEvents(db, [{ type, id }], (await logCosts(db, tz, { type, id })).maintenance);
  if (type === "system") {
    const logs = await db
      .select({ id: systemLog.id, time: systemLog.time, kind: systemLog.kind, data: systemLog.data, name: system.name })
      .from(systemLog)
      .innerJoin(system, eq(system.id, systemLog.systemId))
      .where(eq(systemLog.systemId, id));
    for (const l of logs)
      events.push({
        id: `system_log:${l.id}`,
        time: l.time.toISOString(),
        kind: "system_log",
        data: { system_id: id, system_name: l.name, kind: l.kind, data: l.data },
      });
    events.push(...(await nodeTimeline(db, id)));
    events.push(...(await alertTimeline(db, id)));
  }
  const photos = await db
    .select()
    .from(photo)
    .where(and(eq(photo.ownerType, type), eq(photo.ownerId, id)))
    .orderBy(desc(photo.takenAt));
  events.push(...photos.map(photoEvent));
  return withVia(db, events.sort(newestFirst));
}
