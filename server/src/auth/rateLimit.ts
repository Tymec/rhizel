export type LimitCheck = { allowed: true } | { allowed: false; retryAfterSec: number };

export type LoginLimiter = {
  check(ip: string): LimitCheck;
  recordFailure(ip: string): void;
  recordSuccess(ip: string): void;
};

type Entry = { fails: number; lastFail: number };

/**
 * Slows down password guessing (04 §8). Each client gets `freeTries` failures at full speed; after that
 * the next try waits `baseDelayMs * 2^(fails - freeTries)`, capped at `maxDelayMs`. A global window
 * across all clients stops guessing spread over many LAN addresses.
 */
export function createLoginLimiter(
  opts: {
    now?: () => number;
    freeTries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    globalMax?: number;
    globalWindowMs?: number;
  } = {},
): LoginLimiter {
  const now = opts.now ?? Date.now;
  const freeTries = opts.freeTries ?? 5;
  const baseDelayMs = opts.baseDelayMs ?? 2000;
  const maxDelayMs = opts.maxDelayMs ?? 15 * 60_000;
  const globalMax = opts.globalMax ?? 60;
  const globalWindowMs = opts.globalWindowMs ?? 5 * 60_000;

  const clients = new Map<string, Entry>();
  let recent: number[] = []; // times of failures inside the global window

  const delayFor = (fails: number) =>
    fails < freeTries ? 0 : Math.min(maxDelayMs, baseDelayMs * 2 ** (fails - freeTries));

  const prune = (t: number) => {
    recent = recent.filter((at) => at > t - globalWindowMs);
    if (clients.size <= 500) return;
    for (const [ip, e] of clients) if (t - e.lastFail > maxDelayMs) clients.delete(ip);
  };

  return {
    check(ip) {
      const t = now();
      prune(t);
      if (recent.length >= globalMax) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((recent[0]! + globalWindowMs - t) / 1000)) };
      }
      const e = clients.get(ip);
      if (!e) return { allowed: true };
      const waitUntil = e.lastFail + delayFor(e.fails);
      if (t >= waitUntil) return { allowed: true };
      return { allowed: false, retryAfterSec: Math.ceil((waitUntil - t) / 1000) };
    },
    recordFailure(ip) {
      const t = now();
      const e = clients.get(ip);
      clients.set(ip, { fails: (e?.fails ?? 0) + 1, lastFail: t });
      recent.push(t);
    },
    recordSuccess(ip) {
      clients.delete(ip);
    },
  };
}
