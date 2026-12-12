/** What a device draws, from its state. Records only: nothing here feeds safety (spec 06, 07). */
type Power = {
  power: string;
  watts: number | null;
  level: number | null;
  levelMax: number | null;
  measuredWatts: number | null;
  measuredLevel: number | null;
};

/**
 * The watts the estimate uses: measured watts (scaled by level / measured level when both are known), else watts
 * (full power) times level / level max, else watts. Never rounds. Null when there is nothing to go on or the power
 * isn't `fixed`.
 */
export function usedWatts(e: Power): number | null {
  if (e.power !== "fixed") return null;
  if (e.measuredWatts != null) {
    if (e.level != null && e.measuredLevel != null) return (e.measuredWatts * e.level) / e.measuredLevel;
    return e.measuredWatts;
  }
  if (e.watts == null) return null;
  if (e.level != null && e.levelMax != null) return (e.watts * e.level) / e.levelMax;
  return e.watts;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};
/** Hours between two HH:MM times, across midnight (06:00 to 22:00 is 16). */
export function scheduleHours(onAt: string, offAt: string): number {
  const d = (minutes(offAt) - minutes(onAt) + 1440) % 1440;
  return d / 60;
}

/** Postgres gives `time` as HH:MM:SS; the API speaks HH:MM. */
export const hhmm = (t: string | null): string | null => (t ? t.slice(0, 5) : null);

export type GearState = {
  level: number | null;
  levelMax: number | null;
  onAt: string | null;
  offAt: string | null;
  setpointC: number | null;
  measuredWatts: number | null;
  measuredLevel: number | null;
};
