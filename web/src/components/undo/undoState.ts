import { type ActivityEntry, isUndoAction, UNDO_MESSAGES } from "@rhizel/shared";

/**
 * What a row or its details can say about undo. `group` is what was logged with the entry (the entry itself may be
 * in it). A new pot or a ticked-off wish hides the plant's own "added" row, so the row shown speaks for those plants.
 */
function standsFor(entry: ActivityEntry, group: ActivityEntry[]): ActivityEntry[] {
  if (entry.undo || entry.action === "plant.create" || group.some((e) => e.action === "batch.graduate")) return [];
  return group.filter((e) => e.action === "plant.create");
}

export type Undone = { partly: boolean; info: NonNullable<ActivityEntry["undone"]> };

/** A collapsed "Added N plants" row: undone when all `total` of them are. */
export function plantsUndone(plants: ActivityEntry[], total: number): Undone | null {
  const info = plants.find((e) => e.undone)?.undone;
  if (!info) return null;
  return { partly: plants.length < total || plants.some((e) => !e.undone), info };
}

export function undoneState(entry: ActivityEntry, group: ActivityEntry[]): Undone | null {
  if (entry.undone) return { partly: entry.undone.partly === true, info: entry.undone };
  const plants = standsFor(entry, group);
  if (plants.length) return plantsUndone(plants, plants.length);
  // A seedling put back leaves the graduation itself unmarked.
  if (entry.action !== "batch.graduate") return null;
  const info = group.find((e) => e.action === "plant.create" && e.undone)?.undone;
  return info ? { partly: true, info } : null;
}

export type UndoOffer =
  /** `one`: "Undo this"; `all`: how many "Undo all N" takes back. */
  { id: string; one: boolean; all: number | null } | { why: string };

/** The server's reason, with what to do instead where the reason alone leaves the grower stuck. */
function whyText(entry: ActivityEntry, why: string): string {
  const action = entry.action;
  if ((why !== UNDO_MESSAGES.tooOld && why !== UNDO_MESSAGES.before) || !isUndoAction(action)) return why;
  return `${why} ${UNDO_MESSAGES.instead(action)}`;
}

export function undoOffer(entry: ActivityEntry, group: ActivityEntry[]): UndoOffer | null {
  if (entry.undo?.can) {
    const { together } = entry.undo;
    // Undoing a graduation already takes all its seedlings back.
    const more =
      entry.action !== "batch.graduate" ||
      group.some(
        (e) => !e.undone && e.action !== "plant.create" && e.action !== "batch.graduate" && isUndoAction(e.action),
      );
    return { id: entry.id, one: true, all: more && together > 1 ? together : null };
  }
  // The "Undone" mark says it already.
  if (entry.undo) return entry.undone ? null : { why: whyText(entry, entry.undo.why) };
  const plants = standsFor(entry, group);
  for (const p of plants) {
    if (!p.undo?.can) continue;
    const one = plants.length === 1 && p.undo.together === 1;
    return { id: p.id, one, all: one ? null : p.undo.together };
  }
  const blocked = plants.find((p) => !p.undone && p.undo);
  return blocked?.undo && !blocked.undo.can ? { why: whyText(blocked, blocked.undo.why) } : null;
}
