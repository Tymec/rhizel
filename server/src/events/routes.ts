import type { LiveEvent } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { Executor } from "../db/client.js";
import { authenticateKey } from "../keys/service.js";
import type { BusEvent } from "./bus.js";

/** Heartbeat so proxies keep the stream open; samples at most once per sensor per interval (design §5). */
export const eventsTiming = { heartbeatMs: 25_000, coalesceMs: 1_000 };
const SYSTEMS_TTL_MS = 60_000;
/** A client that stops reading (a sleeping laptop) is let go past this much unsent data; it reconnects later. */
const MAX_BUFFERED = 1_000_000;

/** The systems a sensor's values show on now (cached a minute: attaching moves it at most that late). */
function systemsResolver(db: Executor) {
  const cache = new Map<string, { at: number; ids: string[] }>();
  return async (nodeId: string, entityId: string): Promise<string[]> => {
    const key = `${nodeId}:${entityId}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < SYSTEMS_TTL_MS) return hit.ids;
    const rows = (await db.execute(sql`
      SELECT DISTINCT s.id FROM binding b
      LEFT JOIN reservoir r ON b.target_type = 'reservoir' AND r.id = b.target_id
      JOIN system s ON s.id = CASE WHEN b.target_type = 'system' THEN b.target_id ELSE r.system_id END
        OR (b.target_type = 'reservoir' AND s.id IN (
          SELECT system_id FROM site WHERE reservoir_id = b.target_id AND status = 'active'))
      WHERE b.node_id = ${nodeId} AND b.entity_id = ${entityId} AND b.valid_to IS NULL`)) as unknown as {
      id: string;
    }[];
    const ids = rows.map((r) => r.id);
    cache.set(key, { at: Date.now(), ids });
    if (cache.size > 5000) cache.clear();
    return ids;
  };
}

/**
 * GET /api/events (M5a design §5): one server-sent event stream per open app. Ids plus the value, never whole
 * objects; the app refetches or patches what it shows. The app falls back to polling while it's down.
 */
export const eventsRoutes: FastifyPluginAsync = async (app) => {
  const systemsOf = systemsResolver(app.db);
  const open = new Set<() => void>();
  /** Open streams that run on a session cookie; a new password ends those it logged out at once. */
  const bySession = new Map<() => void, FastifyRequest["session"]>();
  app.auth.onChange(() => {
    for (const [end, session] of [...bySession]) if (!app.auth.valid(session)) end();
  });
  // Open streams would hold a shutdown forever: end them first.
  app.addHook("preClose", async () => {
    for (const end of [...open]) end();
  });
  app.get("/api/events", async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write("retry: 3000\n\n");
    const send = (e: LiveEvent) => {
      if (res.writableEnded) return;
      if (res.writableLength > MAX_BUFFERED) return done();
      res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    const pending = new Map<string, BusEvent & { type: "sample" }>();
    const flush = async () => {
      const batch = [...pending.values()];
      pending.clear();
      for (const { row } of batch) {
        send({
          type: "sample",
          node_id: row.nodeId,
          entity_id: row.entityId,
          system_ids: await systemsOf(row.nodeId, row.entityId).catch(() => []),
          value: row.value ?? null,
          quality: row.quality ?? "ok",
          t: new Date(row.time as Date).getTime(),
        });
      }
    };
    const tick = setInterval(() => void flush(), eventsTiming.coalesceMs);
    // A key-opened stream ends once its key is revoked (checked with every heartbeat). The app's own stream runs
    // on the session cookie, and stops when the app logs out or a new password logs it out.
    const byCookie = app.auth.valid(req.session);
    const token = byCookie ? null : /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const beat = setInterval(() => {
      if (res.writableEnded) return;
      if (token)
        void authenticateKey(app.db, token, "api")
          .then((k) => (k ? res.write(": ping\n\n") : done()))
          .catch(() => done());
      else res.write(": ping\n\n");
    }, eventsTiming.heartbeatMs);
    const off = app.bus.on((e) => {
      if (e.type === "sample") pending.set(`${e.row.nodeId}:${e.row.entityId}`, e);
      else if (e.type === "node") send({ type: "node", node_id: e.nodeId, conn: e.conn });
      else if (e.type === "live") send(e.event);
    });
    const done = () => {
      off();
      clearInterval(tick);
      clearInterval(beat);
      open.delete(done);
      bySession.delete(done);
      if (!res.writableEnded) res.end();
    };
    open.add(done);
    if (byCookie) bySession.set(done, req.session);
    // Logged out between the guard and here: neither a valid cookie nor a key.
    else if (!token) done();
    req.raw.on("close", done);
    res.on("close", done);
    res.on("error", done);
  });
};
