import { type CareKind, type CareStatus, daysBetween, dueText, ONE_TAP_KINDS, relTime } from "@hydrocore/shared";
import { useSettings } from "../../api/careQueries";
import { strings } from "../../strings";
import type { IconName } from "../icons";
import type { TileStatus } from "../Tile";

export const CARE_ICON: Record<CareKind, IconName> = {
  top_up: "top_up",
  reservoir_change: "change",
  reading: "reading",
  ph_adjust: "dose",
  ec_adjust: "dose",
  flush: "flush",
  clean: "clean",
  calibrate: "calibrate",
  check: "search",
  check_trays: "trays",
  water: "water",
  fertilize: "feed",
  rotate: "turn",
  repot: "repot",
  prune: "prune",
  wipe_leaves: "wipe",
  mist: "mist",
  change_water: "change",
  treat: "health",
  custom: "note",
};

export const isOneTap = (kind: CareKind) => ONE_TAP_KINDS.includes(kind);
export const kindLabel = (kind: CareKind, text?: string | null) =>
  kind === "custom" && text ? text : (strings.careKinds[kind] ?? kind);

/** A calendar day as local noon, so relTime counts it as that day in any timezone. */
const noon = (d: string) => `${d}T12:00:00`;

/** Today in a timezone (the device's when none is given or it's unknown here), "YYYY-MM-DD". */
export function todayIn(tz?: string, now = new Date()): string {
  try {
    return now.toLocaleDateString("sv", tz ? { timeZone: tz } : undefined);
  } catch {
    return now.toLocaleDateString("sv");
  }
}

/** Today in the Settings timezone, the one the server counts due dates in (design §7). */
export const useToday = () => todayIn(useSettings().data?.timezone);

/** The tile's second line (UI design §6.3, §7): late / due soon / last done / no reminder. */
export function careSub(k: CareStatus, today: string): string {
  if (k.state === "none")
    return k.last_done ? `${relTime(noon(k.last_done))} · ${strings.care.noReminder}` : strings.care.noReminder;
  if (k.state === "overdue" || k.state === "soon") return dueText(daysBetween(today, k.due!));
  if (k.learned && k.every_days) return strings.care.everyLearned(k.every_days);
  return k.last_done ? relTime(noon(k.last_done)) : strings.care.every(k.every_days!);
}

export const tileStatus = (k: CareStatus): TileStatus =>
  k.state === "overdue" ? "due" : k.state === "soon" ? "soon" : "none";
