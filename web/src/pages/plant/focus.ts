import { type CareKind, type CareStatus, daysBetween } from "@rhizel/shared";
import type { ScopeCare } from "../../api/careQueries";

/** The main care of a plant's home, in the order a late one should lead (UI design §6.3). */
export const PRIMARY_CARE: readonly CareKind[] = [
  "top_up",
  "reservoir_change",
  "reading",
  "water",
  "fertilize",
  "rotate",
  "change_water",
  "mist",
];

export type FocusItem = { scope: ScopeCare["scope"]; k: CareStatus };

/** A kind's place in that order; other kinds come after. */
export const careRank = (kind: CareKind) => {
  const i = PRIMARY_CARE.indexOf(kind);
  return i < 0 ? PRIMARY_CARE.length : i;
};

/**
 * What a plant needs now: the reminder most days late (due today counts, `overdue`), the next few after it, and
 * the soonest one to name when nothing is due. Paused reminders and kinds without a reminder are left out.
 */
export function focusOf(
  groups: readonly ScopeCare[],
  today: string,
): { focus: FocusItem | null; upcoming: FocusItem[]; nothing: FocusItem | null } {
  const items = groups
    .flatMap((g) => g.kinds.map((k) => ({ scope: g.scope, k })))
    .filter(({ k }) => !k.paused && k.state !== "none" && k.due);
  const late = items
    .filter(({ k }) => k.state === "overdue")
    .sort(
      (a, b) => daysBetween(b.k.due!, today) - daysBetween(a.k.due!, today) || careRank(a.k.kind) - careRank(b.k.kind),
    );
  const focus = late[0] ?? null;
  const rest = items
    .filter((i) => i !== focus)
    .sort((a, b) => (a.k.due! < b.k.due! ? -1 : a.k.due! > b.k.due! ? 1 : careRank(a.k.kind) - careRank(b.k.kind)));
  const upcoming = rest.slice(0, 4);
  // Other late ones (late beats soon) lead the upcoming list because their due date is the earliest.
  return { focus, upcoming, nothing: focus ? null : (upcoming[0] ?? null) };
}
