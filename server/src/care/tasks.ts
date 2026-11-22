import {
  addDays,
  CARE_KINDS,
  type CareKind,
  type CareScope,
  type CareState,
  careState,
  daysBetween,
  type DoneInput,
  effectiveProfile,
  intersectRanges,
  outOfRange,
  type Range,
  type ReadingMetric,
  type Species,
  type SpeciesStage,
  type TaskView,
} from "@hydrocore/shared";
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { careRule, maintenance, placement, plant, plantStage, reservoir, site, species, system, task, vessel } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import type { Executor } from "../places/service.js";
import { todayIn } from "../plants/service.js";
import { timezoneFor } from "../settings/service.js";
import { addMaintenance, addReading, assertScope, latestReadings, plantHome, type ScopeInfo, type ScopeRef } from "./logs.js";
import { scopeCare } from "./rules.js";

const order = (k: string) => CARE_KINDS.indexOf(k as CareKind);
const RANK: Record<CareState, number> = { overdue: 0, soon: 1, ok: 2, none: 3 };

/** Every scope that can have tasks: systems not retired, active vessels, living plants. */
async function liveScopes(db: Executor): Promise<ScopeRef[]> {
  const [s, v, p] = await Promise.all([
    db.select({ id: system.id }).from(system).where(ne(system.status, "retired")),
    db.select({ id: vessel.id }).from(vessel).where(eq(vessel.status, "active")),
    db.select({ id: plant.id }).from(plant).where(eq(plant.status, "alive")),
  ]);
  return [...s.map((x) => ({ type: "system" as const, id: x.id })), ...v.map((x) => ({ type: "vessel" as const, id: x.id })), ...p.map((x) => ({ type: "plant" as const, id: x.id }))];
}

const halfLitres = (l: number) => Math.max(0.5, Math.round(l * 2) / 2);
const litres = (l: number) => `about ${Number.isInteger(l) ? l : l.toFixed(1)} L`;

/** "about 3.5 L": the last top-up's litres, else 10 % of the reservoir (04 §4a amounts). */
async function topUpHint(db: Executor, scope: ScopeRef): Promise<string | null> {
  const [last] = await db
    .select({ data: maintenance.data })
    .from(maintenance)
    .where(and(eq(maintenance.scopeType, scope.type), eq(maintenance.scopeId, scope.id), eq(maintenance.kind, "top_up"), sql`${maintenance.data} ? 'litres'`))
    .orderBy(desc(maintenance.time))
    .limit(1);
  const l = Number((last?.data as { litres?: number } | undefined)?.litres);
  if (l > 0) return litres(halfLitres(l));
  if (scope.type !== "system") return null;
  const [res] = await db.select({ volume: reservoir.volumeL }).from(reservoir).where(eq(reservoir.systemId, scope.id));
  return res?.volume ? litres(halfLitres(res.volume * 0.1)) : null;
}

type ListOpts = { days: number; now?: Date };

/** Interval tasks derived from the rules plus open one-off and reading tasks, due by today + `days` (plan 3). */
export async function listTasks(db: Executor, config: Config, { days, now = new Date() }: ListOpts): Promise<TaskView[]> {
  const tz = await timezoneFor(db, config);
  const today = todayIn(tz, now);
  const until = addDays(today, days);
  const out: TaskView[] = [];
  const info = new Map<string, ScopeInfo>();
  const scopeInfo = async (s: ScopeRef) => {
    const k = `${s.type}:${s.id}`;
    if (!info.has(k)) info.set(k, await assertScope(db, s.type, s.id));
    return info.get(k)!;
  };
  const view = async (s: ScopeRef, t: Omit<TaskView, "scope" | "state" | "late_days">): Promise<TaskView> => {
    const i = await scopeInfo(s);
    return { ...t, scope: { type: s.type, id: s.id, name: i.name, room: i.room }, state: careState(t.due, today), late_days: Math.max(0, daysBetween(t.due, today)) };
  };

  const scopes = await liveScopes(db);
  for (const s of scopes) {
    const { kinds } = await scopeCare(db, s, tz, today);
    for (const k of kinds) {
      if (!k.rule_id || !k.due || k.due > until) continue;
      out.push(await view(s, { id: `rule:${k.rule_id}`, kind: k.kind, text: k.text, due: k.due, hint: k.kind === "top_up" ? await topUpHint(db, s) : null, source: "rule" }));
    }
  }

  const live = new Set(scopes.map((s) => `${s.type}:${s.id}`));
  const rows = await db.select().from(task).where(or(eq(task.state, "open"), eq(task.state, "snoozed")));
  for (const r of rows) {
    const s = { type: r.scopeType as CareScope, id: r.scopeId };
    if (!live.has(`${s.type}:${s.id}`)) continue;
    const due = r.snoozedUntil && r.snoozedUntil > r.due ? r.snoozedUntil : r.due;
    if (due > until) continue;
    const reading = r.source === "reading";
    out.push(await view(s, { id: r.id, kind: r.kind as CareKind, text: reading ? null : r.text, due, hint: reading ? r.text : null, source: r.source as "reading" | "one_off" }));
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || order(a.kind) - order(b.kind));
}

// ------------------------------------------------------------------------------- done / snooze / skip

type Found = { rule: typeof careRule.$inferSelect; row?: undefined } | { row: typeof task.$inferSelect; rule?: undefined };

async function findTask(db: Executor, id: string): Promise<Found> {
  if (id.startsWith("rule:")) {
    const ruleId = id.slice(5);
    const [rule] = /^[0-9a-f-]{36}$/.test(ruleId) ? await db.select().from(careRule).where(eq(careRule.id, ruleId)) : [];
    if (!rule) throw new NotFoundError("No such task");
    return { rule };
  }
  const [row] = /^[0-9a-f-]{36}$/.test(id) ? await db.select().from(task).where(eq(task.id, id)) : [];
  if (!row) throw new NotFoundError("No such task");
  return { row };
}

export async function completeTask(db: Db, config: Config, id: string, input: DoneInput): Promise<{ maintenance_id?: string; reading_entry_id?: string }> {
  return db.transaction(async (tx) => {
    const found = await findTask(tx, id);
    const src = found.rule ?? found.row;
    const scope = { scope_type: src.scopeType as CareScope, scope_id: src.scopeId };
    let result: { maintenance_id?: string; reading_entry_id?: string };
    if (src.kind === "reading") {
      if (!input.reading) throw new HttpError(400, "invalid_input", "Give the reading's values");
      const r = await addReading(tx, { ...scope, ...input.reading, at: input.at });
      await checkReadingTargets(tx, config, r.scope, input.reading);
      result = { reading_entry_id: r.entry_id };
    } else {
      const m = await addMaintenance(tx, { ...scope, kind: src.kind as Exclude<CareKind, "reading">, at: input.at, data: input.data, note: src.kind === "custom" ? (src.text ?? undefined) : undefined });
      result = { maintenance_id: m.id };
    }
    if (found.rule) await tx.update(careRule).set({ snoozedUntil: null }).where(eq(careRule.id, found.rule.id));
    else await tx.update(task).set({ state: "done", doneAt: new Date(), maintenanceId: result.maintenance_id ?? null }).where(eq(task.id, found.row.id));
    return result;
  });
}

export async function snoozeTask(db: Executor, config: Config, id: string, days: number): Promise<void> {
  const found = await findTask(db, id);
  const until = addDays(todayIn(await timezoneFor(db, config)), days);
  if (found.rule) await db.update(careRule).set({ snoozedUntil: until }).where(eq(careRule.id, found.rule.id));
  // A snoozed one-off stays open (snoozed_until hides it), so a reading can still find and close it.
  else await db.update(task).set({ snoozedUntil: until }).where(eq(task.id, found.row.id));
}

/** Skip this time: an interval restarts from today; a one-off task is dropped. */
export async function skipTask(db: Executor, id: string): Promise<void> {
  const found = await findTask(db, id);
  if (found.rule) await db.update(careRule).set({ anchorAt: new Date(), snoozedUntil: null }).where(eq(careRule.id, found.rule.id));
  else await db.update(task).set({ state: "skipped" }).where(eq(task.id, found.row.id));
}

/** Undo of a done one-off task: deleting its log entry opens it again. */
/** After a reading is deleted (Undo), the adjust tasks follow the latest reading that is left. */
export async function recheckReadings(db: Executor, config: Config, scope: ScopeRef): Promise<void> {
  const latest = await latestReadings(db, scope.type, scope.id);
  const values = { ph: latest.ph?.value, ec: latest.ec?.value };
  const cleared = (["ph", "ec"] as const).filter((m) => values[m] === undefined);
  await checkReadingTargets(db, config, scope, values, cleared);
}

export async function reopenTaskFor(db: Executor, maintenanceId: string): Promise<void> {
  await db.update(task).set({ state: "open", doneAt: null, maintenanceId: null }).where(eq(task.maintenanceId, maintenanceId));
}

// ---------------------------------------------------------------------------------- reading targets

/** A system's targets: the overlap of its living plants' effective profiles (07 §1a). */
export async function systemTargets(db: Executor, systemId: string): Promise<{ ph?: Range; ec?: Range; water_c?: Range }> {
  const plants = await db
    .select({ id: plant.id, speciesId: plant.speciesId, overrides: plant.careOverrides })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(and(eq(site.systemId, systemId), isNull(placement.validTo), eq(plant.status, "alive")));
  if (!plants.length) return {};
  const sp = await db.select().from(species).where(inArray(species.id, [...new Set(plants.map((p) => p.speciesId))]));
  const stages = await db
    .selectDistinctOn([plantStage.plantId], { plantId: plantStage.plantId, stage: plantStage.stage })
    .from(plantStage)
    .where(inArray(plantStage.plantId, plants.map((p) => p.id)))
    .orderBy(plantStage.plantId, desc(plantStage.time));
  const profiles = plants.map((p) => {
    const data = sp.find((s) => s.id === p.speciesId)?.data as Species | undefined;
    const stage = stages.find((s) => s.plantId === p.id)?.stage as SpeciesStage | undefined;
    return data && stage ? effectiveProfile(data, stage, (p.overrides ?? {}) as Record<string, never>) : {};
  });
  return {
    ph: intersectRanges(profiles.map((p) => p.ph)),
    ec: intersectRanges(profiles.map((p) => p.ec)),
    water_c: intersectRanges(profiles.map((p) => p.water_c)),
  };
}

const ADJUST: Partial<Record<ReadingMetric, { kind: CareKind; label: string }>> = { ph: { kind: "ph_adjust", label: "pH" }, ec: { kind: "ec_adjust", label: "EC" } };

/** Out-of-range pH/EC opens one adjust task per scope and metric (04 §4a manual-reading trigger); back in range closes it. */
export async function checkReadingTargets(
  db: Executor,
  config: Config,
  scope: ScopeRef,
  values: Partial<Record<ReadingMetric, number>>,
  /** Metrics with no reading left: their open adjust task closes (used after an Undo). */
  cleared: readonly ReadingMetric[] = [],
): Promise<void> {
  if (scope.type !== "system") return;
  const targets = await systemTargets(db, scope.id);
  const today = todayIn(await timezoneFor(db, config));
  for (const metric of ["ph", "ec"] as const) {
    const value = values[metric];
    const adjust = ADJUST[metric]!;
    const where = and(eq(task.scopeType, scope.type), eq(task.scopeId, scope.id), eq(task.kind, adjust.kind), eq(task.source, "reading"), or(eq(task.state, "open"), eq(task.state, "snoozed")));
    if (value === undefined) {
      if (cleared.includes(metric)) await db.update(task).set({ state: "done", doneAt: new Date() }).where(where);
      continue;
    }
    const range = targets[metric];
    if (outOfRange(value, range)) {
      const text = `${adjust.label} ${value} · target ${range![0]}–${range![1]}`;
      const [open] = await db.select({ id: task.id }).from(task).where(where);
      if (open) await db.update(task).set({ text }).where(eq(task.id, open.id));
      else await db.insert(task).values({ scopeType: scope.type, scopeId: scope.id, kind: adjust.kind, due: today, source: "reading", metric, text });
    } else {
      await db.update(task).set({ state: "done", doneAt: new Date() }).where(where);
    }
  }
}

// ----------------------------------------------------------------------------------------- summary

type Worst = { kind: CareKind; state: CareState; due: string } | null;
export type CareSummary = Record<string, { worst: Worst; due_count: number; reading: { ph?: number; ec?: number; time: string } | null }>;

/** Per live scope: the most urgent care, how many are due, and the last reading (Places, Plants, Propagate; UI design §7). */
export async function careSummary(db: Executor, config: Config, now = new Date()): Promise<CareSummary> {
  const tasks = await listTasks(db, config, { days: 365, now });
  const byScope = new Map<string, TaskView[]>();
  for (const t of tasks) byScope.set(`${t.scope.type}:${t.scope.id}`, [...(byScope.get(`${t.scope.type}:${t.scope.id}`) ?? []), t]);
  const sumOf = (list: TaskView[]) => {
    const sorted = [...list].sort((a, b) => RANK[a.state] - RANK[b.state] || a.due.localeCompare(b.due) || order(a.kind) - order(b.kind));
    const w = sorted[0];
    return { worst: w ? { kind: w.kind, state: w.state, due: w.due } : null, due_count: list.filter((t) => t.state === "overdue").length };
  };
  const out: CareSummary = {};
  for (const s of await liveScopes(db)) {
    const own = byScope.get(`${s.type}:${s.id}`) ?? [];
    let list = own;
    let readingScope: ScopeRef = s;
    if (s.type === "plant") {
      const home = await plantHome(db, s.id);
      if (home) {
        list = [...own, ...(byScope.get(`${home.type}:${home.id}`) ?? [])];
        readingScope = home;
      }
    }
    const r = await latestReadings(db, readingScope.type, readingScope.id);
    const times = Object.values(r).map((x) => x.time);
    const reading = times.length ? { ...(r.ph && { ph: r.ph.value }), ...(r.ec && { ec: r.ec.value }), time: times.sort().at(-1)! } : null;
    out[`${s.type}:${s.id}`] = { ...sumOf(list), reading };
  }
  return out;
}
