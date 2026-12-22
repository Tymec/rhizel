import { type BatchView, HEAT_TASK_TEXT, heatHint, type Species, todayIn } from "@rhizel/shared";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import { currentActor, HEAT_CHECK, withActor } from "../activity/context.js";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { activity, seedBatch, species, task, vessel } from "../db/schema.js";
import { type HeatChange, putTrayBack } from "../gear/heat.js";
import { heatedBy } from "../gear/reach.js";
import { toBatchViews } from "../propagation/batches.js";
import { scopeTarget } from "./logs.js";

/*
 * "Take off heat": a task on a tray, opened when a saved count passes more than half of a batch's seeds sprouted while
 * a heater picked for the tray is under it. One per tray at a time. It closes by itself once the tray is off heat, the
 * sprouted batches have left it, or a kind that likes to stay warm is in it.
 */

type TaskRow = typeof task.$inferSelect;
const openOnes = and(eq(task.source, "heat"), or(eq(task.state, "open"), eq(task.state, "snoozed")));
const asHeatCheck = <T>(fn: () => Promise<T>) =>
  withActor({ type: "automation", id: null, label: HEAT_CHECK, groupId: currentActor()?.groupId }, fn);

/** The batch in the tray that is ready to come off heat (`first` when it is one of them), or null. */
async function readyBatch(tx: Executor, vesselId: string, first: string | null): Promise<BatchView | null> {
  const [tray] = await tx.select({ status: vessel.status }).from(vessel).where(eq(vessel.id, vesselId));
  if (tray?.status !== "active") return null;
  if (!(await heatedBy(tx, [{ type: "vessel", id: vesselId }])).size) return null;
  const rows = await tx
    .select({ batch: seedBatch, kind: species.data })
    .from(seedBatch)
    .innerJoin(species, eq(species.id, seedBatch.speciesId))
    .where(and(eq(seedBatch.vesselId, vesselId), eq(seedBatch.status, "active")))
    .orderBy(seedBatch.sownAt, seedBatch.id);
  const views = await toBatchViews(
    tx,
    rows.map((r) => r.batch),
  );
  const here = views.filter((b) => b.remaining > 0);
  const keepsWarm = new Set(
    rows.filter((r) => (r.kind as Partial<Species>).after_sprouting === "keep_warm").map((r) => r.batch.id),
  );
  if (here.some((b) => keepsWarm.has(b.id))) return null;
  // Skipped or done by the grower: that batch isn't asked about again.
  const answered = await tx
    .select({ id: task.batchId })
    .from(task)
    .where(
      and(
        eq(task.source, "heat"),
        inArray(
          task.batchId,
          here.map((b) => b.id),
        ),
        inArray(task.state, ["done", "skipped"]),
        eq(task.closedBy, "grower"),
      ),
    );
  const silent = new Set(answered.map((a) => a.id));
  const ready = here.filter((b) => (b.germination_rate ?? 0) > 0.5 && !silent.has(b.id));
  return ready.find((b) => b.id === first) ?? ready[0] ?? null;
}

/** Closes the open heat tasks that no longer have a reason. Call after anything that can take the reason away. */
export async function settleHeatTasks(tx: Executor): Promise<void> {
  for (const row of await tx.select().from(task).where(openOnes).orderBy(asc(task.id))) {
    const ready = await readyBatch(tx, row.scopeId, row.batchId);
    if (ready?.id === row.batchId) continue;
    if (ready) {
      await tx.update(task).set({ batchId: ready.id }).where(eq(task.id, row.id));
      continue;
    }
    await tx.update(task).set({ state: "done", doneAt: clockNow(), closedBy: null }).where(eq(task.id, row.id));
    await asHeatCheck(async () =>
      record(tx, {
        action: "task.close",
        ...(await scopeTarget(tx, { type: "vessel", id: row.scopeId })),
        entry: { type: "task", id: row.id },
        data: { kind: row.kind, text: row.text },
      }),
    );
  }
}

/** After a saved count: opens the tray's task when this batch is ready to come off heat. */
export async function heatAfterCount(tx: Executor, batch: { id: string; vesselId: string }, tz: string): Promise<void> {
  await settleHeatTasks(tx);
  const ready = await readyBatch(tx, batch.vesselId, batch.id);
  if (ready?.id !== batch.id) return;
  const [row] = await tx
    .insert(task)
    .values({
      scopeType: "vessel",
      scopeId: batch.vesselId,
      kind: "custom",
      due: todayIn(tz, clockNow()),
      text: HEAT_TASK_TEXT,
      source: "heat",
      batchId: batch.id,
    })
    // The tray already has one, from another of its batches.
    .onConflictDoNothing()
    .returning();
  if (!row) return;
  await asHeatCheck(async () =>
    record(tx, {
      action: "task.open",
      ...(await scopeTarget(tx, { type: "vessel", id: batch.vesselId })),
      entry: { type: "task", id: row.id },
      data: { kind: row.kind, due: row.due, text: row.text },
      reason: { batch_id: batch.id, sprouted: sproutedOf(ready), sown: ready.sown_count },
    }),
  );
}

const sproutedOf = (b: BatchView) => Math.max(0, ...b.counts.map((c) => c.sprouted));

/** The line under each open heat task, from its batch's counts now: "10 of 12 tomato seeds are up". */
export async function heatHints(tx: Executor, rows: TaskRow[]): Promise<Map<string, string>> {
  const ids = rows.flatMap((r) => (r.source === "heat" && r.batchId ? [r.batchId] : []));
  if (!ids.length) return new Map();
  const found = await tx
    .select({ batch: seedBatch, kind: species.data })
    .from(seedBatch)
    .innerJoin(species, eq(species.id, seedBatch.speciesId))
    .where(inArray(seedBatch.id, ids));
  const views = await toBatchViews(
    tx,
    found.map((f) => f.batch),
  );
  const byBatch = new Map(
    views.map((b, i) => [
      b.id,
      heatHint(sproutedOf(b), b.sown_count, (found[i]!.kind as { names: { common: string } }).names.common),
    ]),
  );
  return new Map(rows.flatMap((r) => (byBatch.has(r.batchId!) ? [[r.id, byBatch.get(r.batchId!)!] as const] : [])));
}

/** Whether another heat task is open on this one's tray: only one may be. */
export async function otherHeatTask(tx: Executor, row: TaskRow): Promise<boolean> {
  const [other] = await tx
    .select({ id: task.id })
    .from(task)
    .where(and(openOnes, eq(task.scopeId, row.scopeId), ne(task.id, row.id)));
  return !!other;
}

/**
 * Undo of a done "Take off heat": puts the tray back on the heaters it came off. True when the task may open again;
 * false when it has no reason any more (its batch was closed since) or the tray has another one open.
 */
export async function undoTakenOff(tx: Executor, row: TaskRow, maintenanceId: string): Promise<boolean> {
  const [done] = await tx
    .select({ data: activity.data })
    .from(activity)
    .where(and(eq(activity.action, "task.done"), eq(activity.entryId, maintenanceId)))
    .orderBy(desc(activity.time))
    .limit(1);
  await putTrayBack(tx, row.scopeId, (done?.data as { off_heat?: HeatChange[] } | undefined)?.off_heat ?? []);
  // No longer the grower's answer for that batch.
  await tx.update(task).set({ closedBy: null, maintenanceId: null }).where(eq(task.id, row.id));
  if (await otherHeatTask(tx, row)) return false;
  const ready = await readyBatch(tx, row.scopeId, row.batchId);
  // Its own batch can have left the tray since: then it is about the one that is still ready.
  if (ready && ready.id !== row.batchId) await tx.update(task).set({ batchId: ready.id }).where(eq(task.id, row.id));
  return ready !== null;
}

/** After a count is undone: done or skip was an answer to a count that is gone, so a later count may ask again. */
export async function heatAfterCountUndone(tx: Executor, batch: typeof seedBatch.$inferSelect): Promise<void> {
  const [view] = await toBatchViews(tx, [batch]);
  if ((view?.germination_rate ?? 0) <= 0.5)
    await tx
      .update(task)
      .set({ closedBy: null })
      .where(and(eq(task.source, "heat"), eq(task.batchId, batch.id), eq(task.closedBy, "grower")));
  await settleHeatTasks(tx);
}
