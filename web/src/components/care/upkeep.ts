import { type CareStatus, daysBetween } from "@rhizel/shared";
import type { Rule } from "../../api/careQueries";
import { strings } from "../../strings";
import { shortDay } from "./careWords";

const U = strings.gear.upkeep;

export type UpkeepRow = { rule: Rule; status: CareStatus | null };

/** The rules joined to their status on `rule_id`, soonest due first (no date, and rules that are off, last). */
export function upkeepRows(rules: readonly Rule[], statuses: readonly CareStatus[]): UpkeepRow[] {
  const byRule = new Map(statuses.filter((s) => s.rule_id).map((s) => [s.rule_id as string, s]));
  return rules
    .map((rule) => ({ rule, status: byRule.get(rule.id) ?? null }))
    .sort((a, b) => (a.status?.due ?? "9999").localeCompare(b.status?.due ?? "9999"));
}

/** "due Fri" within the week, "due 23 Dec" later, "due today" and "3 d late" as everywhere else. */
export function dueLine(due: string, today: string): string {
  const n = daysBetween(today, due);
  if (n < 0) return `${-n} d late`;
  if (n === 0) return U.due("today");
  if (n < 7) return U.due(new Date(`${due}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short" }));
  return U.due(shortDay(due));
}

/** The first line of a row: "Every 14 days · due Fri". */
export function intervalLine(r: UpkeepRow, today: string): string {
  if (!r.rule.enabled) return strings.reminders.off;
  if (r.rule.every_days === null) return U.noReminder;
  const every = U.every(r.rule.every_days);
  return r.status?.due ? `${every} · ${dueLine(r.status.due, today)}` : every;
}

export const lastLine = (r: UpkeepRow): string =>
  r.status?.last_done ? U.lastDone(shortDay(r.status.last_done)) : U.neverDone;

/** A slope in percent: empty, or a number from 0 to 150. */
export function slopeOk(value: string): boolean {
  if (value.trim() === "") return true;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 150;
}
