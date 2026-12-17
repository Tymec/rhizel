import { clockNow } from "../clock.js";

/**
 * UTC offset in minutes at `d` (e.g. +60 for CET), read with an `offsets(tz)` formatter. Making a formatter is far
 * slower than using one, and a year's walk reads thousands of offsets: one formatter per walk.
 */
function offsetMin(fmt: Intl.DateTimeFormat, d: Date): number {
  const name = fmt.formatToParts(d).find((p) => p.type === "timeZoneName")!.value; // "GMT", "GMT+01:00", "GMT-03:00"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

const offsets = (tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" });

/** A letters-only abbreviation (EST, GMT) when the runtime has one, else the numeric `<+01>` form POSIX allows. */
function zoneName(tz: string, d: Date, off: number): string {
  const short = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
    .formatToParts(d)
    .find((p) => p.type === "timeZoneName")!.value;
  if (/^[A-Za-z]{3,5}$/.test(short)) return short;
  const a = Math.abs(off);
  const hm = `${String(Math.floor(a / 60)).padStart(2, "0")}${a % 60 ? String(a % 60).padStart(2, "0") : ""}`;
  return `<${off < 0 ? "-" : "+"}${hm}>`;
}

/** POSIX offsets are west-positive: CET (UTC+1) is -1. */
function posixOffset(off: number): string {
  const a = Math.abs(off);
  const s = `${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, "0")}` : ""}`;
  return off > 0 ? `-${s}` : s;
}

/** First instant at or after `from` (within an hour) where the offset differs from `from`'s. */
function transitionIn(fmt: Intl.DateTimeFormat, from: number): number {
  let lo = from;
  let hi = from + 3_600_000;
  const before = offsetMin(fmt, new Date(lo));
  while (hi - lo > 60_000) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (offsetMin(fmt, new Date(mid)) === before) lo = mid;
    else hi = mid;
  }
  return hi;
}

/** `Mm.w.d[/time]` for a transition, in the local wall time before it (what POSIX rules use). */
function rule(instant: number, offBefore: number): string {
  const local = new Date(instant + offBefore * 60_000); // read with UTC getters = local wall time
  const day = local.getUTCDate();
  const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
  const week = day + 7 > daysInMonth ? 5 : Math.ceil(day / 7);
  const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
  const time =
    mins === 120 ? "" : `/${Math.floor(mins / 60)}${mins % 60 ? `:${String(mins % 60).padStart(2, "0")}` : ""}`;
  return `M${local.getUTCMonth() + 1}.${week}.${local.getUTCDay()}${time}`;
}

/** Working a zone out walks the whole year, and every node's config asks for it: once per zone and year. */
const known = new Map<string, string>();

/**
 * The POSIX TZ string a node needs (03 config `tz`, FW-TIME-01) for an IANA zone, from the year's transitions:
 * `Europe/Warsaw` → `<+01>-1<+02>,M3.5.0,M10.5.0/3`. Zones whose rules change between years get this year's.
 */
export function posixTz(iana: string, year = clockNow().getUTCFullYear()): string {
  const key = `${iana} ${year}`;
  const cached = known.get(key);
  if (cached !== undefined) return cached;
  const posix = workOut(iana, year);
  known.set(key, posix);
  return posix;
}

function workOut(iana: string, year: number): string {
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  const fmt = offsets(iana);
  const changes: number[] = [];
  let prev = offsetMin(fmt, new Date(start));
  for (let t = start; t < end; t += 3_600_000) {
    const now = offsetMin(fmt, new Date(t + 3_600_000));
    if (now !== prev) changes.push(transitionIn(fmt, t));
    prev = now;
  }
  const jan = offsetMin(fmt, new Date(start));
  if (changes.length < 2) return `${zoneName(iana, new Date(start), jan)}${posixOffset(jan)}`;

  const offs = changes.map((c) => offsetMin(fmt, new Date(c)));
  const std = Math.min(jan, ...offs);
  const dst = Math.max(jan, ...offs);
  const intoDst = changes.find((c) => offsetMin(fmt, new Date(c)) === dst)!;
  const outOfDst = changes.find((c) => offsetMin(fmt, new Date(c)) === std)!;
  const stdAt = new Date(outOfDst + 3_600_000);
  const dstAt = new Date(intoDst + 3_600_000);
  const dstOff = dst - std === 60 ? "" : posixOffset(dst);
  return (
    `${zoneName(iana, stdAt, std)}${posixOffset(std)}${zoneName(iana, dstAt, dst)}${dstOff},` +
    `${rule(intoDst, std)},${rule(outOfDst, dst)}`
  );
}
