import { isUndoAction, UNDO_DAYS, UNDO_MESSAGES, type UndoAction, type UndoBlock, type UndoRef } from "@rhizel/shared";
import { clockMs } from "../clock.js";
import type { ActivityRow } from "./undone.js";

/** What the entries alone say about undoing them, without looking at the plants and batches. */

const DAY = 86_400_000;

export const targetOf = (r: ActivityRow): UndoRef | null =>
  r.targetType && r.targetId ? { type: r.targetType, id: r.targetId, label: r.targetLabel ?? "" } : null;

/** An undo of any kind: from Activity, a toast's "Undo" of an ending, or a seedling put back in its batch. */
export const isUndoEntry = (r: ActivityRow): boolean =>
  r.action === "change.undo" ||
  r.action === "batch.ungraduate" ||
  (r.action === "plant.bring_back" && (r.data as { undo?: unknown }).undo === true);

/** A plant the graduation in the same group made: undoing it puts the seedling back. */
export const isGraduated = (r: ActivityRow, group: ActivityRow[]): boolean =>
  r.action === "plant.create" && group.some((m) => m.action === "batch.graduate");

/**
 * The graduation did something of its own to take back: seedlings given away or composted, or a batch it only closed.
 * One closed along with its plants opens again when a seedling goes back, so that is no part by itself.
 */
export function hasOwnPart(r: ActivityRow, group: ActivityRow[]): boolean {
  const d = r.data as { given_away?: number; composted?: number; changes?: { status?: unknown } };
  if ((d.given_away ?? 0) > 0 || (d.composted ?? 0) > 0) return true;
  return !!d.changes?.status && !group.some((m) => m.action === "plant.create" && !m.undoneBy);
}

/** The changes of a group that can each be undone and aren't yet, in the order given. */
export function partsOf(group: ActivityRow[]): (ActivityRow & { action: UndoAction })[] {
  return group
    .filter((r): r is ActivityRow & { action: UndoAction } => isUndoAction(r.action) && !r.undoneBy)
    .filter((r) => r.action !== "batch.graduate" || hasOwnPart(r, group));
}

/** Too old, or logged without what the undo needs; null when it's worth looking further. */
export function cheapBlock(r: ActivityRow, group: ActivityRow[]): UndoBlock | null {
  const action = r.action as UndoAction;
  const block = (why: string): UndoBlock => ({ why, next: UNDO_MESSAGES.instead(action), open: targetOf(r) });
  if (clockMs() - r.time.getTime() > UNDO_DAYS * DAY) return block(UNDO_MESSAGES.tooOld);
  const d = r.data as { undo?: unknown; resolved_issues?: unknown };
  const known =
    action === "plant.stage" || action === "batch.graduate" || isGraduated(r, group)
      ? true
      : action === "plant.end"
        ? Array.isArray(d.resolved_issues)
        : typeof d.undo === "object" && d.undo !== null;
  return known ? null : block(UNDO_MESSAGES.before);
}
