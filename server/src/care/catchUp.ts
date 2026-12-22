import { randomUUID } from "node:crypto";
import { type CareKind, type CatchUpInput, type CatchUpResult, isSafetyCheck, type UpkeepScope } from "@rhizel/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { inGroup } from "../activity/context.js";
import { record } from "../activity/record.js";
import type { Config } from "../config.js";
import { type Executor, isUuid } from "../db/client.js";
import { activity, careRule, task } from "../db/schema.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { otherHeatTask, settleHeatTasks } from "./heatTasks.js";
import { scopeTarget } from "./logs.js";
import { findTask, listTasks, type SkipUndo, skipTask } from "./tasks.js";

const REFUSED = "The tray check is a safety check: do it, it can't be skipped in Catch up.";

/**
 * Catch up: skips a pile of late tasks in one go. A safety check in the list refuses the whole request before
 * anything changes (spec 06). A task no longer due (done, skipped or deleted meanwhile) is reported as gone.
 * Call inside a transaction.
 */
export async function catchUp(tx: Executor, config: Config, input: CatchUpInput): Promise<CatchUpResult> {
  const ids = [...new Set(input.skip)];
  for (const id of ids) {
    if (!isUuid(id.startsWith("rule:") ? id.slice(5) : id)) throw invalid(`Not a task id: ${id}`);
  }
  // One catch-up at a time, so the list below already sees the other one's skips.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('care:catch-up'))`);
  for (const id of ids) {
    const found = await findTask(tx, id).catch(notFound);
    if (found && isSafetyCheck((found.rule ?? found.row).kind as CareKind)) throw invalid(REFUSED);
  }
  const due = new Set((await listTasks(tx, config, { days: 0 })).map((t) => t.id));
  const groupId = randomUUID();
  const out: CatchUpResult = { group_id: groupId, skipped: [], gone: [] };
  await inGroup(groupId, async () => {
    for (const id of ids) {
      if (!due.has(id)) {
        out.gone.push(id);
        continue;
      }
      try {
        // A done from a node or another device waits here, or is seen as done.
        if (!id.startsWith("rule:")) await tx.select({ id: task.id }).from(task).where(eq(task.id, id)).for("update");
        await skipTask(tx, id, input.at, { config, seenAt: input.seen_at, catchUp: true });
        out.skipped.push(id);
      } catch (err) {
        if (!(err instanceof NotFoundError || err instanceof ConflictError)) throw err;
        out.gone.push(id);
      }
    }
  });
  return out;
}

function notFound(err: unknown): null {
  if (err instanceof NotFoundError) return null;
  throw err;
}

/**
 * The toast's Undo: puts back what that catch-up skipped, where nothing has happened to the task since. Call inside a
 * transaction.
 */
export async function undoCatchUp(tx: Executor, groupId: string): Promise<{ restored: string[] }> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('care:catch-up'))`);
  const entries = await tx
    .select({ entryId: activity.entryId, data: activity.data })
    .from(activity)
    .where(and(eq(activity.groupId, groupId), eq(activity.action, "task.skip"), sql`${activity.data} ? 'catch_up'`))
    .orderBy(asc(activity.time));
  if (!entries.length) throw new NotFoundError("Nothing to undo");
  const restored: string[] = [];
  await inGroup(randomUUID(), async () => {
    for (const e of entries) {
      const id = e.entryId!;
      const was = (e.data as { catch_up: SkipUndo }).catch_up;
      const src = "anchor_at" in was ? await restoreRule(tx, id.slice(5), was) : await restoreRow(tx, id, was);
      if (!src) continue;
      restored.push(id);
      await record(tx, {
        action: "task.reopen",
        ...(await scopeTarget(tx, { type: src.scopeType as UpkeepScope, id: src.scopeId })),
        entry: { type: "task", id },
        data: { kind: src.kind, ...(src.kind === "custom" && src.text && { text: src.text }) },
      });
    }
    await settleHeatTasks(tx);
  });
  return { restored };
}

async function restoreRule(tx: Executor, ruleId: string, was: Extract<SkipUndo, { anchor_at: string }>) {
  const [rule] = await tx.select().from(careRule).where(eq(careRule.id, ruleId)).for("update");
  // Skipped or snoozed again since: the newer choice stays.
  if (!rule || rule.anchorAt.toISOString() !== was.set || rule.snoozedUntil) return null;
  await tx
    .update(careRule)
    .set({ anchorAt: new Date(was.anchor_at), snoozedUntil: was.snoozed_until })
    .where(eq(careRule.id, ruleId));
  return rule;
}

async function restoreRow(tx: Executor, id: string, was: Extract<SkipUndo, { state: string }>) {
  const [row] = await tx.select().from(task).where(eq(task.id, id)).for("update");
  if (row?.state !== "skipped") return null;
  if (row.source === "heat" && (await otherHeatTask(tx, row))) return null;
  if (row.source === "reading") {
    // Only one reading task may be open per scope and kind.
    const [newer] = await tx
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
    if (newer) return null;
  }
  await tx
    .update(task)
    .set({ state: was.state, closedBy: was.closed_by, doneAt: was.done_at ? new Date(was.done_at) : null })
    .where(eq(task.id, id));
  return row;
}
