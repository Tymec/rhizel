import {
  CARE_KINDS,
  type CareKind,
  type CareModifierKind,
  type CareStatus,
  type Container,
  careState,
  dueDate,
  effectiveProfile,
  learnedDays,
  type Profile,
  RESERVOIR_KINDS,
  type RuleInput,
  type RulePatch,
  type RuleView,
  type ScopeCareView,
  type Species,
  type SpeciesStage,
  type SystemType,
  templateRules,
  todayIn,
  type UpkeepScope,
  type VesselKind,
  type WatchView,
  type WaterRisk,
  waterRisk,
} from "@rhizel/shared";
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import {
  binding,
  careRule,
  entity,
  maintenance,
  manualReading,
  node,
  placement,
  plant,
  plantStage,
  seedBatch,
  site,
  species,
  system,
  task,
  vessel,
} from "../db/schema.js";
import { deviceSoil, deviceWatchView } from "../env/soilHooks.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { potWatch } from "../nodes/watch.js";
import { leadPlant } from "../plants/dryLevel.js";
import { isActive, recoveriesOf } from "../plants/recovery.js";
import { timezoneFor } from "../settings/service.js";
import { assertEquipmentKind, assertScope, plantHome, type ScopeRef, scopeTarget } from "./logs.js";

export const order = (k: string) => CARE_KINDS.indexOf(k as CareKind);

/** Watering and feeding intervals from the pot's lead plant (earliest placed living one; species stage profile + overrides). */
async function soilDefaults(
  tx: Executor,
  systemId: string,
): Promise<{ waterEvery?: number; fertilizeEvery?: number } | undefined> {
  const leadId = await leadPlant(tx, systemId);
  if (!leadId) return undefined;
  const [p] = await tx
    .select({ id: plant.id, speciesId: plant.speciesId, overrides: plant.careOverrides })
    .from(plant)
    .where(eq(plant.id, leadId));
  if (!p) return undefined;
  const [sp] = await tx.select({ data: species.data }).from(species).where(eq(species.id, p.speciesId));
  const [stage] = await tx
    .select({ stage: plantStage.stage })
    .from(plantStage)
    .where(eq(plantStage.plantId, p.id))
    .orderBy(desc(plantStage.time))
    .limit(1);
  if (!sp || !stage) return undefined;
  const profile = effectiveProfile(
    sp.data as Species,
    stage.stage as SpeciesStage,
    (p.overrides ?? {}) as Record<string, never>,
  );
  return { waterEvery: profile.water_every_days?.[0], fertilizeEvery: profile.fertilize_every_days };
}

/** Inserts the scope's template rules that are missing (04 §4a); existing rules and user edits are left alone. Clocks start now. */
export async function ensureTemplateRules(tx: Executor, scope: ScopeRef): Promise<void> {
  let rules: ReturnType<typeof templateRules>;
  if (scope.type === "system") {
    const [row] = await tx.select().from(system).where(eq(system.id, scope.id));
    if (!row || row.status === "retired") return;
    const type = row.type as SystemType;
    const risk = waterRisk(
      type,
      (row.container as Container | null) ?? undefined,
      row.waterRiskOverride as WaterRisk | null,
    );
    rules = templateRules({
      scope: "system",
      type,
      waterRisk: risk,
      soil: type === "soil_pot" ? await soilDefaults(tx, row.id) : undefined,
    });
  } else if (scope.type === "vessel") {
    const [row] = await tx.select().from(vessel).where(eq(vessel.id, scope.id));
    if (row?.status !== "active") return;
    rules = templateRules({ scope: "vessel", kind: row.kind as VesselKind });
  } else return;
  if (!rules.length) return;
  await tx
    .insert(careRule)
    .values(
      rules.map((r) => ({
        scopeType: scope.type,
        scopeId: scope.id,
        kind: r.kind,
        everyDays: r.every_days,
        learn: r.learn ?? false,
        source: "template",
      })),
    )
    .onConflictDoNothing();
}

/** Startup: every live system and vessel gets its template rules (also systems made before care rules existed). */
export async function backfillTemplateRules(db: Db): Promise<void> {
  const systems = await db.select({ id: system.id }).from(system).where(ne(system.status, "retired"));
  const vessels = await db.select({ id: vessel.id }).from(vessel).where(eq(vessel.status, "active"));
  for (const s of systems) await ensureTemplateRules(db, { type: "system", id: s.id });
  for (const v of vessels) await ensureTemplateRules(db, { type: "vessel", id: v.id });
}

// ------------------------------------------------------------------------------------------ modifiers

type Pause = { reason: CareModifierKind | "empty" | "sensor_covered"; until: string | null };
/** A system or vessel with nothing growing in it: its reminders wait, except the water-safety tray check (WS-DET-09). */
const EMPTY: Pause = { reason: "empty", until: null };
/** WS-DET-09: `check_trays` steps aside while an online rack node has a verified leak probe on this system. */
const SENSOR_COVERED: Pause = { reason: "sensor_covered", until: null };
const pausedWhenEmpty = (kind: string) => kind !== "check_trays" && kind !== "custom";

/** Systems covered by an online rack node with an open, verified leak-probe binding (WS-DET-09). */
async function sensorCoveredSystems(tx: Executor, only?: ScopeRef): Promise<Set<string>> {
  if (only && only.type !== "system") return new Set();
  const rows = await tx
    .selectDistinct({ systemId: binding.targetId })
    .from(binding)
    .innerJoin(entity, and(eq(entity.nodeId, binding.nodeId), eq(entity.entityId, binding.entityId)))
    .innerJoin(node, eq(node.id, binding.nodeId))
    .where(
      and(
        eq(binding.targetType, "system"),
        only ? eq(binding.targetId, only.id) : undefined,
        isNull(binding.validTo),
        isNotNull(binding.verifiedAt),
        eq(entity.class, "leak"),
        isNull(entity.goneAt),
        eq(node.status, "attached"),
        isNull(node.removedAt),
        eq(node.conn, "online"),
        eq(node.simulated, false),
        or(eq(node.role, "rack"), sql`${node.safety}->>'bus_role' = 'master'`),
      ),
    );
  return new Set(rows.map((r) => r.systemId));
}

type Span = { from: Date; to: Date | null };
/**
 * Since when something has grown in each occupied system and vessel ("type:id"): the start of its current unbroken
 * stretch of living plants placed there or batches sown in the vessel (a move inside it doesn't break the stretch).
 * A scope that isn't in the map is empty. `only`: just that system or vessel (one scope's care).
 */
async function occupancy(tx: Executor, only?: ScopeRef): Promise<Map<string, Date>> {
  const home =
    only?.type === "system"
      ? eq(site.systemId, only.id)
      : only?.type === "vessel"
        ? eq(placement.vesselId, only.id)
        : undefined;
  const [places, batches] = await Promise.all([
    tx
      .select({
        systemId: site.systemId,
        vesselId: placement.vesselId,
        from: placement.validFrom,
        to: placement.validTo,
        alive: plant.status,
      })
      .from(placement)
      .innerJoin(plant, eq(plant.id, placement.plantId))
      .leftJoin(site, eq(site.id, placement.siteId))
      .where(home),
    // Batches are sown in vessels only.
    only?.type === "system"
      ? []
      : tx
          .select({
            vesselId: seedBatch.vesselId,
            sownAt: seedBatch.sownAt,
            status: seedBatch.status,
            doneAt: seedBatch.doneAt,
          })
          .from(seedBatch)
          .where(only && eq(seedBatch.vesselId, only.id)),
  ]);
  const spans = new Map<string, Span[]>();
  const add = (k: string, span: Span) => {
    const list = spans.get(k);
    if (list) list.push(span);
    else spans.set(k, [span]);
  };
  for (const p of places) {
    // An open placement of a plant that isn't alive doesn't count (ending a plant closes its placement).
    if (!p.to && p.alive !== "alive") continue;
    const k = p.systemId ? scopeKey("system", p.systemId) : p.vesselId ? scopeKey("vessel", p.vesselId) : null;
    if (k) add(k, { from: p.from, to: p.to });
  }
  for (const b of batches) {
    if (b.status === "active")
      add(scopeKey("vessel", b.vesselId), { from: new Date(`${b.sownAt}T00:00:00Z`), to: null });
    // Batches finished before done dates were kept have no end: left out, so at worst a stretch starts later and a
    // reminder comes later, never early.
    else if (b.doneAt) add(scopeKey("vessel", b.vesselId), { from: new Date(`${b.sownAt}T00:00:00Z`), to: b.doneAt });
  }
  const out = new Map<string, Date>();
  for (const [k, list] of spans) {
    const open = list.filter((x) => !x.to);
    if (!open.length) continue;
    let since = Math.min(...open.map((x) => x.from.getTime()));
    // Walk back over every earlier stretch that reaches the current one: latest end first, so once one ends before
    // the stretch starts, every one after it does too.
    const closed = list.filter((x) => x.to).sort((a, b) => b.to!.getTime() - a.to!.getTime());
    for (const x of closed) {
      if (x.to!.getTime() < since) break;
      since = Math.min(since, x.from.getTime());
    }
    out.set(k, new Date(since));
  }
  return out;
}
/**
 * The grower's day a stretch began. Sowing days and acquisition days are stored as UTC midnight and already are that
 * day; read in a timezone west of UTC they'd land a day early. Real moments (a move, a graduation) use the timezone.
 */
const dayOf = (tz: string, d: Date) => (d.getTime() % 86_400_000 === 0 ? d.toISOString().slice(0, 10) : todayIn(tz, d));
/** What a system or vessel's care needs to know about what grows in it; plants have none. */
type Occupancy = { empty: boolean; since: string | null };
const occupancyOf = (scope: ScopeRef, occupied: Map<string, Date>, tz: string): Occupancy | undefined => {
  if (scope.type === "plant" || scope.type === "equipment") return undefined;
  const since = occupied.get(scopeKey(scope.type, scope.id));
  return { empty: !since, since: since ? dayOf(tz, since) : null };
};
/** How settling in, resting and display plants change one scope's care (care modifiers design §1). */
type ScopeMods = {
  pause: Map<string, Pause>;
  waterHint: string | null;
  waterNeverLate: boolean;
  waterFactor: number | null;
  waterEvery: number | null;
  /** The local day the last settling-in period ended: feeding counts from there. */
  resumed: string | null;
};
const WATER_WHEN_DRY = "Only when the top few cm are dry";
const RESTING_WATER_FACTOR = 1.5;

type PlantMods = {
  display: boolean;
  settling: Pause | null;
  resting: boolean;
  restWaterEvery: number | null;
  resumed: string | null;
};

/** Modifiers of every scope that has any: living plants, and the systems and vessels they live in. */
async function careModifiers(tx: Executor, tz: string, now = clockNow()): Promise<Map<string, ScopeMods>> {
  const plants = await tx
    .select({ id: plant.id, tracking: plant.tracking, speciesId: plant.speciesId, overrides: plant.careOverrides })
    .from(plant)
    .where(eq(plant.status, "alive"));
  const out = new Map<string, ScopeMods>();
  if (!plants.length) return out;
  const ids = plants.map((p) => p.id);
  const [stages, homes, recs, speciesRows] = await Promise.all([
    tx
      .selectDistinctOn([plantStage.plantId], { plantId: plantStage.plantId, stage: plantStage.stage })
      .from(plantStage)
      .where(inArray(plantStage.plantId, ids))
      .orderBy(plantStage.plantId, desc(plantStage.time)),
    tx
      .select({ plantId: placement.plantId, systemId: site.systemId, vesselId: placement.vesselId })
      .from(placement)
      .leftJoin(site, eq(site.id, placement.siteId))
      .where(and(inArray(placement.plantId, ids), isNull(placement.validTo))),
    recoveriesOf(tx, ids),
    tx.select({ id: species.id, data: species.data }).from(species),
  ]);
  const stageOf = new Map(stages.map((s) => [s.plantId, s.stage]));
  const speciesById = new Map(speciesRows.map((s) => [s.id, s.data as Species]));

  const perPlant = new Map<string, PlantMods>();
  for (const p of plants) {
    const display = p.tracking === "display";
    const mine = recs.filter((r) => r.plantId === p.id);
    const active = display ? undefined : mine.find((r) => isActive(r, now));
    const ended = mine
      .map((r) => r.endedAt ?? r.endsAt)
      .filter((d) => d <= now)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const resting = !display && stageOf.get(p.id) === "dormant";
    const overrides = (p.overrides ?? {}) as Record<string, Profile>;
    const dormant =
      overrides.dormant?.water_every_days ?? speciesById.get(p.speciesId)?.profiles.dormant?.water_every_days;
    perPlant.set(p.id, {
      display,
      settling: active ? { reason: "settling", until: todayIn(tz, active.endsAt) } : null,
      resting,
      restWaterEvery: resting && dormant ? dormant[0] : null,
      resumed: ended ? todayIn(tz, ended) : null,
    });
  }

  const combine = (list: PlantMods[]): ScopeMods | null => {
    if (!list.length) return null;
    const growing = list.filter((m) => !m.display);
    const pause = new Map<string, Pause>();
    const settling = growing
      .map((m) => m.settling)
      .filter((x): x is Pause => !!x)
      .sort((a, b) => (b.until ?? "").localeCompare(a.until ?? ""))[0];
    if (settling) pause.set("fertilize", settling);
    else if (growing.some((m) => m.resting)) pause.set("fertilize", { reason: "resting", until: null });
    else if (!growing.length) pause.set("fertilize", { reason: "display", until: null });
    if (!growing.length) pause.set("water", { reason: "display", until: null });
    const restingOne = growing.find((m) => m.resting);
    const resumed =
      list
        .map((m) => m.resumed)
        .filter((x): x is string => !!x)
        .sort()
        .at(-1) ?? null;
    if (!pause.size && !restingOne && !resumed) return null;
    return {
      pause,
      waterHint: settling ? WATER_WHEN_DRY : null,
      waterNeverLate: !!settling,
      waterFactor: restingOne && restingOne.restWaterEvery === null ? RESTING_WATER_FACTOR : null,
      waterEvery: restingOne?.restWaterEvery ?? null,
      resumed,
    };
  };

  const byHome = new Map<string, PlantMods[]>();
  for (const h of homes) {
    const k = h.systemId ? scopeKey("system", h.systemId) : h.vesselId ? scopeKey("vessel", h.vesselId) : null;
    if (k) byHome.set(k, [...(byHome.get(k) ?? []), perPlant.get(h.plantId)!]);
  }
  for (const [id, m] of perPlant) {
    const c = combine([m]);
    if (c) out.set(scopeKey("plant", id), c);
  }
  for (const [k, list] of byHome) {
    const c = combine(list);
    if (c) out.set(k, c);
  }
  return out;
}

// ------------------------------------------------------------------------------------------ status

type RuleRow = typeof careRule.$inferSelect;
export type ScopeCare = { scope: ScopeRef; kinds: CareStatus[]; rules: RuleRow[] };

type DoneDays = Map<string, string[]>;
const scopeKey = (type: string, id: string) => `${type}:${id}`;

/**
 * Days ("YYYY-MM-DD", in the user's timezone) each kind was done, per scope ("type:id"); custom kinds keyed by
 * their text. One scope, or every scope at once (task lists).
 */
async function doneByScope(tx: Executor, tz: string, scope?: ScopeRef): Promise<Map<string, DoneDays>> {
  const day = (d: Date) => todayIn(tz, d);
  const logs = await tx
    .select({
      scopeType: maintenance.scopeType,
      scopeId: maintenance.scopeId,
      kind: maintenance.kind,
      note: maintenance.note,
      time: maintenance.time,
    })
    .from(maintenance)
    .where(scope && and(eq(maintenance.scopeType, scope.type), eq(maintenance.scopeId, scope.id)));
  const readings = await tx
    .selectDistinct({
      scopeType: manualReading.scopeType,
      scopeId: manualReading.scopeId,
      entry: manualReading.entryId,
      time: manualReading.time,
    })
    .from(manualReading)
    .where(scope && and(eq(manualReading.scopeType, scope.type), eq(manualReading.scopeId, scope.id)));
  const out = new Map<string, DoneDays>();
  const add = (s: string, k: string, t: Date) => {
    const m = out.get(s) ?? out.set(s, new Map()).get(s)!;
    const days = m.get(k);
    if (days) days.push(day(t));
    else m.set(k, [day(t)]);
  };
  for (const l of logs)
    add(scopeKey(l.scopeType, l.scopeId), l.kind === "custom" ? `custom:${l.note ?? ""}` : l.kind, l.time);
  for (const r of readings) add(scopeKey(r.scopeType, r.scopeId), "reading", r.time);
  return out;
}

const keyOf = (kind: string, text: string | null) => (kind === "custom" ? `custom:${text ?? ""}` : kind);
/** The latest `YYYY-MM-DD` (they sort as strings). */
const latest = (days: string[] | undefined) => (days?.length ? [...days].sort().at(-1)! : null);

/** Status of every rule of one scope, plus kinds logged without a rule (UI design §7). */
function careOf(
  scope: ScopeRef,
  rules: RuleRow[],
  done: DoneDays,
  tz: string,
  today: string,
  mods?: ScopeMods,
  home?: Occupancy,
  sensorCovered?: boolean,
): ScopeCare {
  const kinds: CareStatus[] = rules.map((r) => {
    const days = done.get(keyOf(r.kind, r.text));
    const learned = r.learn ? learnedDays(days ?? []) : null;
    // "No reminder" (every_days null) wins over a learned interval.
    let every = r.enabled && r.everyDays !== null ? (learned ?? r.everyDays) : null;
    const water = r.kind === "water" && mods;
    if (every !== null && water && mods.waterEvery !== null) every = mods.waterEvery;
    else if (every !== null && water && mods.waterFactor !== null) every = Math.round(every * mods.waterFactor);
    const last = latest(days);
    let anchor = todayIn(tz, r.anchorAt);
    // Feeding counts again from the day a settling-in period ended, so it isn't overdue at once.
    if (r.kind === "fertilize" && mods?.resumed && mods.resumed > anchor) anchor = mods.resumed;
    // Something new went into an empty system or vessel: its care counts from that day, not from the last time done.
    if (home?.since && home.since > anchor) anchor = home.since;
    const paused =
      (r.kind === "check_trays" && sensorCovered ? SENSOR_COVERED : null) ??
      mods?.pause.get(r.kind) ??
      (home?.empty && pausedWhenEmpty(r.kind) ? EMPTY : null);
    let due =
      every && !paused ? dueDate({ lastDone: last, anchor, everyDays: every, snoozedUntil: r.snoozedUntil }) : null;
    // Settling in: water when the soil is dry, so watering is never shown late.
    if (due && water && mods.waterNeverLate && due < today) due = today;
    return {
      kind: r.kind as CareKind,
      rule_id: r.id,
      every_days: every,
      learned: learned !== null && r.enabled,
      text: r.text,
      last_done: last,
      due,
      state: careState(due, today),
      paused,
      hint: water ? mods.waterHint : null,
    };
  });
  const ruled = new Set(rules.map((r) => keyOf(r.kind, r.text)));
  for (const [k, days] of done) {
    if (ruled.has(k) || k.startsWith("custom:")) continue;
    kinds.push({
      kind: k as CareKind,
      rule_id: null,
      every_days: null,
      learned: false,
      text: null,
      last_done: latest(days),
      due: null,
      state: "none",
      paused: null,
      hint: null,
    });
  }
  kinds.sort((a, b) => order(a.kind) - order(b.kind));
  return { scope, kinds, rules };
}

async function scopeCare(
  tx: Executor,
  scope: ScopeRef,
  tz: string,
  today: string,
  now = clockNow(),
): Promise<ScopeCare> {
  const rules = await tx
    .select()
    .from(careRule)
    .where(and(eq(careRule.scopeType, scope.type), eq(careRule.scopeId, scope.id)));
  const done = (await doneByScope(tx, tz, scope)).get(scopeKey(scope.type, scope.id)) ?? new Map();
  const mods = (await careModifiers(tx, tz, now)).get(scopeKey(scope.type, scope.id));
  const home =
    scope.type === "plant" || scope.type === "equipment"
      ? undefined
      : occupancyOf(scope, await occupancy(tx, scope), tz);
  const covered = scope.type === "system" ? (await sensorCoveredSystems(tx, scope)).has(scope.id) : false;
  return careOf(scope, rules, done, tz, today, mods, home, covered);
}

/** scopeCare for many scopes in three queries (Today, summaries). Keyed "type:id". */
export async function scopeCareAll(
  tx: Executor,
  scopes: ScopeRef[],
  tz: string,
  today: string,
  now = clockNow(),
): Promise<Map<string, ScopeCare>> {
  const rules = await tx.select().from(careRule);
  const mods = await careModifiers(tx, tz, now);
  const done = await doneByScope(tx, tz);
  const occupied = await occupancy(tx);
  const covered = await sensorCoveredSystems(tx);
  const bySc = new Map<string, RuleRow[]>();
  for (const r of rules) {
    const k = scopeKey(r.scopeType, r.scopeId);
    bySc.set(k, [...(bySc.get(k) ?? []), r]);
  }
  return new Map(
    scopes.map((s) => [
      scopeKey(s.type, s.id),
      careOf(
        s,
        bySc.get(scopeKey(s.type, s.id)) ?? [],
        done.get(scopeKey(s.type, s.id)) ?? new Map(),
        tz,
        today,
        mods.get(scopeKey(s.type, s.id)),
        occupancyOf(s, occupied, tz),
        s.type === "system" && covered.has(s.id),
      ),
    ]),
  );
}

/** The scopes whose care shows for a scope: a plant's own, then its system's or vessel's. */
async function careScopes(tx: Executor, type: UpkeepScope, id: string): Promise<ScopeRef[]> {
  await assertScope(tx, type, id);
  if (type !== "plant") return [{ type, id }];
  const home = await plantHome(tx, id);
  return home ? [{ type, id }, home] : [{ type, id }];
}

/** The due day of the system's open reading task of a kind (a node's reading opened it), unless it is snoozed past today. */
async function openReadingDue(db: Executor, systemId: string, kind: CareKind, today: string): Promise<string | null> {
  const [row] = await db
    .select({ due: task.due, snoozedUntil: task.snoozedUntil })
    .from(task)
    .where(
      and(
        eq(task.scopeType, "system"),
        eq(task.scopeId, systemId),
        eq(task.kind, kind),
        eq(task.source, "reading"),
        eq(task.state, "open"),
      ),
    )
    .limit(1);
  if (!row) return null;
  return row.snoozedUntil && row.snoozedUntil > today ? null : row.due;
}

/**
 * A kind a node (or a device's soil moisture) watches: it decides when, so an open reading task makes it due now and, without one, the
 * interval's due date is not promised (it is only the fallback while the node isn't watching).
 */
function watchedKind(k: CareStatus, watch: WatchView, openDue: string | null): CareStatus {
  if (watch.state !== "watched" || k.paused) return { ...k, watch };
  if (openDue) return { ...k, watch, due: openDue, state: "overdue" };
  return { ...k, watch, due: null, state: k.state === "none" ? "none" : "ok" };
}

export async function careStatus(
  db: Executor,
  config: Config,
  type: UpkeepScope,
  id: string,
  now = clockNow(),
): Promise<ScopeCareView[]> {
  const tz = await timezoneFor(db, config);
  const today = todayIn(tz, now);
  const groups: ScopeCareView[] = [];
  const scopes = await careScopes(db, type, id);
  const systems = scopes.filter((s) => s.type === "system").map((s) => s.id);
  const watch = systems.length > 0 ? await potWatch(db, now) : new Map<string, WatchView>();
  const soil = await deviceSoil(db, now, systems);
  for (const scope of scopes) {
    const { kinds } = await scopeCare(db, scope, tz, today, now);
    const info = await assertScope(db, scope.type, scope.id);
    const w = scope.type === "system" ? deviceWatchView(watch.get(scope.id), soil.get(scope.id)) : undefined;
    const open = w?.state === "watched" ? await openReadingDue(db, scope.id, w.kind, today) : null;
    groups.push({
      scope: { ...scope, name: info.name, ...(info.systemType && { system_type: info.systemType }) },
      kinds: w ? kinds.map((k) => (k.kind === w.kind ? watchedKind(k, w, open) : k)) : kinds,
    });
  }
  return groups;
}

// ------------------------------------------------------------------------------------------- rules

export const ruleView = (r: RuleRow): RuleView => ({
  id: r.id,
  scope_type: r.scopeType as UpkeepScope,
  scope_id: r.scopeId,
  kind: r.kind as CareKind,
  every_days: r.everyDays,
  learn: r.learn,
  text: r.text,
  enabled: r.enabled,
  source: r.source as "template" | "user",
});

export async function listRules(db: Executor, type: UpkeepScope, id: string): Promise<RuleView[]> {
  const rows = await db
    .select()
    .from(careRule)
    .where(and(eq(careRule.scopeType, type), eq(careRule.scopeId, id)));
  return rows.sort((a, b) => order(a.kind) - order(b.kind)).map(ruleView);
}

export async function createRule(db: Executor, input: RuleInput): Promise<RuleView> {
  await assertScope(db, input.scope_type, input.scope_id);
  assertEquipmentKind(input.scope_type, input.kind);
  if (input.kind === "custom" && !input.text)
    throw new HttpError(400, "invalid_input", "A custom reminder needs a text");
  // Reservoir care is logged on the plant's system (design §5.3), so a plant can't have its own reminder for it.
  if (input.scope_type === "plant" && RESERVOIR_KINDS.includes(input.kind))
    throw new HttpError(400, "invalid_input", "That's done on the system. Set the reminder there.");
  const rows = await db
    .insert(careRule)
    .values({
      scopeType: input.scope_type,
      scopeId: input.scope_id,
      kind: input.kind,
      everyDays: input.every_days,
      text: input.kind === "custom" ? input.text! : null,
      source: "user",
    })
    .onConflictDoNothing()
    .returning();
  if (!rows.length) throw new ConflictError("There is already a reminder for that here");
  await record(db, {
    action: "rule.create",
    ...(await scopeTarget(db, { type: input.scope_type, id: input.scope_id })),
    entry: { type: "rule", id: rows[0]!.id },
    data: { kind: input.kind, every_days: input.every_days, text: rows[0]!.text },
  });
  return ruleView(rows[0]!);
}

/** A changed interval or switch restarts the clock, so an edit never makes something overdue at once. */
export async function patchRule(db: Executor, id: string, patch: RulePatch): Promise<RuleView> {
  const [old] = await db.select().from(careRule).where(eq(careRule.id, id));
  if (!old) throw new NotFoundError("No such reminder");
  if (patch.every_days === undefined && patch.enabled === undefined) return ruleView(old);
  const changed =
    (patch.every_days !== undefined && patch.every_days !== old.everyDays) ||
    (patch.enabled !== undefined && patch.enabled !== old.enabled);
  const [row] = await db
    .update(careRule)
    .set({
      ...(patch.every_days !== undefined && {
        everyDays: patch.every_days,
        learn: patch.every_days === null ? old.learn : false,
      }),
      ...(patch.enabled !== undefined && { enabled: patch.enabled }),
      ...(changed && { anchorAt: clockNow(), snoozedUntil: null }),
    })
    .where(eq(careRule.id, id))
    .returning();
  const diff = changes(ruleView(old), ruleView(row!), ["every_days", "enabled"]);
  if (diff)
    await record(db, {
      action: "rule.update",
      ...(await scopeTarget(db, { type: old.scopeType as UpkeepScope, id: old.scopeId })),
      entry: { type: "rule", id },
      data: { kind: old.kind, changes: diff },
    });
  return ruleView(row!);
}

export async function deleteRule(db: Executor, id: string): Promise<void> {
  const [old] = await db.select().from(careRule).where(eq(careRule.id, id));
  if (!old) throw new NotFoundError("No such reminder");
  if (old.source === "template") throw new ConflictError("Default reminders can't be deleted. Turn them off instead.");
  await db.delete(careRule).where(eq(careRule.id, id));
  await record(db, {
    action: "rule.delete",
    ...(await scopeTarget(db, { type: old.scopeType as UpkeepScope, id: old.scopeId })),
    entry: { type: "rule", id },
    data: { kind: old.kind, every_days: old.everyDays, text: old.text },
  });
}
