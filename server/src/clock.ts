/**
 * The app's clock. Everything that decides by the time of day or the date (care tasks, alerts, the digest,
 * backups, timestamps that default to now) asks it instead of `new Date()`. It is the real clock unless the
 * development clock is on (RHIZEL_DEV_CLOCK=1, dev/clock.ts), which tests and development move forward by hand.
 * Timers, request timeouts, caches and file ages stay on real time.
 */
export interface Clock {
  now(): Date;
}

export const realClock: Clock = { now: () => new Date() };

let current: Clock = realClock;

/** The app's current time. */
export const clockNow = (): Date => current.now();
/** The app's current time in milliseconds since the epoch. */
export const clockMs = (): number => current.now().getTime();
/** True while a clock other than the real one is in use (the development clock). */
export const clockIsVirtual = (): boolean => current !== realClock;

/** Puts `clock` in use for the whole process; returns a function that puts the previous one back. */
export function useClock(clock: Clock): () => void {
  const previous = current;
  current = clock;
  return () => {
    current = previous;
  };
}
