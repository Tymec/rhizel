import { randomUUID } from "node:crypto";
import {
  addDays,
  CARE_KIND_WORDS,
  CARE_KINDS,
  type CareKind,
  type CareState,
  type CareSummary,
  careState,
  type DoneInput,
  daysBetween,
  type HeaterWarms,
  localClock,
  measuredText,
  type OneOffInput,
  outOfRange,
  PRODUCT_MESSAGES,
  type Range,
  type ReadingInput,
  type ReadingMetric,
  type TaskView,
  todayIn,
  type UpkeepScope,
} from "@rhizel/shared";
import { and, desc, eq, gt, inArray, ne, or, sql } from "drizzle-orm";
import { currentActor, inGroup, READING_CHECK, withActor } from "../activity/context.js";
import { record } from "../activity/record.js";
import { clockMs, clockNow } from "../clock.js";
import type { Config } from "../config.js";
import { type Db, type Executor, isUuid, type Tx } from "../db/client.js";
import { activity, careRule, equipment, maintenance, plant, reservoir, system, task, vessel } from "../db/schema.js";
import { deviceSoil, withDeviceWatch } from "../env/soilHooks.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { lockTrayHeaters, takeTrayOff, warmsOfIds } from "../gear/heat.js";
import { usesData } from "../gear/uses.js";
import { checkPenMismatch } from "../nodes/calibration.js";
import { watchedKinds } from "../nodes/watch.js";
import { settlingByScope } from "../plants/recovery.js";
import { effectiveLimits } from "../rules/targets.js";
import { timezoneFor } from "../settings/service.js";
import { heatHints, undoTakenOff } from "./heatTasks.js";
import {
  addMaintenance,
  addReading,
  assertEquipmentKind,
  assertScope,
  latestReadings,
  latestReadingsAll,
  type ScopeRef,
  scopeInfos,
  scopeTarget,
} from "./logs.js";
import { scopeCareAll } from "./rules.js";

const order = (k: string) => CARE_KINDS.indexOf(k as CareKind);
const RANK: Record<CareState, number> = { overdue: 0, soon: 1, ok: 2, none: 3 };

/** Every scope that can have tasks: systems not retired, active vessels and equipment, living plants. */
async function liveScopes(db: Executor): Promise<ScopeRef[]> {
  const [s, v, p, e] = await Promise.all([
    db.select({ id: system.id }).from(system).where(ne(system.status, "retired")),
    db.select({ id: vessel.id }).from(vessel).where(eq(vessel.status, "active")),
    db.select({ id: plant.id }).from(plant).where(eq(plant.status, "alive")),
    db.select({ id: equipment.id }).from(equipment).where(eq(equipment.status, "active")),
  ]);
  return [
    ...s.map((x) => ({ type: "system" as const, id: x.id })),
    ...v.map((x) => ({ type: "vessel" as const, id: x.id })),
    ...p.map((x) => ({ type: "plant" as const, id: x.id })),
    ...e.map((x) => ({ type: "equipment" as const, id: x.id })),
  ];
}

const halfLitres = (l: number) => Math.max(0.5, Math.round(l * 2) / 2);
const litres = (l: number) => `about ${Number.isInteger(l) ? l : l.toFixed(1)} L`;
const key = (s: ScopeRef) => `${s.type}:${s.id}`;
const withLitres = (l: number | null) => ({ hint: l === null ? null : litres(l), litres: l });

/** Suggested top-up litres: the last top-up's, else 10 % of the reservoir (04 §4a amounts). Two queries for every scope. */
export async function topUpLitres(db: Executor): Promise<(s: ScopeRef) => number | null> {
  const last = await db
    .selectDistinctOn([maintenance.scopeType, maintenance.scopeId], {
      scopeType: maintenance.scopeType,
      scopeId: maintenance.scopeId,
      data: maintenance.data,
    })
    .from(maintenance)
    .where(and(eq(maintenance.kind, "top_up"), sql`${maintenance.data} ? 'litres'`))
    .orderBy(maintenance.scopeType, maintenance.scopeId, desc(maintenance.time));
  const volumes = await db.select({ systemId: reservoir.systemId, volume: reservoir.volumeL }).from(reservoir);
  const lastL = new Map(
    last.map((r) => [`${r.scopeType}:${r.scopeId}`, Number((r.data as { litres?: number }).litres)]),
  );
  const volume = new Map(volumes.map((r) => [r.systemId, r.volume]));
  return (s) => {
    const l = lastL.get(key(s));
    if (l && l > 0) return halfLitres(l);
    if (s.type !== "system") return null;
    const v = volume.get(s.id);
    return v ? halfLitres(v * 0.1) : null;
  };
}

type ListOpts = { days: number; now?: Date };
type Collected = { tasks: TaskView[]; scopes: ScopeRef[]; homes: Map<string, ScopeRef> };

/** The task list plus what it was built from, loaded in a fixed number of queries (no per-scope round trips). */
async function collectTasks(db: Executor, config: Config, { days, now = clockNow() }: ListOpts): Promise<Collected> {
  const tz = await timezoneFor(db, config);
  const today = todayIn(tz, now);
  const until = addDays(today, days);
  const scopes = await liveScopes(db);
  const [cares, { info, homes }, topUp, rows, watched] = await Promise.all([
    scopeCareAll(db, scopes, tz, today, now),
    scopeInfos(db, scopes),
    topUpLitres(db),
    db
      .select()
      .from(task)
      .where(or(eq(task.state, "open"), eq(task.state, "snoozed"))),
    watchedKinds(db, now).then(async (w) => withDeviceWatch(w, await deviceSoil(db, now))),
  ]);
  const out: TaskView[] = [];
  const settling = await settlingByScope(db, now);
  // Who lives in each pot or vessel: a task of a pot with one plant is named after the plant.
  const living = new Map<string, { id: string; name: string }[]>();
  for (const [plantId, h] of homes) {
    const p = info.get(`plant:${plantId}`);
    if (p?.live) living.set(key(h), [...(living.get(key(h)) ?? []), { id: plantId, name: p.name }]);
  }
  const view = (
    s: ScopeRef,
    t: Omit<TaskView, "scope" | "state" | "late_days" | "settling" | "plant" | "plant_id" | "system_type">,
  ): TaskView => {
    const i = info.get(key(s))!;
    const who = living.get(key(s));
    const only = who?.length === 1 ? who[0]! : null;
    return {
      ...t,
      plant: only?.name ?? null,
      plant_id: only?.id ?? null,
      system_type: i.systemType ?? null,
      settling: settling.get(key(s)) ?? null,
      scope: { type: s.type, id: s.id, name: i.name, room: i.room },
      state: careState(t.due, today),
      late_days: Math.max(0, daysBetween(t.due, today)),
    };
  };

  for (const s of scopes) {
    const kinds = cares.get(key(s))!.kinds;
    // One look per pot: while the tray check is listed for the same day or sooner, a plain "Check" would be a second
    // task for the same look. Once the tray check is done the Check comes back on its own (it is never lost).
    const tray = kinds.find((k) => k.kind === "check_trays" && k.rule_id && k.due);
    const trayDue = tray && !(s.type === "system" && watched.get(s.id)?.has("check_trays")) ? tray.due : null;
    for (const k of kinds) {
      if (!k.rule_id || !k.due || k.due > until) continue;
      if (k.kind === "check" && trayDue && (trayDue <= k.due || trayDue <= today)) continue;
      // A node watching the kind (water level, a pot's moisture or float), or a device's fresh soil moisture,
      // decides when; the timed one is the fallback while neither is (offline, stale, uncalibrated, unverified,
      // trigger off).
      if (s.type === "system" && watched.get(s.id)?.has(k.kind)) continue;
      out.push(
        view(s, {
          id: `rule:${k.rule_id}`,
          kind: k.kind,
          text: k.text,
          due: k.due,
          ...(k.kind === "top_up" ? withLitres(topUp(s)) : { hint: k.hint, litres: null }),
          source: "rule",
          last_done: k.last_done,
        }),
      );
    }
  }

  const live = new Set(scopes.map(key));
  const hints = await heatHints(db, rows);
  for (const r of rows) {
    const s = { type: r.scopeType as UpkeepScope, id: r.scopeId };
    if (!live.has(key(s))) continue;
    const due = r.snoozedUntil && r.snoozedUntil > r.due ? r.snoozedUntil : r.due;
    if (due > until) continue;
    const reading = r.source === "reading";
    out.push(
      view(s, {
        id: r.id,
        kind: r.kind as CareKind,
        text: reading ? null : r.text,
        due,
        hint: reading ? r.text : (hints.get(r.id) ?? null),
        litres: null,
        source: r.source as "reading" | "one_off" | "heat",
      }),
    );
  }
  out.sort((a, b) => a.due.localeCompare(b.due) || order(a.kind) - order(b.kind));
  return { tasks: out, scopes, homes };
}

/** Interval tasks derived from the rules plus open one-off, reading and heat tasks, due by today + `days`. */
export async function listTasks(db: Executor, config: Config, opts: ListOpts): Promise<TaskView[]> {
  return (await collectTasks(db, config, opts)).tasks;
}

// ------------------------------------------------------------------------------- one-off tasks & readings

/** A reminder for one day ("check the towels on Friday"); done, snooze and skip work as on any task. */
export async function createOneOffTask(
  db: Executor,
  input: OneOffInput,
): Promise<{ id: string; kind: CareKind; text: string | null; due: string; scope: ScopeRef }> {
  const scope = { type: input.scope_type, id: input.scope_id };
  await assertScope(db, scope.type, scope.id);
  assertEquipmentKind(scope.type, input.kind);
  const [row] = await db
    .insert(task)
    .values({
      scopeType: scope.type,
      scopeId: scope.id,
      kind: input.kind,
      due: input.due,
      text: input.text ?? null,
      source: "one_off",
    })
    .returning();
  await record(db, {
    action: "task.open",
    ...(await scopeTarget(db, scope)),
    entry: { type: "task", id: row!.id },
    data: { kind: input.kind, due: input.due, text: row!.text },
  });
  return { id: row!.id, kind: input.kind, text: row!.text, due: input.due, scope };
}

/** A manual reading and the target check it triggers, as one activity group (app and assistant alike). */
export function logReadingWithChecks(db: Db | Tx, config: Config, input: ReadingInput) {
  return inGroup(randomUUID(), () =>
    db.transaction(async (tx) => {
      const r = await addReading(tx, input);
      await checkReadingTargets(tx, config, r.scope, input);
      const { hints } = await checkPenMismatch(tx, r.scope, input);
      return { ...r, ...(hints.length > 0 && { pen_mismatch: hints }) };
    }),
  );
}

// ------------------------------------------------------------------------------- done / snooze / skip

type Found =
  { rule: typeof careRule.$inferSelect; row?: undefined } | { row: typeof task.$inferSelect; rule?: undefined };

/** A task id is "rule:<uuid>" or a task uuid; anything else is simply not found (never a database error). */
export async function findTask(db: Executor, id: string): Promise<Found> {
  if (id.startsWith("rule:")) {
    const ruleId = id.slice(5);
    const [rule] = isUuid(ruleId) ? await db.select().from(careRule).where(eq(careRule.id, ruleId)) : [];
    if (!rule) throw new NotFoundError("No such task");
    return { rule };
  }
  const [row] = isUuid(id) ? await db.select().from(task).where(eq(task.id, id)) : [];
  if (!row) throw new NotFoundError("No such task");
  return { row };
}

/**
 * Offline queue (design: offline queue): a task action made on a phone that last saw the task open at `seenAt` isn't
 * applied when the task was done since: a row task no longer open, or for a rule task a care log, reading or done of
 * its kind and scope recorded after `seenAt`. The 409 says who did it and when. Without `seenAt` nothing changes.
 */
async function assertNotDoneSince(tx: Executor, config: Config, found: Found, id: string, seenAt?: string) {
  if (!seenAt) return;
  const src = found.rule ?? found.row;
  const words = src.text || CARE_KIND_WORDS[src.kind as CareKind];
  let by: { actorLabel: string; actorType: string; time: Date } | undefined;
  if (found.row) {
    if (found.row.state === "open" || found.row.state === "snoozed") return;
    [by] = await tx
      .select({ actorLabel: activity.actorLabel, actorType: activity.actorType, time: activity.time })
      .from(activity)
      .where(
        or(
          and(eq(activity.action, "task.done"), sql`${activity.data}->>'task_id' = ${id}`),
          and(eq(activity.action, "task.skip"), eq(activity.entryId, id)),
        ),
      )
      .orderBy(desc(activity.time))
      .limit(1);
    by ??= { actorLabel: "someone", actorType: "system", time: found.row.doneAt ?? clockNow() };
  } else {
    const kind = src.kind;
    [by] = await tx
      .select({ actorLabel: activity.actorLabel, actorType: activity.actorType, time: activity.time })
      .from(activity)
      .where(
        and(
          eq(activity.targetType, src.scopeType),
          eq(activity.targetId, src.scopeId),
          // A phone clock running ahead can't hide a done that happened before now.
          gt(activity.time, new Date(Math.min(Date.parse(seenAt), clockMs()))),
          or(
            and(inArray(activity.action, ["task.done", "care.log"]), sql`${activity.data}->>'kind' = ${kind}`),
            kind === "reading" ? eq(activity.action, "reading.add") : sql`false`,
            and(eq(activity.action, "task.skip"), eq(activity.entryId, id)),
          ),
        ),
      )
      .orderBy(desc(activity.time))
      .limit(1);
    if (!by) return;
  }
  const who = by.actorType === "user" ? "you" : by.actorLabel;
  const at = localClock(by.time, await timezoneFor(tx, config)).time;
  throw new ConflictError(`${words} was already done by ${who} at ${at}.`);
}

/** Done, snooze and skip act on open tasks only; a second tap on a finished one is refused. */
function assertOpen(found: Found): void {
  if (found.row && found.row.state !== "open" && found.row.state !== "snoozed")
    throw new ConflictError("That task is already done");
}

/** A custom reminder's own words, kept with its done, snooze and skip entries so Activity can show them. */
function reminderText(src: { kind: string; text: string | null }): { text?: string } {
  return src.kind === "custom" && src.text ? { text: src.text } : {};
}

/** The log a done task made; for "Take off heat" also what each heater it came off warms now. */
type TaskDone = { maintenance_id?: string; reading_entry_id?: string; warms?: HeaterWarms[] };

export async function completeTask(
  db: Db | Tx,
  config: Config,
  id: string,
  input: DoneInput,
  onDone?: (scope: ScopeRef) => void,
): Promise<TaskDone> {
  return db.transaction(async (tx) => {
    const found = await findTask(tx, id);
    await assertNotDoneSince(tx, config, found, id, input.seen_at);
    assertOpen(found);
    const src = found.rule ?? found.row;
    const heat = found.row?.source === "heat";
    if (heat) await lockTrayHeaters(tx, src.scopeId);
    const scope = { scope_type: src.scopeType as UpkeepScope, scope_id: src.scopeId };
    let result: TaskDone;
    let done: { scope: ScopeRef; entry: { type: string; id: string }; data: Record<string, unknown> };
    if (src.kind === "reading") {
      if (scope.scope_type === "equipment") throw new HttpError(400, "invalid_input", "Equipment has no readings");
      if (!input.reading) throw new HttpError(400, "invalid_input", "Give the reading's values");
      if (input.uses?.length) throw new HttpError(400, "invalid_input", PRODUCT_MESSAGES.noUsesOnReading);
      const r = await addReading(
        tx,
        { ...scope, scope_type: scope.scope_type, ...input.reading, at: input.at },
        { quiet: true },
      );
      result = { reading_entry_id: r.entry_id };
      done = { scope: r.scope, entry: { type: "reading", id: r.entry_id }, data: { ...input.reading } };
    } else {
      const m = await addMaintenance(
        tx,
        {
          ...scope,
          kind: src.kind as Exclude<CareKind, "reading">,
          at: input.at,
          data: input.data,
          note: src.kind === "custom" ? (src.text ?? undefined) : undefined,
          uses: input.uses,
        },
        { quiet: true },
      );
      result = { maintenance_id: m.id };
      done = {
        scope: m.scope,
        entry: { type: "maintenance", id: m.id },
        data: { ...(input.data ?? {}), ...usesData(m.uses) },
      };
    }
    if (found.row) {
      // The log above waited for the pot's lock: a node's button press may have done this task meanwhile. Locks
      // the row and looks again, so only one of them logs and closes it (the rollback drops this log).
      const [fresh] = await tx.select().from(task).where(eq(task.id, found.row.id)).for("update");
      assertOpen({ row: fresh ?? { ...found.row, state: "done" } });
    }
    if (found.rule) await tx.update(careRule).set({ snoozedUntil: null }).where(eq(careRule.id, found.rule.id));
    else
      await tx
        .update(task)
        .set({
          state: "done",
          doneAt: clockNow(),
          maintenanceId: result.maintenance_id ?? null,
          ...(found.row.source !== "one_off" && { closedBy: "grower" }),
        })
        .where(eq(task.id, found.row.id));
    // The task is about the heater: doing it takes the tray off. What changed is kept for Undo.
    const off = heat ? await takeTrayOff(tx, src.scopeId) : [];
    if (off.length)
      result.warms = await warmsOfIds(
        tx,
        off.map((o) => o.equipment_id),
      );
    await record(tx, {
      action: "task.done",
      ...(await scopeTarget(tx, done.scope)),
      entry: done.entry,
      data: { kind: src.kind, ...reminderText(src), task_id: id, ...done.data, ...(off.length && { off_heat: off }) },
    });
    // After the task.done entry, so the reading check's entries follow it in the group.
    if (src.kind === "reading") {
      await checkReadingTargets(tx, config, done.scope, input.reading!);
      await checkPenMismatch(tx, done.scope, input.reading!);
    }
    onDone?.(done.scope);
    return result;
  });
}

/** `at`: when the grower tapped (a queued snooze); the days count from that day, never a later one than today. */
export async function snoozeTask(
  db: Executor,
  config: Config,
  id: string,
  days: number,
  at?: string,
  seenAt?: string,
): Promise<void> {
  const found = await findTask(db, id);
  await assertNotDoneSince(db, config, found, id, seenAt);
  assertOpen(found);
  const tapped = at && new Date(at) < clockNow() ? new Date(at) : clockNow();
  const until = addDays(todayIn(await timezoneFor(db, config), tapped), days);
  if (found.rule) await db.update(careRule).set({ snoozedUntil: until }).where(eq(careRule.id, found.rule.id));
  // A snoozed one-off stays open (snoozed_until hides it), so a reading can still find and close it.
  else await db.update(task).set({ snoozedUntil: until }).where(eq(task.id, found.row.id));
  const src = found.rule ?? found.row;
  await record(db, {
    action: "task.snooze",
    ...(await scopeTarget(db, { type: src.scopeType as UpkeepScope, id: src.scopeId })),
    entry: { type: "task", id },
    data: { kind: src.kind, ...reminderText(src), days, until },
  });
}

/** What a Catch up skip changed, kept on its activity entry so Undo can put it back. */
export type SkipUndo =
  | { anchor_at: string; snoozed_until: string | null; set: string }
  | {
      state: (typeof task.$inferSelect)["state"];
      closed_by: (typeof task.$inferSelect)["closedBy"];
      done_at: string | null;
    };

/** Skip this time: an interval restarts from today; a one-off task is dropped. */
/** `at`: when the grower tapped (a queued skip); the interval restarts there, never later than now. */
export async function skipTask(
  db: Executor,
  id: string,
  at?: string,
  opts: { config?: Config; seenAt?: string; catchUp?: boolean } = {},
): Promise<void> {
  const found = await findTask(db, id);
  if (opts.config) await assertNotDoneSince(db, opts.config, found, id, opts.seenAt);
  assertOpen(found);
  const tapped = at && new Date(at) < clockNow() ? new Date(at) : clockNow();
  if (found.rule)
    await db.update(careRule).set({ anchorAt: tapped, snoozedUntil: null }).where(eq(careRule.id, found.rule.id));
  else
    await db
      .update(task)
      .set({
        state: "skipped",
        ...(found.row.source !== "one_off" && { closedBy: "grower" as const, doneAt: clockNow() }),
      })
      .where(eq(task.id, found.row.id));
  const src = found.rule ?? found.row;
  const was: SkipUndo = found.rule
    ? {
        anchor_at: found.rule.anchorAt.toISOString(),
        snoozed_until: found.rule.snoozedUntil,
        set: tapped.toISOString(),
      }
    : {
        state: found.row.state,
        closed_by: found.row.closedBy,
        done_at: found.row.doneAt?.toISOString() ?? null,
      };
  await record(db, {
    action: "task.skip",
    ...(await scopeTarget(db, { type: src.scopeType as UpkeepScope, id: src.scopeId })),
    entry: { type: "task", id },
    data: { kind: src.kind, ...reminderText(src), ...(opts.catchUp && { catch_up: was }) },
  });
}

/** After a reading is deleted (Undo), the adjust tasks follow the latest reading that is left. */
export async function recheckReadings(db: Executor, config: Config, scope: ScopeRef): Promise<void> {
  if (scope.type === "equipment") return;
  const latest = await latestReadings(db, scope.type, scope.id);
  const values = { ph: latest.ph?.value, ec: latest.ec?.value };
  const cleared = (["ph", "ec"] as const).filter((m) => values[m] === undefined);
  await checkReadingTargets(db, config, scope, values, cleared);
}

/**
 * Undo of a done one-off task: deleting its log entry opens it again. A reading-triggered task stays done
 * when a newer reading has already opened another one for the same scope and kind (only one may be open). A heat
 * task puts the tray back on its heaters first.
 */
export async function reopenTaskFor(db: Executor, maintenanceId: string): Promise<void> {
  const [row] = await db.select().from(task).where(eq(task.maintenanceId, maintenanceId));
  if (!row) return;
  if (row.source === "reading") {
    const [newer] = await db
      .select({ id: task.id })
      .from(task)
      .where(
        and(
          eq(task.scopeType, row.scopeType),
          eq(task.scopeId, row.scopeId),
          eq(task.kind, row.kind),
          eq(task.source, "reading"),
          eq(task.state, "open"),
        ),
      );
    if (newer) {
      await db.update(task).set({ maintenanceId: null }).where(eq(task.id, row.id));
      return;
    }
  }
  if (row.source === "heat" && !(await undoTakenOff(db, row, maintenanceId))) return;
  await db.update(task).set({ state: "open", doneAt: null, maintenanceId: null }).where(eq(task.id, row.id));
  if (row.state !== "open") {
    await record(db, {
      action: "task.reopen",
      ...(await scopeTarget(db, { type: row.scopeType as UpkeepScope, id: row.scopeId })),
      entry: { type: "task", id: row.id },
      data: { kind: row.kind, text: row.text, changes: { state: [row.state, "open"] } },
    });
  }
}

// ---------------------------------------------------------------------------------- reading targets

const ADJUST: Partial<Record<ReadingMetric, { kind: CareKind; label: string }>> = {
  ph: { kind: "ph_adjust", label: "pH" },
  ec: { kind: "ec_adjust", label: "EC" },
};

/** Out-of-range pH/EC opens one adjust task per scope and metric (04 §4a manual-reading trigger); back in range closes it. */
async function checkReadingTargets(
  db: Executor,
  config: Config,
  scope: ScopeRef,
  values: Partial<Record<ReadingMetric, number>>,
  /** Metrics with no reading left: their open adjust task closes (used after an Undo). */
  cleared: readonly ReadingMetric[] = [],
): Promise<void> {
  if (scope.type !== "system") return;
  // Runs as the automation, in the same group as the reading that triggered it (MB design §5.2).
  await withActor(
    { type: "automation", id: null, label: READING_CHECK, groupId: currentActor()?.groupId },
    async () => {
      // The grower's own targets when set, else the plants' overlap (M5a).
      const targets: Partial<Record<"ph" | "ec", Range>> = {};
      const yours = new Set<string>();
      for (const m of ["ph", "ec"] as const) {
        const { limits, from } = await effectiveLimits(db, scope.id, m);
        if (limits.min !== undefined && limits.max !== undefined) targets[m] = [limits.min, limits.max];
        if (from === "yours") yours.add(m);
      }
      const today = todayIn(await timezoneFor(db, config));
      let at: Awaited<ReturnType<typeof scopeTarget>> | undefined;
      const log = async (
        action: "task.open" | "task.update" | "task.close",
        taskId: string,
        data: Record<string, unknown>,
        reason: Record<string, unknown>,
      ) => {
        at ??= await scopeTarget(db, scope);
        return record(db, {
          action,
          ...at,
          entry: { type: "task", id: taskId },
          data,
          reason,
        });
      };
      const close = async (
        metric: ReadingMetric,
        kind: CareKind,
        where: ReturnType<typeof and>,
        reason: Record<string, unknown>,
      ) => {
        const closed = await db
          .update(task)
          .set({ state: "done", doneAt: clockNow(), closedBy: "reading" })
          .where(where)
          .returning({ id: task.id });
        for (const c of closed) await log("task.close", c.id, { kind }, { metric, ...reason });
      };
      for (const metric of ["ph", "ec"] as const) {
        const value = values[metric];
        const adjust = ADJUST[metric]!;
        const where = and(
          eq(task.scopeType, scope.type),
          eq(task.scopeId, scope.id),
          eq(task.kind, adjust.kind),
          eq(task.source, "reading"),
          or(eq(task.state, "open"), eq(task.state, "snoozed")),
        );
        if (value === undefined) {
          if (cleared.includes(metric)) await close(metric, adjust.kind, where, { cleared: true });
          continue;
        }
        const range = targets[metric];
        const reason = {
          metric,
          value,
          range: range ? { min: range[0], max: range[1] } : null,
          from: yours.has(metric) ? "your targets" : "the plants in this system",
        };
        if (outOfRange(value, range)) {
          const text = `${adjust.label} ${measuredText(metric, value, range)} · target ${range![0]}–${range![1]}`;
          const [open] = await db.select({ id: task.id, text: task.text }).from(task).where(where);
          if (open) {
            if (open.text !== text) {
              await db.update(task).set({ text }).where(eq(task.id, open.id));
              await log("task.update", open.id, { kind: adjust.kind, changes: { text: [open.text, text] } }, reason);
            }
          } else {
            const [row] = await db
              .insert(task)
              .values({
                scopeType: scope.type,
                scopeId: scope.id,
                kind: adjust.kind,
                due: today,
                source: "reading",
                metric,
                text,
              })
              .returning({ id: task.id });
            await log("task.open", row!.id, { kind: adjust.kind, text }, reason);
          }
        } else {
          await close(metric, adjust.kind, where, reason);
        }
      }
    },
  );
}

// ----------------------------------------------------------------------------------------- summary

/** Per live scope: the most urgent care, how many are due, and the last reading (Places, Plants, Propagate; UI design §7). */
export async function careSummary(db: Executor, config: Config, now = clockNow()): Promise<CareSummary> {
  const [{ tasks, scopes, homes }, readings] = await Promise.all([
    collectTasks(db, config, { days: 365, now }),
    latestReadingsAll(db),
  ]);
  const byScope = new Map<string, TaskView[]>();
  for (const t of tasks) byScope.set(key(t.scope), [...(byScope.get(key(t.scope)) ?? []), t]);
  const sumOf = (list: TaskView[]) => {
    const sorted = [...list].sort(
      (a, b) => RANK[a.state] - RANK[b.state] || a.due.localeCompare(b.due) || order(a.kind) - order(b.kind),
    );
    const w = sorted[0];
    return {
      worst: w ? { kind: w.kind, text: w.kind === "custom" ? w.text : null, state: w.state, due: w.due } : null,
      due_count: list.filter((t) => t.state === "overdue").length,
    };
  };
  const out: CareSummary = {};
  for (const s of scopes) {
    const home = s.type === "plant" ? homes.get(s.id) : undefined;
    const list = home
      ? [...(byScope.get(key(s)) ?? []), ...(byScope.get(key(home)) ?? [])]
      : (byScope.get(key(s)) ?? []);
    const r = readings.get(key(home ?? s)) ?? {};
    const times = Object.values(r).map((x) => x.time);
    const reading = times.length
      ? { ...(r.ph && { ph: r.ph.value }), ...(r.ec && { ec: r.ec.value }), time: times.sort().at(-1)! }
      : null;
    out[key(s)] = { ...sumOf(list), reading };
  }
  return out;
}
