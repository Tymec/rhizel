/** A token bucket: `burst` at once, refilled at `perSec`. */
export class TokenBucket {
  private tokens: number;
  private at: number;

  constructor(
    private readonly burst: number,
    private readonly perSec: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = burst;
    this.at = now();
  }

  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.at) / 1000) * this.perSec);
    this.at = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export type ExtRateOptions = { burst?: number; perSec?: number; globalPerSec?: number; now?: () => number };

/**
 * How fast external devices may send: per device a bucket of 20 at once and 5 a second, all of them together 200 a
 * second. Past either, a message is dropped (and counted by the caller) before it is parsed.
 */
export class ExtRate {
  private readonly devices = new Map<string, TokenBucket>();
  private readonly global: TokenBucket;
  private readonly now: () => number;

  constructor(private readonly opts: ExtRateOptions = {}) {
    this.now = opts.now ?? Date.now;
    const g = opts.globalPerSec ?? 200;
    this.global = new TokenBucket(g, g, this.now);
  }

  /** "device": this device sends too fast; "global": all of them together do. */
  take(deviceId: string): "ok" | "device" | "global" {
    let b = this.devices.get(deviceId);
    if (!b) {
      b = new TokenBucket(this.opts.burst ?? 20, this.opts.perSec ?? 5, this.now);
      this.devices.set(deviceId, b);
    }
    if (!b.take()) return "device";
    return this.global.take() ? "ok" : "global";
  }

  /** Buckets of devices no longer listened to. */
  keepOnly(ids: Set<string>): void {
    for (const id of this.devices.keys()) if (!ids.has(id)) this.devices.delete(id);
  }
}
