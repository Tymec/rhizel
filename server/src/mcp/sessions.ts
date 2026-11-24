import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

export type McpSession = {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  keyId: string;
  seen: number;
  /** Open GET (SSE) streams: a client listening on one is alive even without new requests. */
  streams: number;
};

/**
 * Open MCP sessions, in memory: each belongs to the key that opened it, ends after `ttlMs` without a request or an
 * open stream, and the least recently used goes when there are `max`. A restart simply makes clients initialize
 * again. The Map's order is the order of last use.
 */
export function createSessionStore(opts: { ttlMs?: number; max?: number; now?: () => number } = {}) {
  const ttl = opts.ttlMs ?? 30 * 60_000;
  const max = opts.max ?? 50;
  const now = opts.now ?? Date.now;
  const sessions = new Map<string, McpSession>();

  const end = (id: string) => {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    void s.transport.close().catch(() => {});
    void s.server.close().catch(() => {});
  };
  const sweep = () => {
    for (const [id, s] of sessions) if (s.streams === 0 && now() - s.seen > ttl) end(id);
  };
  const timer = setInterval(sweep, 60_000);
  timer.unref();

  return {
    /** The live session for this id, if it belongs to `keyId`; touching it keeps it alive. */
    get(id: string, keyId: string): McpSession | undefined {
      sweep();
      const s = sessions.get(id);
      if (!s || s.keyId !== keyId) return undefined;
      s.seen = now();
      sessions.delete(id);
      sessions.set(id, s);
      return s;
    },
    add(id: string, s: Omit<McpSession, "seen" | "streams">) {
      sweep();
      while (sessions.size >= max) end(sessions.keys().next().value!);
      sessions.set(id, { ...s, seen: now(), streams: 0 });
    },
    /** A stream on this session opened; call the result once when it closes. */
    hold(id: string): () => void {
      const s = sessions.get(id);
      if (!s) return () => {};
      s.streams++;
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        s.streams--;
        s.seen = now();
      };
    },
    /** Forget a session its transport already closed. */
    forget(id: string) {
      sessions.delete(id);
    },
    size: () => sessions.size,
    countForKey: (keyId: string) => [...sessions.values()].filter((s) => s.keyId === keyId).length,
    /** A revoked key's sessions end now: open streams close, nothing more runs on them. */
    closeForKey(keyId: string) {
      for (const [id, s] of [...sessions]) if (s.keyId === keyId) end(id);
    },
    closeAll() {
      clearInterval(timer);
      for (const id of [...sessions.keys()]) end(id);
    },
  };
}
export type SessionStore = ReturnType<typeof createSessionStore>;
