import type { Level } from "@rhizel/shared";

type Entry = { warnSince: number | null; critSince: number | null; okSince: number | null; raw: Level; at: number };
const DAY_MS = 86_400_000;

/**
 * "Out since" clocks per condition (M5a design §1), in memory: a restart starts them again, which only delays an
 * alert. A level counts once it has been held without a break for the metric's time; one value back in range
 * starts the clock again; coming down a level is immediate (the hysteresis is already in `classify`).
 * Keys: "<scope type>:<scope id>:<metric>".
 */
export class Clocks {
  private entries = new Map<string, Entry>();

  feed(key: string, raw: Level, at: Date): void {
    const t = at.getTime();
    const e = this.entries.get(key) ?? { warnSince: null, critSince: null, okSince: null, raw: "ok", at: t };
    e.warnSince = raw === "ok" ? null : (e.warnSince ?? t);
    e.critSince = raw === "crit" ? (e.critSince ?? t) : null;
    e.okSince = raw === "ok" ? (e.okSince ?? t) : null;
    e.raw = raw;
    e.at = t;
    this.entries.set(key, e);
  }

  /** The highest level held for at least `outForMs` by `now`. */
  confirmed(key: string, now: Date, outForMs: number): Level {
    const e = this.entries.get(key);
    if (!e) return "ok";
    const held = (since: number | null) => since !== null && now.getTime() - since >= outForMs;
    if (held(e.critSince)) return "crit";
    return held(e.warnSince) ? "warn" : "ok";
  }

  /** How long it has been back in range without a break (0 while out, or never fed). */
  okFor(key: string, now: Date): number {
    const since = this.entries.get(key)?.okSince;
    return since == null ? 0 : now.getTime() - since;
  }

  /** What it was last fed: the raw level, since when it has been out (or the feed time when ok) and when. */
  last(key: string): { raw: Level; since: Date; at: Date } | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    return { raw: e.raw, since: new Date(e.warnSince ?? e.at), at: new Date(e.at) };
  }

  forget(key: string): void {
    this.entries.delete(key);
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  /** Drops conditions nothing was heard about for a day (a removed node, a retired system). */
  prune(now: Date): void {
    for (const [k, e] of this.entries) if (now.getTime() - e.at > DAY_MS) this.entries.delete(k);
  }
}
