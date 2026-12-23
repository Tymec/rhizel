import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { followPage, LiveConnection, liveFallback, RETRY_MS } from "../src/api/liveEvents";

/** A stand-in for the browser's EventSource that the test drives. */
class FakeSource {
  static last: FakeSource | null = null;
  static made = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeSource.last = this;
    FakeSource.made++;
  }
  close() {
    this.closed = true;
  }
  send(data: object) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

afterEach(() => {
  vi.useRealTimers();
  FakeSource.last = null;
  FakeSource.made = 0;
});

const setup = () => {
  vi.useFakeTimers();
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  const live = new LiveConnection(qc, FakeSource as unknown as typeof EventSource);
  live.start();
  return { qc, spy, live, src: () => FakeSource.last! };
};
const keys = (spy: { mock: { calls: unknown[][] } }): string[] =>
  spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));

describe("live events", () => {
  it("a burst of values refreshes a system's readings once a second", () => {
    const { spy, src, live } = setup();
    src().onopen?.();
    for (const value of [6.1, 6.2, 6.3])
      src().send({ type: "sample", node_id: "n", entity_id: "ph", system_ids: ["s1"], value, quality: "ok", t: 1 });
    vi.advanceTimersByTime(1100);
    expect(keys(spy).filter((k) => k === JSON.stringify(["care", "latest", "system", "s1"]))).toHaveLength(1);
    expect(keys(spy)).toContain(JSON.stringify(["nodes"]));
    live.stop();
  });

  it("alerts, tasks and node changes refresh what shows them", () => {
    const { spy, src, live } = setup();
    src().onopen?.();
    src().send({ type: "alert", id: "a", change: "opened", system_ids: ["s1"] });
    src().send({ type: "task", id: "t", change: "opened", system_id: "s1" });
    src().send({ type: "node", node_id: "n", conn: "offline" });
    vi.advanceTimersByTime(1100);
    const k = keys(spy);
    expect(k).toContain(JSON.stringify(["alerts"]));
    expect(k).toContain(JSON.stringify(["tasks"]));
    expect(k).toContain(JSON.stringify(["nodes"]));
    live.stop();
  });

  it("falls back to polling while down and reconnects with backoff", () => {
    const { src, live } = setup();
    expect(liveFallback()).toBe(5000);
    src().onopen?.();
    expect(liveFallback()).toBe(false);
    src().onerror?.();
    expect(src().closed).toBe(true);
    expect(liveFallback()).toBe(5000);
    expect(FakeSource.made).toBe(1);
    vi.advanceTimersByTime(RETRY_MS[0]!);
    expect(FakeSource.made).toBe(2);
    src().onerror?.();
    vi.advanceTimersByTime(RETRY_MS[0]!);
    expect(FakeSource.made).toBe(2);
    vi.advanceTimersByTime(RETRY_MS[1]! - RETRY_MS[0]!);
    expect(FakeSource.made).toBe(3);
    src().onopen?.();
    src().onerror?.();
    vi.advanceTimersByTime(RETRY_MS[0]!);
    expect(FakeSource.made).toBe(4); // a good connection resets the backoff
    live.stop();
    expect(liveFallback()).toBe(5000);
  });

  it("values refresh only the 24 h charts, and the node list at most every 10 s", () => {
    const { qc, src, live } = setup();
    const keysSeen: string[] = [];
    qc.getQueryCache().subscribe(() => {});
    qc.setQueryData(["series", "system", "s1", "ph", "24h"], { points: [] });
    qc.setQueryData(["series", "system", "s1", "ph", "7d"], { points: [] });
    src().onopen?.();
    const inv = vi.spyOn(qc, "invalidateQueries").mockImplementation(async (f) => {
      for (const q of qc.getQueryCache().findAll(f)) keysSeen.push(JSON.stringify(q.queryKey));
    });
    for (let i = 0; i < 5; i++) {
      src().send({ type: "sample", node_id: "n", entity_id: "ph", system_ids: ["s1"], value: 6, quality: "ok", t: i });
      vi.advanceTimersByTime(1100);
    }
    expect(keysSeen).toContain(JSON.stringify(["series", "system", "s1", "ph", "24h"]));
    expect(keysSeen).not.toContain(JSON.stringify(["series", "system", "s1", "ph", "7d"]));
    const nodeCalls = inv.mock.calls.filter(
      (c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey) === '["nodes"]',
    );
    expect(nodeCalls).toHaveLength(1);
    live.stop();
  });

  it("still refreshes after a stop with a refresh waiting, and a start", () => {
    const { spy, src, live } = setup();
    src().send({ type: "task", id: "t", change: "opened", system_id: "s1" });
    live.stop();
    live.start();
    src().send({ type: "alert", id: "a", change: "opened", system_ids: [] });
    vi.advanceTimersByTime(1100);
    expect(keys(spy)).toContain(JSON.stringify(["alerts"]));
    live.stop();
  });

  it("a page the browser keeps for Back lets go of the stream, and catches up when shown again", () => {
    const { qc, spy, src, live } = setup();
    const unfollow = followPage(live, qc);
    const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    // A page's own first load also says pageshow: nothing to do.
    show(false);
    expect(FakeSource.made).toBe(1);
    expect(spy).not.toHaveBeenCalled();

    const first = src();
    window.dispatchEvent(new Event("pagehide"));
    expect(first.closed).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(FakeSource.made).toBe(1);

    show(true);
    expect(FakeSource.made).toBe(2);
    expect(spy).toHaveBeenCalledTimes(1);

    unfollow();
    window.dispatchEvent(new Event("pagehide"));
    expect(src().closed).toBe(false);
    live.stop();
  });
});
