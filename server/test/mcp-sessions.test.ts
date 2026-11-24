import { afterEach, describe, expect, it } from "vitest";
import { createSessionStore, type SessionStore } from "../src/mcp/sessions.js";

let clock = 0;
let store: SessionStore;
afterEach(() => store?.closeAll());

const fake = (keyId = "k") => {
  const closed = { transport: false, server: false };
  const s = {
    keyId,
    transport: {
      close: async () => {
        closed.transport = true;
      },
    },
    server: {
      close: async () => {
        closed.server = true;
      },
    },
  } as unknown as Parameters<SessionStore["add"]>[1];
  return { s, closed };
};

describe("MCP session store", () => {
  it("at the cap, the least recently used session goes", () => {
    clock = 0;
    store = createSessionStore({ max: 2, now: () => clock });
    const a = fake();
    store.add("A", a.s);
    clock = 1;
    store.add("B", fake().s);
    clock = 2;
    expect(store.get("A", "k")).toBeDefined(); // A is busy, B sits idle
    clock = 3;
    store.add("C", fake().s);
    expect(store.get("A", "k")).toBeDefined();
    expect(store.get("B", "k")).toBeUndefined();
    expect(store.get("C", "k")).toBeDefined();
    expect(a.closed.transport).toBe(false);
  });

  it("a session holding an open stream isn't swept; the TTL counts from when the stream closes", () => {
    clock = 0;
    const ttl = 30 * 60_000;
    store = createSessionStore({ ttlMs: ttl, now: () => clock });
    store.add("A", fake().s);
    store.add("B", fake().s);
    const release = store.hold("A");
    clock = ttl + 1;
    expect(store.get("B", "k")).toBeUndefined(); // idle: swept
    expect(store.get("A", "k")).toBeDefined(); // streaming: kept
    clock = 2 * ttl;
    release();
    clock = 2 * ttl + ttl - 1;
    expect(store.size()).toBe(1);
    clock = 2 * ttl + ttl + 1;
    expect(store.get("A", "k")).toBeUndefined();
    release(); // twice is harmless
  });
});
