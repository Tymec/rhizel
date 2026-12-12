/**
 * The watts the estimate uses at a level: measured watts (scaled by level over the level it was measured at), else
 * full-power watts times level over its maximum, else watts. Display only: a copy of the server's sum, so the sheet
 * can say "about 62 W at 30 %" while typing. Pinned to the same table by a test.
 */
export function usedWattsPreview(e: {
  watts: number | null;
  level: number | null;
  levelMax: number | null;
  measuredWatts: number | null;
  measuredLevel: number | null;
}): number | null {
  if (e.measuredWatts != null) {
    return e.level != null && e.measuredLevel != null ? (e.measuredWatts * e.level) / e.measuredLevel : e.measuredWatts;
  }
  if (e.watts == null) return null;
  return e.level != null && e.levelMax != null ? (e.watts * e.level) / e.levelMax : e.watts;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};
/** Hours between two HH:MM times, across midnight (06:00 to 22:00 is 16). Display only, like the server's. */
export const scheduleHours = (onAt: string, offAt: string): number =>
  ((minutes(offAt) - minutes(onAt) + 1440) % 1440) / 60;
