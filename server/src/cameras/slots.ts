import { addDays, inQuietHours, localClock, parseLocalTime } from "@rhizel/shared";

/** Local times pictures are taken in, `to` left out; may run past midnight. */
export type Hours = { from: string; to: string };
/** One picture's place in a day: due at `at`, and the only one between `from` and `until` (left out). */
export type Slot = { at: Date; from: Date; until: Date };

const MIN_MS = 60_000;
/** How long after its time a picture can still be taken; more for the ones far apart, so a short outage loses none. */
const DUE_MS = 20 * MIN_MS;
const dueMs = (everyMin: number) => Math.max(DUE_MS, Math.min((everyMin * MIN_MS) / 3, 120 * MIN_MS));

/** Local time decides, so the hours follow the clock change with the light's timer. */
export const inHours = (at: Date, tz: string, hours: Hours[]) => {
  const { time } = localClock(at, tz);
  return hours.some((h) => inQuietHours(time, h));
};

const localTime = (date: string, time: string, tz: string) => parseLocalTime(`${date}T${time}`, tz)!;
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const clockOf = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/**
 * For hours that hold none of a day's steps: the time in them nearest noon. At the end of a light's hours it is
 * DUE_MS before it goes off, so there is time to take it.
 */
function nearestNoon(date: string, tz: string, hours: Hours[]): Date | null {
  const times = hours.flatMap(({ from, to }) => {
    const long = (minutes(to) - minutes(from) + 1440) % 1440 || 1440;
    return [minutes(from), (minutes(from) + Math.max(0, long - DUE_MS / MIN_MS)) % 1440];
  });
  times.sort((a, b) => Math.abs(a - 720) - Math.abs(b - 720) || a - b);
  for (const t of times) {
    const at = localTime(date, clockOf(t), tz);
    if (localClock(at, tz).date === date && inHours(at, tz, hours)) return at;
  }
  return null;
}

/** `on` says whether a slot's time is in the hours: asked only of the slots that matter, a day can have 144. */
type Day = { slots: Slot[]; on: (s: Slot) => boolean };

/**
 * The pictures of a local day, in order: every `everyMin` minutes counted from 12:00, so once a day is the one at
 * noon. Together the slots cover the whole day, whatever the interval was before: one picture in each.
 * Without a step in `hours` a day still gets one picture, except when pictures are an hour apart or less.
 */
function slotsOf(date: string, tz: string, everyMin: number, hours: Hours[]): Day {
  const start = localTime(date, "00:00", tz).getTime();
  const end = localTime(addDays(date, 1), "00:00", tz).getTime();
  const noon = localTime(date, "12:00", tz).getTime();
  const step = everyMin * MIN_MS;
  const times: number[] = [];
  for (let t = noon - Math.floor((noon - start) / step) * step; t < end; t += step) times.push(t);
  const slots = times.map((t, i) => ({
    at: new Date(t),
    from: new Date(i ? t : start),
    until: new Date(times[i + 1] ?? end),
  }));
  const on = (s: Slot) => inHours(s.at, tz, hours);
  if (everyMin <= 60 || slots.some(on)) return { slots, on };
  const at = nearestNoon(date, tz, hours);
  return { slots: at ? [{ at, from: new Date(start), until: new Date(end) }] : [], on: () => true };
}

const closes = (s: Slot, everyMin: number) => Math.min(s.at.getTime() + dueMs(everyMin), s.until.getTime());

/** The slot whose picture can be taken now. */
export function dueSlot(now: Date, tz: string, everyMin: number, hours: Hours[]): Slot | null {
  if (!inHours(now, tz, hours)) return null;
  const { date } = localClock(now, tz);
  const { slots, on } = slotsOf(date, tz, everyMin, hours);
  return slots.find((s) => now >= s.at && now.getTime() < closes(s, everyMin) && on(s)) ?? null;
}

/** When the next picture is due: a slot still open now, else the first one to come. `last`: the newest one's time. */
export function nextSlot(now: Date, tz: string, everyMin: number, hours: Hours[], last: Date | null): Date | null {
  const { date } = localClock(now, tz);
  // Two days on, for a time the clock change skips. None at all: the light is never on at one of the steps.
  for (let i = 0; i <= 2; i++) {
    const { slots, on } = slotsOf(addDays(date, i), tz, everyMin, hours);
    for (const s of slots) {
      if (now.getTime() >= closes(s, everyMin) || (last && last >= s.from)) continue;
      if (!on(s) || (now >= s.at && !inHours(now, tz, hours))) continue;
      return s.at;
    }
  }
  return null;
}
