import { type CareKind, type CareStatus, daysBetween, dueText, ONE_TAP_KINDS, relTime, todayIn } from "@rhizel/shared";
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

/** Today in the Settings timezone, the one the server counts due dates in (design §7). */
export const useToday = () => todayIn(useSettings().data?.timezone);

/** Whether an instant falls on today in the Settings timezone. */
export function useIsToday(): (iso: string) => boolean {
  const tz = useSettings().data?.timezone;
  const today = todayIn(tz);
  return (iso) => todayIn(tz, new Date(iso)) === today;
}

/** Whole days from a "YYYY-MM-DD" day to today (Settings timezone), never negative: "Day 12". */
export function useDaysSince(): (day: string) => number {
  const today = useToday();
  return (day) => Math.max(0, daysBetween(day.slice(0, 10), today));
}

/** "23 Dec" for a "YYYY-MM-DD" day or an instant. */
export const shortDay = (day: string) =>
  new Date(day.length === 10 ? noon(day) : day).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Why a reminder is paused (care modifiers). */
function pausedText(p: NonNullable<CareStatus["paused"]>): string {
  if (p.reason === "settling") return strings.settling.pausedSettling(p.until ? shortDay(p.until) : null);
  if (p.reason === "resting") return strings.settling.pausedResting;
  if (p.reason === "empty") return strings.settling.pausedEmpty;
  if (p.reason === "sensor_covered") return strings.safety.coveredTrayPause;
  return strings.settling.pausedDisplay;
}

/** The tile's second line (UI design §6.3, §7): paused / late / due soon / last done / no reminder, after a hint. */
export function careSub(k: CareStatus, today: string): string {
  if (k.paused) return pausedText(k.paused);
  const base = careSubBase(k, today);
  return k.hint ? `${k.hint} · ${base}` : base;
}

function careSubBase(k: CareStatus, today: string): string {
  if (k.state === "none")
    return k.last_done ? `${relTime(noon(k.last_done))} · ${strings.care.noReminder}` : strings.care.noReminder;
  if (k.state === "overdue" || k.state === "soon") return dueText(daysBetween(today, k.due!));
  if (k.learned && k.every_days) return strings.care.everyLearned(k.every_days);
  return k.last_done ? relTime(noon(k.last_done)) : strings.care.every(k.every_days!);
}

export const tileStatus = (k: CareStatus): TileStatus =>
  k.state === "overdue" ? "due" : k.state === "soon" ? "soon" : "none";
