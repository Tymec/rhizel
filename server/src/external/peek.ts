import {
  EXT_MESSAGES,
  EXT_METRIC_INFO,
  EXT_PAYLOAD_MAX_BYTES,
  type ExtMessageView,
  type ExtMetric,
  type ExtPeekView,
  type ExtPreviewView,
  evalExtPath,
  extValue,
  listExtLeaves,
  parseExtPath,
  parseExtPayload,
} from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { extDevice } from "../db/schema.js";
import { HttpError } from "../errors.js";
import type { ExternalIngest, LastMessage } from "./ingest.js";

/**
 * The test view (MQ): what a topic sends, before a device is saved. A peek listens on the external connection for
 * up to `wait_s`: a retained message comes at once, else the first live one. The topic was checked by the input
 * schema (never `$…`, `rhizel/…` or a wildcard), so a peek can't read the nodes' or the broker's own traffic.
 */

export const PEEK_MESSAGES = {
  off: "Rhizel has no MQTT broker set up (MQTT_URL)",
  down: "The broker isn't reachable right now. Try again in a moment.",
  busy: "Three topics are being tested already. Wait for one to finish.",
  noMessage: "Nothing has come on this topic yet",
};

export const PEEKS_MAX = 3;
const TEXT_MAX = 2048;
const peeking = new WeakMap<ExternalIngest, number>();

export function messageView(m: { payload: Buffer | string; at: Date | null; retained: boolean }): ExtMessageView {
  const text = typeof m.payload === "string" ? m.payload : m.payload.toString("utf8");
  const size = typeof m.payload === "string" ? Buffer.byteLength(m.payload) : m.payload.length;
  const { doc, bad } = parseExtPayload(text);
  const json = !bad && typeof doc !== "string";
  return {
    received_at: m.at ? m.at.toISOString() : null,
    retained: m.retained,
    size,
    text: text.length > TEXT_MAX ? text.slice(0, TEXT_MAX) : text,
    json,
    values: size > EXT_PAYLOAD_MAX_BYTES || bad ? [] : listExtLeaves(doc),
  };
}

export function ready(ingest: ExternalIngest | null): ExternalIngest {
  if (!ingest) throw new HttpError(503, "unavailable", PEEK_MESSAGES.off);
  if (!ingest.client.connected) throw new HttpError(503, "unavailable", PEEK_MESSAGES.down);
  return ingest;
}

/** The newest message a device's topic is known to have sent: since start, else the one stored with the device. */
async function known(db: Executor, ingest: ExternalIngest, topic: string): Promise<LastMessage | null> {
  const m = ingest.lastMessage(topic);
  if (m) return m;
  const [d] = await db
    .select({ p: extDevice.lastPayload, at: extDevice.lastAt })
    .from(extDevice)
    .where(eq(extDevice.topic, topic));
  return d?.p != null ? { payload: Buffer.from(d.p, "utf8"), at: d.at ?? new Date(0), retained: false } : null;
}

export async function peek(
  db: Executor,
  ingestOrNull: ExternalIngest | null,
  topic: string,
  waitS: number,
): Promise<ExtPeekView> {
  const ingest = ready(ingestOrNull);
  const n = peeking.get(ingest) ?? 0;
  if (n >= PEEKS_MAX) throw new HttpError(429, "rate_limited", PEEK_MESSAGES.busy);
  peeking.set(ingest, n + 1);
  try {
    // A device's topic is subscribed already: what it sent last answers at once.
    if (ingest.topics().includes(topic)) {
      const m = await known(db, ingest, topic);
      if (m) return { topic, message: messageView(m) };
    }
    const got = await new Promise<LastMessage | null>((resolve) => {
      let release: (() => Promise<void>) | null = null;
      let done = false;
      const finish = (m: LastMessage | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        ingest.client.off("message", onMessage);
        void release?.();
        resolve(m);
      };
      const onMessage = (t: string, payload: Buffer, packet: { retain: boolean }) => {
        if (t === topic) finish({ payload, at: clockNow(), retained: packet.retain });
      };
      // Listening before subscribing: the retained message comes right after the subscription.
      ingest.client.on("message", onMessage);
      const timer = setTimeout(() => finish(null), waitS * 1000);
      void ingest.hold(topic).then(
        (r) => {
          release = r;
          if (done) void r();
        },
        () => finish(null),
      );
    });
    return { topic, message: got ? messageView(got) : null };
  } finally {
    peeking.set(ingest, (peeking.get(ingest) ?? 1) - 1);
  }
}

/**
 * What a reading would take out of a message: the raw value at `path` and the value after scale, offset and the
 * metric's range. The message is the one given, or the newest known on the topic (no waiting).
 */
export async function preview(
  db: Executor,
  ingest: ExternalIngest | null,
  input: {
    topic?: string;
    payload?: string;
    path: string;
    metric: ExtMetric;
    scale: number;
    offset: number;
    on_words?: string[];
    off_words?: string[];
  },
): Promise<ExtPreviewView> {
  const unit = EXT_METRIC_INFO[input.metric].unit;
  let text = input.payload;
  if (text === undefined) {
    const m = ingest ? await known(db, ingest, input.topic!) : null;
    if (!m) return { raw: null, value: null, unit, error: PEEK_MESSAGES.noMessage };
    text = m.payload.toString("utf8");
  }
  if (Buffer.byteLength(text) > EXT_PAYLOAD_MAX_BYTES)
    return { raw: null, value: null, unit, error: EXT_MESSAGES.tooBig };
  const { doc, bad } = parseExtPayload(text);
  if (bad) return { raw: null, value: null, unit, error: EXT_MESSAGES.notJson };
  const segments = parseExtPath(input.path);
  if (!segments) return { raw: null, value: null, unit, error: EXT_MESSAGES.path };
  const at = evalExtPath(doc, segments);
  if (!at.found) return { raw: null, value: null, unit, error: EXT_MESSAGES.noValue(input.path) };
  const raw = typeof at.value === "string" ? at.value : JSON.stringify(at.value);
  const v = extValue(at.value, input.metric, {
    scale: input.scale,
    offset: input.offset,
    onWords: input.on_words,
    offWords: input.off_words,
  });
  return v.ok ? { raw, value: v.value, unit, error: null } : { raw, value: null, unit, error: v.error };
}
