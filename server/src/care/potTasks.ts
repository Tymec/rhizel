import { type CareKind, DRY_DEFAULT_PCT, DRY_RECOVER_PTS, PRESS_GRACE_MS, readingKind, todayIn } from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import { SENSOR_CHECK, withActor } from "../activity/context.js";
import { clockNow } from "../clock.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { careRule, system, task } from "../db/schema.js";
import { lastPotLog, potContext } from "../nodes/pot.js";
import { watchedKinds } from "../nodes/watch.js";
import { dryLevel, leadPlant } from "../plants/dryLevel.js";
import type { PotHook } from "../rules/engine.js";
import { timezoneFor } from "../settings/service.js";
import { close, type Emit, one, open, paused } from "./sensorTasks.js";
import { topUpLitres } from "./tasks.js";

/** The pot's open or snoozed reading task of the kind, if any. */
async function openReadingTask(db: Db, systemId: string, kind: CareKind) {
  const [existing] = await db
    .select({ id: task.id, text: task.text })
    .from(task)
    .where(
      and(
        eq(task.scopeType, "system"),
        eq(task.scopeId, systemId),
        eq(task.kind, kind),
        eq(task.source, "reading"),
        sql`${task.state} IN ('open', 'snoozed')`,
      ),
    );
  return existing;
}

/** At or below the dry level it's dry; between it and the recovery it only says where it is now. */
const soilLine = (value: number, dryPct: number, isDry: boolean) =>
  isDry ? `Dry now · ${one(value)} %, dry at ${dryPct} %` : `Now ${one(value)} %, dry at ${dryPct} %`;

/** The reading recovered: closes its task as the sensor and moves the rule's anchor so the interval counts from here. */
async function closeRecovered(
  db: Db,
  systemId: string,
  kind: CareKind,
  at: Date,
  reason: Record<string, unknown>,
  emit?: Emit,
): Promise<void> {
  const closed = await close(db, systemId, kind, at, reason, emit);
  if (closed.length > 0)
    await db
      .update(careRule)
      .set({ anchorAt: at, snoozedUntil: null })
      .where(and(eq(careRule.scopeType, "system"), eq(careRule.scopeId, systemId), eq(careRule.kind, kind)));
}

/**
 * A pot node's readings (MG design, Behaviour): moisture at or below the dry level on a soil pot opens Water; a
 * dropped float on the other passive pots opens Top up (after the trigger's rest days on hydroculture). The reading
 * recovering closes it as the sensor, logs no care and moves the rule's anchor so the interval fallback counts from
 * here. Runs in the engine's queue as the sensor check. Never touches a water-safety interlock: it only opens and
 * closes care tasks.
 */
export function potHooks(db: Db, config: Config, emit?: Emit): { onPot: PotHook } {
  /**
   * Newest reading time per node, system and role: a battery node's late, older sample never reopens a task. Per
   * node, so a node taking the pot over isn't judged by the old node's clock; moved only once a reading's work is
   * done, so one that failed doesn't hide the next.
   */
  const latest = new Map<string, number>();

  const onPot: PotHook = async (input) => {
    const key = `${input.nodeId}:${input.systemId}:${input.role}`;
    const prev = latest.get(key);
    if (prev !== undefined && prev > input.at.getTime()) return;
    await handle(input);
    latest.set(key, Math.max(latest.get(key) ?? 0, input.at.getTime()));
  };

  const handle: PotHook = async ({ nodeId, systemId, role, value, quality, at }) => {
    const ctx = await potContext(db, systemId, nodeId, role);
    if (!ctx) return;
    const soil = ctx.potType === "soil_pot";
    // Moisture means something only on soil, the float only on the other three.
    if (soil !== (role === "soil_moisture")) return;
    // An uncalibrated or faulty value neither opens nor closes anything.
    if (quality !== "ok" || value === null) return;
    const kind = readingKind(ctx.potType);

    const dry = ctx.leadPlantId ? await dryLevel(db, ctx.leadPlantId) : null;
    const dryPct = dry?.pct ?? DRY_DEFAULT_PCT;
    const recovered = soil ? value >= dryPct + DRY_RECOVER_PTS : value === 1;
    const reason = { metric: role, value, ...(soil ? { dry_pct: dryPct } : {}), via: "node" };
    // WS-VER-01b: a float whose trigger check hasn't passed says nothing yet, neither opening nor closing.
    if (!soil && !ctx.binding.verifiedAt) return;

    if (recovered) return closeRecovered(db, systemId, kind, at, reason, emit);

    const isDry = soil ? value <= dryPct : value === 0;
    const existing = await openReadingTask(db, systemId, kind);
    const soilText = soilLine(value, dryPct, isDry);
    if (existing) {
      // Keeps the newest value in the text; no activity line per sample.
      if (soil && existing.text !== soilText)
        await db.update(task).set({ text: soilText }).where(eq(task.id, existing.id));
      return;
    }
    if (!isDry || ctx.node.trigger.mode === "off" || !ctx.leadPlantId) return;
    if (await paused(db, systemId, kind, at)) return;
    // A reading at or just before a press or a log never opens (the press may arrive first in the same wake).
    const logged = await lastPotLog(db, systemId, kind);
    if (logged && at.getTime() <= logged.getTime() + PRESS_GRACE_MS) return;

    let text = soilText;
    if (!soil) {
      const since = todayIn(await timezoneFor(db, config), at);
      const l = (await topUpLitres(db))({ type: "system", id: systemId });
      text = ctx.potType === "hydroculture" ? `At MIN since ${since}` : "Water dropped";
      if (l !== null) text += ` · about ${one(l)} L`;
    }
    const dueInDays = ctx.node.trigger.mode === "after_days" ? ctx.node.trigger.days : 0;
    await open(db, config, systemId, kind, role, text, reason, emit, dueInDays);
  };
  return { onPot };
}

/** A device's fresh soil moisture on a soil pot (MQ), resolved to the pot by the external code that heard it. */
export type DeviceSoilInput = {
  systemId: string;
  mappingId: string;
  deviceName: string;
  value: number;
  at: Date;
};

/**
 * A device's soil moisture decides a soil pot's watering exactly as a pot node's calibrated probe with its trigger
 * "now" does: at or below the lead plant's dry level opens Water, due today; recovering closes it and moves the
 * interval's anchor. A node watching the pot decides instead (its value is ignored then). Only care tasks: never an
 * interlock, a cap, a safety check or node health (06 WS-DET-10). The caller passes fresh values only, so a quiet
 * device never opens anything and the interval runs.
 */
export function deviceSoilHook(db: Db, config: Config, emit?: Emit): (input: DeviceSoilInput) => Promise<void> {
  /** Newest value time per reading and pot: a late, older message never reopens a task. */
  const latest = new Map<string, number>();

  const handle = async ({ systemId, deviceName, value, at }: DeviceSoilInput) => {
    const [pot] = await db.select({ type: system.type }).from(system).where(eq(system.id, systemId));
    if (pot?.type !== "soil_pot") return;
    if ((await watchedKinds(db, clockNow())).get(systemId)?.has("water")) return;
    const lead = await leadPlant(db, systemId);
    const dryPct = lead ? (await dryLevel(db, lead)).pct : DRY_DEFAULT_PCT;
    const reason = { metric: "soil_moisture", value, dry_pct: dryPct, via: "device", device: deviceName };
    if (value >= dryPct + DRY_RECOVER_PTS) return closeRecovered(db, systemId, "water", at, reason, emit);

    const isDry = value <= dryPct;
    const text = soilLine(value, dryPct, isDry);
    const existing = await openReadingTask(db, systemId, "water");
    if (existing) {
      if (existing.text !== text) await db.update(task).set({ text }).where(eq(task.id, existing.id));
      return;
    }
    if (!isDry || !lead) return;
    if (await paused(db, systemId, "water", at)) return;
    const logged = await lastPotLog(db, systemId, "water");
    if (logged && at.getTime() <= logged.getTime() + PRESS_GRACE_MS) return;
    await open(db, config, systemId, "water", "soil_moisture", text, reason, emit, 0);
  };

  return async (input) => {
    const key = `${input.mappingId}:${input.systemId}`;
    const prev = latest.get(key);
    if (prev !== undefined && prev > input.at.getTime()) return;
    await withActor(SENSOR_CHECK, () => handle(input));
    latest.set(key, Math.max(latest.get(key) ?? 0, input.at.getTime()));
  };
}
