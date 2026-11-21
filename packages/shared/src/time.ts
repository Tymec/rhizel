const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Whole calendar days between two instants, in the runtime's local time zone. */
function dayDiff(then: Date, now: Date): number {
  const a = new Date(then.getFullYear(), then.getMonth(), then.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** "today", "yesterday", "3 d ago", then "9 Nov" (with the year when it isn't this year). */
export function relTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const d = dayDiff(then, now);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 7) return `${d} d ago`;
  const label = `${then.getDate()} ${MONTHS[then.getMonth()]}`;
  return then.getFullYear() === now.getFullYear() ? label : `${label} ${then.getFullYear()}`;
}

/** "2 d late", "due today", "due in 2 d". */
export function dueText(daysLeft: number): string {
  if (daysLeft < 0) return `${-daysLeft} d late`;
  if (daysLeft === 0) return "due today";
  return `due in ${daysLeft} d`;
}
