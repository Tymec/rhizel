export type LimitCheck = { allowed: true } | { allowed: false; retryAfterSec: number };

export type LoginLimiter = {
  /** An allowed try holds a slot until recordFailure, recordSuccess or release settles it. */
  check(ip: string): LimitCheck;
  recordFailure(ip: string): void;
  recordSuccess(ip: string): void;
  /** The try ended without an answer (an error): give its slot back. */
  release(ip: string): void;
};

/** `pending`: allowed tries still being checked, counted as failures until they settle. */
type Entry = { fails: number; lastFail: number; pending: number };

/**
 * Slows down password guessing (04 §8). Each client gets `freeTries` failures at full speed; after that
 * the next try waits `baseDelayMs * 2^(fails - freeTries)`, capped at `maxDelayMs`. A global window
 * across all clients stops guessing spread over many LAN addresses. Tries still running count as failures,
 * so a burst sent at once can't all pass before the first one fails.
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
  let pendingAll = 0;

  const delayFor = (fails: number) =>
    fails < freeTries ? 0 : Math.min(maxDelayMs, baseDelayMs * 2 ** (fails - freeTries));

  const prune = (t: number) => {
    recent = recent.filter((at) => at > t - globalWindowMs);
    if (clients.size <= 500) return;
    for (const [ip, e] of clients) if (e.pending === 0 && t - e.lastFail > maxDelayMs) clients.delete(ip);
  };
  const settle = (ip: string): Entry => {
    const e = clients.get(ip) ?? { fails: 0, lastFail: 0, pending: 0 };
    if (e.pending > 0) {
      e.pending--;
      pendingAll--;
    }
    return e;
  };

  return {
    check(ip) {
      const t = now();
      prune(t);
      if (recent.length + pendingAll >= globalMax) {
        const oldest = recent[0] ?? t;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + globalWindowMs - t) / 1000)) };
      }
      const e = clients.get(ip) ?? { fails: 0, lastFail: 0, pending: 0 };
      // Past the free tries, one try at a time: the next waits for this one's answer.
      if (e.pending > 0 && e.fails + e.pending >= freeTries)
        return { allowed: false, retryAfterSec: Math.ceil(baseDelayMs / 1000) };
      const waitUntil = e.lastFail + delayFor(e.fails);
      if (e.fails > 0 && t < waitUntil) return { allowed: false, retryAfterSec: Math.ceil((waitUntil - t) / 1000) };
      e.pending++;
      pendingAll++;
      clients.set(ip, e);
      return { allowed: true };
    },
    recordFailure(ip) {
      const t = now();
      const e = settle(ip);
      e.fails++;
      e.lastFail = t;
      clients.set(ip, e);
      recent.push(t);
    },
    recordSuccess(ip) {
      settle(ip);
      // Other tries from this client may still be running; their slots stay until they settle.
      const e = clients.get(ip);
      if (e) {
        e.fails = 0;
        e.lastFail = 0;
        if (e.pending === 0) clients.delete(ip);
      }
    },
    release(ip) {
      const e = settle(ip);
      if (e.pending === 0 && e.fails === 0) clients.delete(ip);
    },
  };
}
