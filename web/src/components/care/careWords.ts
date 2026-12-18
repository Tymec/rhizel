import {
  type CareKind,
  type CareStatus,
  daysBetween,
  dueText,
  ONE_TAP_KINDS,
  relTime,
  todayIn,
  type WatchView,
} from "@rhizel/shared";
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
  check: "eye",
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

/** The tray check in the words of the pot type ("Check under the jar is dry"); null for any other task. */
export const trayWords = (t: { kind: CareKind; system_type?: string | null }): string | null =>
  t.kind === "check_trays" && t.system_type ? (strings.care.trayCheck[t.system_type] ?? null) : null;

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

/** "today", "yesterday", "Tue" within the week, else "23 Dec": when a node was last heard, for "since ...". */
export function sinceText(iso: string, now = new Date()): string {
  const rel = relTime(iso, now);
  if (rel === "today" || rel === "yesterday") return rel;
  return /^\d+ d ago$/.test(rel) ? new Date(iso).toLocaleDateString("en-GB", { weekday: "short" }) : shortDay(iso);
}

/**
 * Why a pot's node isn't watching: "Peace lily node has been offline since Tue". `subject` replaces the node's name when
 * the sentence already names it ("its node"); without one the node's name, else "the pot node".
 */
export function notWatchingWhy(w: Pick<WatchView, "node_name" | "reason" | "since">, subject?: string): string {
  const W = strings.care.watch;
  const node = subject ?? w.node_name ?? W.nodeFallback;
  if (w.reason === "uncalibrated") return W.uncalibrated(node);
  if (w.reason === "unverified") return W.unverified(node);
  if (w.reason === "trigger_off") return W.triggerOff(node);
  return W.offline(node, w.since ? sinceText(w.since) : null);
}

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
  const w = k.watch;
  // A pot node with nothing to fall back on: say so and ask the grower to look themselves.
  if (w?.state === "not_watched") return upperFirst(notWatchingLine(w));
  if (k.paused) return pausedText(k.paused);
  const watched = w?.state === "watched";
  const base = careSubBase(k, today, watched);
  const line = [k.hint, base].filter(Boolean).join(" · ");
  if (!w) return line;
  if (watched)
    return [line, strings.care.watch.watchedBy(w.node_name ?? strings.care.watch.nodeFallback)]
      .filter(Boolean)
      .join(" · ");
  // On the schedule instead: the interval says what runs while the node can't.
  return k.every_days
    ? `${line} · ${strings.care.watch.onSchedule(k.every_days, notWatchingWhy(w))}`
    : `${line} · ${notWatchingLine(w)}`;
}

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Why the node isn't watching and what the grower does instead: "Peace lily node has been offline since Tue. Check ...". */
function notWatchingLine(w: WatchView): string {
  const W = strings.care.watch;
  return `${notWatchingWhy(w)}. ${w.kind === "water" ? W.checkSoil : W.checkGauge}`;
}

/** The tile's name: "Top up: not watched" when no node and no schedule watches it. */
export const careLabel = (k: CareStatus, systemType?: string | null) => {
  const label = trayWords({ kind: k.kind, system_type: systemType }) ?? kindLabel(k.kind, k.text);
  return k.watch?.state === "not_watched" ? strings.care.watch.notWatched(label) : label;
};

/** `watched`: a node decides when, so the interval is left out; only what is due, or when it was last done. */
function careSubBase(k: CareStatus, today: string, watched = false): string {
  if (watched && k.state !== "overdue" && k.state !== "soon") return k.last_done ? relTime(noon(k.last_done)) : "";
  if (k.state === "none")
    return k.last_done ? `${relTime(noon(k.last_done))} · ${strings.care.noReminder}` : strings.care.noReminder;
  if (k.state === "overdue" || k.state === "soon") return dueText(daysBetween(today, k.due!));
  if (k.learned && k.every_days) return strings.care.everyLearned(k.every_days);
  return k.last_done ? relTime(noon(k.last_done)) : strings.care.every(k.every_days!);
}

export const tileStatus = (k: CareStatus): TileStatus =>
  k.state === "overdue" ? "due" : k.state === "soon" ? "soon" : "none";
