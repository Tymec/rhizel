export type HeldValue = {
  mappingId: string;
  deviceId: string;
  targetType: string;
  targetId: string;
  metric: string;
  value: number;
  /** When the server received it. */
  at: Date;
};

type State = {
  held: HeldValue | null;
  timer: NodeJS.Timeout | null;
  due: number;
  lastAt: number;
  lastValue: number | null;
};

export type ThrottleOptions = { holdMs?: number; changeMs?: number; now?: () => number };

/**
 * Per reading, how often a value is stored (design: Ingest 9). A value opens a window of 10 s; one arriving inside
 * it replaces the held one, which is stored when the window closes (so two values 3 s apart store one row, the later).
 * An on/off value that differs from the last one stored is stored at once, at most once a second (held to the
 * second otherwise); the same on/off value again waits like a number.
 */
export class ExtThrottle {
  private readonly state = new Map<string, State>();
  private readonly holdMs: number;
  private readonly changeMs: number;
  private readonly now: () => number;

  constructor(
    private readonly emit: (v: HeldValue) => void,
    opts: ThrottleOptions = {},
  ) {
    this.holdMs = opts.holdMs ?? 10_000;
    this.changeMs = opts.changeMs ?? 1_000;
    this.now = opts.now ?? Date.now;
  }

  push(v: HeldValue): void {
    const t = this.now();
    let s = this.state.get(v.mappingId);
    if (!s) {
      s = { held: null, timer: null, due: 0, lastAt: Number.NEGATIVE_INFINITY, lastValue: null };
      this.state.set(v.mappingId, s);
    }
    s.held = v;
    const changed = v.metric === "on" && v.value !== s.lastValue;
    if (changed) {
      const due = s.lastAt + this.changeMs;
      if (t >= due) {
        this.release(v.mappingId, s);
        return;
      }
      if (!s.timer || due < s.due) this.schedule(v.mappingId, s, due, t);
      return;
    }
    if (!s.timer) this.schedule(v.mappingId, s, t + this.holdMs, t);
  }

  /** Stores everything held now (shutdown, tests). */
  flush(): void {
    for (const [id, s] of this.state) this.release(id, s);
  }

  stop(): void {
    this.flush();
    this.state.clear();
  }

  private schedule(id: string, s: State, due: number, t: number): void {
    if (s.timer) clearTimeout(s.timer);
    s.due = due;
    s.timer = setTimeout(() => this.release(id, s), Math.max(0, due - t));
    s.timer.unref?.();
  }

  private release(id: string, s: State): void {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    const v = s.held;
    s.held = null;
    if (!v) return;
    s.lastAt = this.now();
    s.lastValue = v.value;
    if (this.state.get(id) !== s) return;
    this.emit(v);
  }
}
