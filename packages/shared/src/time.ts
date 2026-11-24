// ------------------------------------------------------------------------------- calendar days ("YYYY-MM-DD")

const DAY = 86_400_000;
const toUtc = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** "YYYY-MM-DD" plus n days. */
export const addDays = (d: string, n: number) => new Date(toUtc(d) + n * DAY).toISOString().slice(0, 10);
/** Whole days from a to b ("YYYY-MM-DD"). */
export const daysBetween = (a: string, b: string) => Math.round((toUtc(b) - toUtc(a)) / DAY);

/** Today in a timezone as "YYYY-MM-DD"; the runtime's own zone when none is given or it's unknown. */
export function todayIn(timeZone?: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA").format(now);
  }
}

// ------------------------------------------------------------------------------- wall-clock times

const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** The zone's offset from UTC (ms) at an instant. */
function offsetAt(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return wall - Math.floor(at / 1000) * 1000;
}

const HALF_DAY_MS = 12 * 3_600_000;

/**
 * An instant from either a full ISO time with an offset ("…Z", "…+02:00"), passed through, or a wall-clock
 * "YYYY-MM-DDTHH:mm[:ss]" read in `timeZone`. Null for anything else or an impossible date. Around a DST change,
 * a skipped time moves forward by the gap and a repeated time is the earlier of the two.
 */
export function parseLocalTime(input: string, timeZone: string): Date | null {
  if (WITH_OFFSET.test(input)) {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = WALL.exec(input);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(asUtc);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  try {
    // The offsets in force half a day before and after (no zone changes twice in a day). A candidate is real
    // when the zone's offset at that instant is the one it was made with. Same rule everywhere: a time a DST
    // change repeats is the earlier one; a time it skips moves forward by the gap (the "before" reading).
    const before = asUtc - offsetAt(timeZone, asUtc - HALF_DAY_MS);
    const after = asUtc - offsetAt(timeZone, asUtc + HALF_DAY_MS);
    const real = [before, after].filter((t) => asUtc - offsetAt(timeZone, t) === t);
    return new Date(real.length > 0 ? Math.min(...real) : before);
  } catch {
    return null; // unknown zone
  }
}

/** The wall clock in a zone as "YYYY-MM-DDTHH:mm". */
export function nowIn(timeZone: string, now = new Date()): string {
  const local = new Date(now.getTime() + offsetAt(timeZone, now.getTime()));
  return local.toISOString().slice(0, 16);
}

// ------------------------------------------------------------------------------- relative wording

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
