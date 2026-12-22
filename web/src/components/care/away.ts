import { isAway, isSafetyCheck, type TaskView, todayIn } from "@rhizel/shared";
import { useSettings } from "../../api/careQueries";
import { describeDay } from "../DateField";

/** Without away mode, Catch up is offered from this many late tasks, the oldest more than this many days late. */
export const LATE_MIN = 10;
export const LATE_DAYS = 7;

/** What Catch up lists: late tasks, never a safety check. */
export const catchUpTasks = (tasks: TaskView[]): TaskView[] =>
  tasks.filter((t) => t.late_days > 0 && !isSafetyCheck(t.kind));

/** Away right now, by the app's time zone. */
export function useAwayNow(enabled = true): boolean {
  const s = useSettings(enabled).data;
  return !!s && isAway(s.away, todayIn(s.timezone));
}

/** "Mon 11 Jan". */
export const shortDay = (day: string): string => describeDay(day, day).side;
