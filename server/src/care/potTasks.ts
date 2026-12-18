import { DRY_DEFAULT_PCT, DRY_RECOVER_PTS, PRESS_GRACE_MS, readingKind, todayIn } from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { careRule, task } from "../db/schema.js";
import { lastPotLog, potContext } from "../nodes/pot.js";
import { dryLevel } from "../plants/dryLevel.js";
import type { PotHook } from "../rules/engine.js";
import { timezoneFor } from "../settings/service.js";
import { close, type Emit, one, open, paused } from "./sensorTasks.js";
import { topUpLitres } from "./tasks.js";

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

    if (recovered) {
      const closed = await close(db, systemId, kind, at, reason, emit);
      if (closed.length > 0)
        await db
          .update(careRule)
          .set({ anchorAt: at, snoozedUntil: null })
          .where(and(eq(careRule.scopeType, "system"), eq(careRule.scopeId, systemId), eq(careRule.kind, kind)));
      return;
    }

    const isDry = soil ? value <= dryPct : value === 0;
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
    // At or below the dry level it's dry; between it and the recovery it only says where it is now.
    const soilText = isDry
      ? `Dry now · ${one(value)} %, dry at ${dryPct} %`
      : `Now ${one(value)} %, dry at ${dryPct} %`;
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
