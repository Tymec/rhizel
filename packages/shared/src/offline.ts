/** The offline queue (design: offline queue). */

/** Header carrying a queued write's one-time key; the server answers a repeat with the first answer. */
export const IDEMPOTENCY_HEADER = "idempotency-key";

/** The only writes that may wait in the queue; everything else needs a connection. */
const QUEUED: [string, RegExp][] = [
  ["POST", /^\/api\/maintenance$/],
  ["POST", /^\/api\/readings$/],
  ["POST", /^\/api\/tasks\/[^/]+\/(done|snooze|skip)$/],
  ["POST", /^\/api\/plants\/[^/]+\/journal$/],
  ["POST", /^\/api\/seed-batches\/[^/]+\/journal$/],
  ["POST", /^\/api\/photos$/],
  ["POST", /^\/api\/env-readings$/],
];
export const isQueuedRoute = (method: string, path: string): boolean =>
  QUEUED.some(([m, re]) => m === method && re.test(path));
