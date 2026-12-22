import {
  addDays,
  type BatchHeat,
  type BatchHeatView,
  type BatchView,
  daysBetween,
  HEAT_COMPARE_MIN,
  HEAT_SINCE_KEY,
  type HeatClass,
  type HeatComparison,
  type HeatGroup,
  type HeatSpan,
  parseLocalTime,
  todayIn,
} from "@rhizel/shared";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { activity, equipment, equipmentPeriod, seedBatch, setting, species, vessel } from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { toBatchViews } from "../propagation/batches.js";

type BatchRow = typeof seedBatch.$inferSelect;
/** A stretch of time; `to` null = still going. */
type Stretch = { from: Date; to: Date | null };
/** A tray on one heater without a break. */
type Run = Stretch & { equipmentId: string | null; name: string; setpointC: number | null };
/** What a deleted heater leaves in its Activity entry, so the trays it warmed don't turn into "no heat". */
export type KeptRun = { vessel_id: string; from: string; to: string; setpoint_c: number | null };

const covers = (s: Stretch, t: Date) => s.from <= t && (!s.to || t < s.to);

/** The first day heat was recorded, in the grower's timezone. */
async function recordedSince(tx: Executor, tz: string): Promise<string | null> {
  const [row] = await tx.select().from(setting).where(eq(setting.key, HEAT_SINCE_KEY));
  const at = new Date(String(row?.value ?? ""));
  return Number.isNaN(at.getTime()) ? null : todayIn(tz, at);
}

/** Every recorded run of picked heaters, per tray. Without `vesselIds`: of the given heaters, for every tray. */
async function recordedRuns(
  tx: Executor,
  heaters: (typeof equipment.$inferSelect)[],
  vesselIds?: Set<string>,
): Promise<Map<string, Run[]>> {
  const out = new Map<string, Run[]>();
  if (heaters.length === 0) return out;
  const ids = heaters.map((h) => h.id);
  const periods = await tx
    .select()
    .from(equipmentPeriod)
    .where(inArray(equipmentPeriod.equipmentId, ids))
    .orderBy(asc(equipmentPeriod.startsAt), asc(equipmentPeriod.id));
  // Set temperatures are not in the periods: a past one is the old value of the first change after it.
  const setpoints = await tx
    .select({
      id: activity.targetId,
      time: activity.time,
      was: sql<number | null>`${activity.data}#>'{changes,setpoint_c,0}'`,
    })
    .from(activity)
    .where(
      and(
        eq(activity.targetType, "equipment"),
        eq(activity.action, "equipment.update"),
        inArray(activity.targetId, ids),
        isNotNull(sql`${activity.data}#>'{changes,setpoint_c}'`),
      ),
    )
    .orderBy(asc(activity.time), asc(activity.id));
  for (const h of heaters) {
    const open = new Map<string, Run>();
    for (const p of periods.filter((p) => p.equipmentId === h.id)) {
      const now = new Set(p.active ? p.serves.filter((s) => s.type === "vessel").map((s) => s.id) : []);
      for (const [v, run] of open)
        if (!now.has(v)) {
          run.to = p.startsAt;
          open.delete(v);
        }
      for (const v of now) {
        if (open.has(v) || (vesselIds && !vesselIds.has(v))) continue;
        const run: Run = { equipmentId: h.id, name: h.name, from: p.startsAt, to: null, setpointC: h.setpointC };
        open.set(v, run);
        out.set(v, [...(out.get(v) ?? []), run]);
      }
    }
    for (const run of [...out.values()].flat()) {
      if (run.equipmentId !== h.id || !run.to) continue;
      const later = setpoints.find((s) => s.id === h.id && s.time >= run.to!);
      if (later) run.setpointC = later.was;
    }
  }
  return out;
}

/** What a heater about to be deleted warmed, to keep in its Activity entry. */
export async function runsToKeep(tx: Executor, heater: typeof equipment.$inferSelect): Promise<KeptRun[]> {
  const runs = await recordedRuns(tx, [heater]);
  return [...runs].flatMap(([vessel_id, list]) =>
    list.map((r) => ({
      vessel_id,
      from: r.from.toISOString(),
      to: (r.to ?? clockNow()).toISOString(),
      setpoint_c: r.setpointC,
    })),
  );
}

/** When each tray was archived: picks of an archived tray are stale and warm nothing. */
async function archivedSpells(tx: Executor, vesselIds: string[]): Promise<Map<string, Stretch[]>> {
  const rows = await tx
    .select({ id: activity.targetId, time: activity.time, to: sql<string>`${activity.data}#>>'{changes,status,1}'` })
    .from(activity)
    .where(
      and(
        eq(activity.targetType, "vessel"),
        eq(activity.action, "vessel.update"),
        inArray(activity.targetId, vesselIds),
        isNotNull(sql`${activity.data}#>'{changes,status}'`),
      ),
    )
    .orderBy(asc(activity.time), asc(activity.id));
  const out = new Map<string, Stretch[]>();
  for (const r of rows) {
    const list = out.get(r.id!) ?? [];
    const last = list.at(-1);
    if (r.to === "archived") list.push({ from: r.time, to: null });
    else if (last && !last.to) last.to = r.time;
    out.set(r.id!, list);
  }
  return out;
}

/** The heat each tray had, by the same rules as the live Heated answer. */
async function heatOfTrays(tx: Executor, vesselIds: string[]) {
  const trays = new Map((await tx.select().from(vessel).where(inArray(vessel.id, vesselIds))).map((v) => [v.id, v]));
  const heaters = await tx
    .select()
    .from(equipment)
    .where(eq(equipment.kind, "heater"))
    .orderBy(asc(equipment.name), asc(equipment.id));
  const runs = await recordedRuns(tx, heaters, new Set(vesselIds));
  const deleted = await tx
    .select({ name: activity.targetLabel, heat: sql<KeptRun[]>`${activity.data}->'heat'` })
    .from(activity)
    .where(
      and(
        eq(activity.targetType, "equipment"),
        eq(activity.action, "equipment.delete"),
        isNotNull(sql`${activity.data}->'heat'`),
      ),
    );
  for (const d of deleted)
    for (const k of d.heat) {
      if (!trays.has(k.vessel_id)) continue;
      const run = { equipmentId: null, name: d.name ?? "", setpointC: k.setpoint_c };
      runs.set(k.vessel_id, [...(runs.get(k.vessel_id) ?? []), { ...run, from: new Date(k.from), to: new Date(k.to) }]);
    }
  const archived = await archivedSpells(tx, vesselIds);
  const roomOf = new Map(heaters.map((h) => [h.id, h.locationId]));
  // A pick still open on a tray in another room is stale, as in the live answer.
  const live = (vesselId: string, r: Run) =>
    r.to !== null || !r.equipmentId || roomOf.get(r.equipmentId) === trays.get(vesselId)?.locationId;
  const wholeRoom = heaters.filter((h) => h.wholeRoom);
  const wholePeriods = wholeRoom.length
    ? await tx
        .select()
        .from(equipmentPeriod)
        .where(
          inArray(
            equipmentPeriod.equipmentId,
            wholeRoom.map((h) => h.id),
          ),
        )
        .orderBy(asc(equipmentPeriod.startsAt), asc(equipmentPeriod.id))
    : [];
  return {
    /** The heater under a tray at a moment; `prefer` (the one before it) when there are more. */
    at(vesselId: string, t: Date, prefer: Run | null): Run | null {
      if ((archived.get(vesselId) ?? []).some((s) => covers(s, t))) return null;
      const on = (runs.get(vesselId) ?? []).filter((r) => covers(r, t) && live(vesselId, r));
      return on.find((r) => r === prefer) ?? on[0] ?? null;
    },
    /** The whole-room heaters in use in the tray's room at some moment between two. */
    wholeRoom(vesselId: string, from: Date, to: Date) {
      return wholeRoom
        .filter((h) => h.locationId === trays.get(vesselId)?.locationId)
        .filter((h) => {
          const mine = wholePeriods.filter((p) => p.equipmentId === h.id);
          return mine.some((p, i) => p.active && p.startsAt <= to && (mine[i + 1]?.startsAt ?? to) >= from);
        })
        .map((h) => ({ equipment_id: h.id, name: h.name }));
    },
  };
}

const classOf = (on: number, days: number): HeatClass => (on === 0 ? "no_heat" : on * 2 > days ? "on_heat" : "part");

/**
 * The heat record of seed batches. A day counts as on heat when a heater was under the tray at its end (now, for
 * today). A batch never changes tray, so its record is its tray's.
 */
async function heatOfBatches(
  tx: Executor,
  rows: BatchRow[],
  views: Map<string, BatchView>,
  tz: string,
): Promise<Map<string, BatchHeat>> {
  const out = new Map<string, BatchHeat>();
  if (rows.length === 0) return out;
  const since = await recordedSince(tx, tz);
  const trays = await heatOfTrays(tx, [...new Set(rows.map((r) => r.vesselId))]);
  const now = clockNow();
  const midnight = (day: string) => parseLocalTime(`${day}T00:00`, tz) ?? new Date(`${day}T00:00:00Z`);
  for (const r of rows) {
    const end = r.doneAt && r.doneAt < now ? r.doneAt : now;
    const last = todayIn(tz, end);
    const days = Math.max(1, daysBetween(r.sownAt, last) + 1);
    const whole_room = trays.wholeRoom(r.vesselId, midnight(r.sownAt), end);
    if (!since || r.sownAt < since) {
      out.set(r.id, {
        class: "not_known",
        recorded_since: since,
        days_on_heat: null,
        days,
        until_sprout: null,
        spans: [],
        whole_room,
      });
      continue;
    }
    const byDay: (Run | null)[] = [];
    for (let i = 0; i < days; i++) {
      const over = midnight(addDays(r.sownAt, i + 1));
      // The day's last moment: a mat that arrives at midnight belongs to the next day.
      const t = over > end ? end : new Date(over.getTime() - 1);
      byDay.push(trays.at(r.vesselId, t, byDay.at(-1) ?? null));
    }
    const spans: HeatSpan[] = [];
    byDay.forEach((run, i) => {
      const day = addDays(r.sownAt, i);
      const cur = spans.at(-1);
      if (cur && i > 0 && byDay[i - 1]?.equipmentId === run?.equipmentId && byDay[i - 1]?.name === run?.name) {
        cur.to = day;
        cur.days += 1;
        cur.setpoint_c = run?.setpointC ?? null;
      } else
        spans.push({
          equipment_id: run?.equipmentId ?? null,
          name: run?.name ?? null,
          from: day,
          to: day,
          days: 1,
          setpoint_c: run?.setpointC ?? null,
        });
    });
    if (r.status === "active") spans.at(-1)!.to = null;
    const view = views.get(r.id)!;
    const counted = view.counts.find((c) => c.sprouted > 0);
    const sprouted_on =
      view.days_to_first_sprout !== null
        ? addDays(r.sownAt, view.days_to_first_sprout)
        : counted
          ? todayIn(tz, new Date(counted.time))
          : null;
    // Up to the day of the first sprout, which itself doesn't count; at least the day of sowing.
    const window = sprouted_on ? Math.min(days, Math.max(1, daysBetween(r.sownAt, sprouted_on))) : days;
    const on = (n: number) => byDay.slice(0, n).filter(Boolean).length;
    out.set(r.id, {
      class: classOf(on(window), window),
      recorded_since: since,
      days_on_heat: on(days),
      days,
      until_sprout: { days_on_heat: on(window), days: window, sprouted_on },
      spans: spans.reverse(),
      whole_room,
    });
  }
  return out;
}

function groupOf(list: { view: BatchView; heat: BatchHeat }[]): HeatGroup & { days: number | null } {
  const sum = (f: (v: BatchView) => number) => list.reduce((n, l) => n + f(l.view), 0);
  const sown = sum((v) => v.sown_count);
  const sprouted = sum((v) => Math.max(...v.counts.map((c) => c.sprouted)));
  const known = list.flatMap((l) => l.view.days_to_first_sprout ?? []);
  return {
    batches: list.length,
    sown,
    sprouted,
    rate: null,
    days_to_first_sprout: null,
    whole_room: list.filter((l) => l.heat.whole_room.length > 0).length,
    days: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
  };
}

/** Every batch of a plant kind, on heat beside no heat. Rates only once both sides have enough batches and seeds. */
export async function speciesHeat(tx: Executor, speciesId: string, tz: string): Promise<HeatComparison> {
  return (await recordOf(tx, speciesId, tz)).compare;
}

async function recordOf(tx: Executor, speciesId: string, tz: string) {
  const [kind] = await tx.select({ id: species.id }).from(species).where(eq(species.id, speciesId));
  if (!kind) throw new NotFoundError(`No species "${speciesId}"`);
  const rows = await tx
    .select()
    .from(seedBatch)
    .where(eq(seedBatch.speciesId, speciesId))
    .orderBy(desc(seedBatch.sownAt));
  const views = new Map((await toBatchViews(tx, rows, tz)).map((v) => [v.id, v]));
  const heat = await heatOfBatches(tx, rows, views, tz);
  const all = rows.map((r) => ({ view: views.get(r.id)!, heat: heat.get(r.id)! }));
  // A batch still waiting for its first sprout says nothing yet; one that is done with none up does.
  const counted = all.filter(
    ({ view }) => view.counts.length > 0 && (view.status !== "active" || view.counts.some((c) => c.sprouted > 0)),
  );
  const of = (c: HeatClass) => counted.filter((b) => b.heat.class === c);
  const sides = [groupOf(of("on_heat")), groupOf(of("no_heat"))] as const;
  const enough = sides.every((g) => g.batches >= HEAT_COMPARE_MIN.batches && g.sown >= HEAT_COMPARE_MIN.seeds);
  const side = ({ days, ...g }: (typeof sides)[number]): HeatGroup =>
    enough ? { ...g, rate: g.sprouted / g.sown, days_to_first_sprout: days } : g;
  const compare: HeatComparison = {
    species_id: speciesId,
    on_heat: side(sides[0]),
    no_heat: side(sides[1]),
    enough,
    left_out: {
      part: of("part").length,
      not_known: of("not_known").length,
      not_counted: all.length - counted.length,
    },
  };
  return { heat, compare };
}

/** GET /api/seed-batches/:id/heat: the batch's own record and its plant kind's comparison. */
export async function batchHeat(tx: Executor, batchId: string, tz: string): Promise<BatchHeatView> {
  const [row] = await tx.select().from(seedBatch).where(eq(seedBatch.id, batchId));
  if (!row) throw new NotFoundError("No such seed batch");
  const { heat, compare } = await recordOf(tx, row.speciesId, tz);
  return { heat: heat.get(batchId)!, compare };
}
