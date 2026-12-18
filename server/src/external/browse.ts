import {
  EXT_BROWSE_TOPICS_MAX,
  EXT_BROWSE_VALUES_MAX,
  EXT_PAYLOAD_MAX_BYTES,
  type ExtBrowseTopicView,
  type ExtBrowseView,
  listExtLeaves,
  parseExtPayload,
  validateExtTopic,
} from "@rhizel/shared";
import { eq, inArray } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { extDevice, extLogin } from "../db/schema.js";
import { HttpError, NotFoundError } from "../errors.js";
import type { ExternalIngest } from "./ingest.js";
import { PEEK_MESSAGES, ready } from "./peek.js";

/**
 * The topic browser (MQ): listens under a login's prefixes (or one prefix) for up to `wait_s` on a connection of
 * its own and lists the topics heard with their newest message's values, so the grower picks a topic instead of
 * typing it. Bounded and in memory only: one browse at a time, at most 200 topics per prefix, the newest message
 * per topic (none kept over 16 KiB). It stores nothing and creates nothing; topics a device may not read
 * (`$…`, `rhizel/…`) are never listed.
 */

export const BROWSE_MESSAGES = {
  busy: "Rhizel is already listening for topics. Wait for it to finish.",
  noLogin: "No such device login",
};

type Heard = { prefix: string; payload: Buffer | null; size: number; at: Date; retained: boolean };

const browsing = new WeakSet<ExternalIngest>();

/** `topic` is `prefix` itself or under it. */
const under = (topic: string, prefix: string) => topic === prefix || topic.startsWith(`${prefix}/`);

function topicView(topic: string, h: Heard): Omit<ExtBrowseTopicView, "device_id" | "device_name"> {
  const base = { topic, last_at: h.at.toISOString(), retained: h.retained, size: h.size };
  if (!h.payload) return { ...base, json: false, values: [] };
  const { doc, bad } = parseExtPayload(h.payload.toString("utf8"));
  const json = !bad && typeof doc !== "string";
  return { ...base, json, values: bad ? [] : listExtLeaves(doc, { max: EXT_BROWSE_VALUES_MAX }) };
}

export async function browse(
  db: Executor,
  ingestOrNull: ExternalIngest | null,
  input: { login_id?: string; prefix?: string; wait_s: number },
): Promise<ExtBrowseView> {
  const ingest = ready(ingestOrNull);
  let prefixes: string[];
  if (input.login_id) {
    const [l] = await db.select({ prefixes: extLogin.prefixes }).from(extLogin).where(eq(extLogin.id, input.login_id));
    if (!l) throw new NotFoundError(BROWSE_MESSAGES.noLogin);
    prefixes = l.prefixes;
  } else prefixes = [input.prefix!];
  if (browsing.has(ingest)) throw new HttpError(429, "rate_limited", BROWSE_MESSAGES.busy);
  browsing.add(ingest);
  const heard = new Map<string, Heard>();
  const counts = new Map<string, number>();
  let truncated = false;
  try {
    let client: Awaited<ReturnType<ExternalIngest["aside"]>>;
    try {
      client = await ingest.aside("browse");
    } catch {
      throw new HttpError(503, "unavailable", PEEK_MESSAGES.down);
    }
    try {
      client.on("message", (topic, payload, packet) => {
        if (validateExtTopic(topic) !== null) return;
        // Overlapping prefixes: the longest one holding it counts it.
        const prefix = prefixes.filter((p) => under(topic, p)).sort((a, b) => b.length - a.length)[0];
        if (!prefix) return;
        if (!heard.has(topic)) {
          const n = counts.get(prefix) ?? 0;
          if (n >= EXT_BROWSE_TOPICS_MAX) {
            truncated = true;
            return;
          }
          counts.set(prefix, n + 1);
        }
        heard.set(topic, {
          prefix,
          payload: payload.length <= EXT_PAYLOAD_MAX_BYTES ? payload : null,
          size: payload.length,
          at: clockNow(),
          retained: packet.retain,
        });
      });
      await client.subscribeAsync(
        prefixes.map((p) => `${p}/#`),
        { qos: 0 },
      );
      await new Promise((r) => setTimeout(r, input.wait_s * 1000));
    } finally {
      client.removeAllListeners("message");
      await client.endAsync(true).catch(() => {});
    }
  } finally {
    browsing.delete(ingest);
  }

  const topics = [...heard.keys()].sort();
  const devices = topics.length
    ? await db
        .select({ id: extDevice.id, name: extDevice.name, topic: extDevice.topic })
        .from(extDevice)
        .where(inArray(extDevice.topic, topics))
    : [];
  const byTopic = new Map(devices.map((d) => [d.topic, d]));
  return {
    prefixes,
    topics: topics.map((t) => {
      const d = byTopic.get(t);
      return { ...topicView(t, heard.get(t)!), device_id: d?.id ?? null, device_name: d?.name ?? null };
    }),
    truncated,
  };
}
