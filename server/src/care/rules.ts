import {
  CARE_KINDS,
  type CareKind,
  type CareScope,
  type CareStatus,
  type Container,
  careState,
  dueDate,
  effectiveProfile,
  learnedDays,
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
  type VesselKind,
  type WaterRisk,
  waterRisk,
} from "@rhizel/shared";
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import type { Config } from "../config.js";
import type { Db, Executor } from "../db/client.js";
import {
  careRule,
  maintenance,
  manualReading,
  placement,
  plant,
  plantStage,
  site,
  species,
  system,
  vessel,
} from "../db/schema.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { timezoneFor } from "../settings/service.js";
import { assertScope, plantHome, type ScopeRef, scopeTarget } from "./logs.js";

const order = (k: string) => CARE_KINDS.indexOf(k as CareKind);

/** Watering and feeding intervals from the first living plant in a soil pot (species stage profile + overrides). */
async function soilDefaults(
  tx: Executor,
  systemId: string,
): Promise<{ waterEvery?: number; fertilizeEvery?: number } | undefined> {
  const [p] = await tx
    .select({ id: plant.id, speciesId: plant.speciesId, overrides: plant.careOverrides })
    .from(placement)
    .innerJoin(site, eq(site.id, placement.siteId))
    .innerJoin(plant, eq(plant.id, placement.plantId))
    .where(and(eq(site.systemId, systemId), isNull(placement.validTo), eq(plant.status, "alive")))
    .limit(1);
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
    m.set(k, [...(m.get(k) ?? []), day(t)]);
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
function careOf(scope: ScopeRef, rules: RuleRow[], done: DoneDays, tz: string, today: string): ScopeCare {
  const kinds: CareStatus[] = rules.map((r) => {
    const days = done.get(keyOf(r.kind, r.text));
    const learned = r.learn ? learnedDays(days ?? []) : null;
    // "No reminder" (every_days null) wins over a learned interval.
    const every = r.enabled && r.everyDays !== null ? (learned ?? r.everyDays) : null;
    const last = latest(days);
    const due = every
      ? dueDate({ lastDone: last, anchor: todayIn(tz, r.anchorAt), everyDays: every, snoozedUntil: r.snoozedUntil })
      : null;
    return {
      kind: r.kind as CareKind,
      rule_id: r.id,
      every_days: every,
      learned: learned !== null && r.enabled,
      text: r.text,
      last_done: last,
      due,
      state: careState(due, today),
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
    });
  }
  kinds.sort((a, b) => order(a.kind) - order(b.kind));
  return { scope, kinds, rules };
}

export async function scopeCare(tx: Executor, scope: ScopeRef, tz: string, today: string): Promise<ScopeCare> {
  const rules = await tx
    .select()
    .from(careRule)
    .where(and(eq(careRule.scopeType, scope.type), eq(careRule.scopeId, scope.id)));
  const done = (await doneByScope(tx, tz, scope)).get(scopeKey(scope.type, scope.id)) ?? new Map();
  return careOf(scope, rules, done, tz, today);
}

/** scopeCare for many scopes in three queries (Today, summaries). Keyed "type:id". */
export async function scopeCareAll(
  tx: Executor,
  scopes: ScopeRef[],
  tz: string,
  today: string,
): Promise<Map<string, ScopeCare>> {
  const rules = await tx.select().from(careRule);
  const done = await doneByScope(tx, tz);
  const bySc = new Map<string, RuleRow[]>();
  for (const r of rules) {
    const k = scopeKey(r.scopeType, r.scopeId);
    bySc.set(k, [...(bySc.get(k) ?? []), r]);
  }
  return new Map(
    scopes.map((s) => [
      scopeKey(s.type, s.id),
      careOf(s, bySc.get(scopeKey(s.type, s.id)) ?? [], done.get(scopeKey(s.type, s.id)) ?? new Map(), tz, today),
    ]),
  );
}

/** The scopes whose care shows for a scope: a plant's own, then its system's or vessel's. */
export async function careScopes(tx: Executor, type: CareScope, id: string): Promise<ScopeRef[]> {
  await assertScope(tx, type, id);
  if (type !== "plant") return [{ type, id }];
  const home = await plantHome(tx, id);
  return home ? [{ type, id }, home] : [{ type, id }];
}

export async function careStatus(
  db: Executor,
  config: Config,
  type: CareScope,
  id: string,
  now = new Date(),
): Promise<ScopeCareView[]> {
  const tz = await timezoneFor(db, config);
  const today = todayIn(tz, now);
  const groups: ScopeCareView[] = [];
  for (const scope of await careScopes(db, type, id)) {
    const { kinds } = await scopeCare(db, scope, tz, today);
    const info = await assertScope(db, scope.type, scope.id);
    groups.push({ scope: { ...scope, name: info.name }, kinds });
  }
  return groups;
}

// ------------------------------------------------------------------------------------------- rules

const ruleView = (r: RuleRow): RuleView => ({
  id: r.id,
  scope_type: r.scopeType as CareScope,
  scope_id: r.scopeId,
  kind: r.kind as CareKind,
  every_days: r.everyDays,
  learn: r.learn,
  text: r.text,
  enabled: r.enabled,
  source: r.source as "template" | "user",
});

export async function listRules(db: Executor, type: CareScope, id: string): Promise<RuleView[]> {
  const rows = await db
    .select()
    .from(careRule)
    .where(and(eq(careRule.scopeType, type), eq(careRule.scopeId, id)));
  return rows.sort((a, b) => order(a.kind) - order(b.kind)).map(ruleView);
}

export async function createRule(db: Executor, input: RuleInput): Promise<RuleView> {
  await assertScope(db, input.scope_type, input.scope_id);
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
      ...(changed && { anchorAt: new Date(), snoozedUntil: null }),
    })
    .where(eq(careRule.id, id))
    .returning();
  const diff = changes(ruleView(old), ruleView(row!), ["every_days", "enabled"]);
  if (diff)
    await record(db, {
      action: "rule.update",
      ...(await scopeTarget(db, { type: old.scopeType as CareScope, id: old.scopeId })),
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
    ...(await scopeTarget(db, { type: old.scopeType as CareScope, id: old.scopeId })),
    entry: { type: "rule", id },
    data: { kind: old.kind, every_days: old.everyDays, text: old.text },
  });
}
