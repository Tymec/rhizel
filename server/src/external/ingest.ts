import {
  EXT_MESSAGES,
  EXT_METRIC_INFO,
  EXT_PAYLOAD_MAX_BYTES,
  evalExtPath,
  extValue,
  parseExtPayload,
} from "@rhizel/shared";
import type { MqttClient } from "mqtt";
import { clockNow } from "../clock.js";
import type { Db } from "../db/client.js";
import type { EventBus } from "../events/bus.js";
import { SERVER_USER } from "../ingest/broker.js";
import { connectMqtt } from "../ingest/mqtt.js";
import { ExtRate, type ExtRateOptions } from "./rate.js";
import { ExtThrottle, type ThrottleOptions } from "./throttle.js";
import { isReservedTopic, loadTopicMap, type TopicMap } from "./topics.js";
import { ExtSampleWriter, type ExtWriterOptions } from "./writer.js";

export type ExtLog = {
  warn(obj: object, msg: string): void;
  info?(obj: object, msg: string): void;
};

/** What one message needs: kept apart from the connection so it can be tested without a broker. */
export type ExtHandlerDeps = {
  map: () => TopicMap;
  rate: ExtRate;
  throttle: Pick<ExtThrottle, "push">;
  writer: Pick<ExtSampleWriter, "touch" | "bad">;
  log: ExtLog;
  now?: () => Date;
};

export type ExtCounts = { received: number; ignored: number; tooFast: number; bad: number };

/**
 * One external message, start to end, synchronously (no queue: nothing here waits on the database, the writer
 * batches). The order matters: a topic under `rhizel/` or `$` is dropped before anything else (defence in depth:
 * the map never holds one), a message is sized and rate-limited before it is parsed, and a retained one only
 * updates the test view (it is old news: no value, no freshness).
 */
export function createExtHandler(deps: ExtHandlerDeps) {
  const now = deps.now ?? clockNow;
  const counts: ExtCounts = { received: 0, ignored: 0, tooFast: 0, bad: 0 };
  const tooFastLogged = new Map<string, number>();
  const handle = (topic: string, payload: Buffer, retained = false): void => {
    if (isReservedTopic(topic)) {
      counts.ignored++;
      return;
    }
    const device = deps.map().get(topic);
    if (!device) {
      counts.ignored++;
      return;
    }
    counts.received++;
    const at = now();
    if (payload.length > EXT_PAYLOAD_MAX_BYTES) {
      counts.bad++;
      deps.writer.bad(device.id, EXT_MESSAGES.tooBig, at);
      return;
    }
    const rate = deps.rate.take(device.id);
    if (rate !== "ok") {
      counts.tooFast++;
      const last = tooFastLogged.get(device.id) ?? 0;
      if (at.getTime() - last >= 60_000) {
        tooFastLogged.set(device.id, at.getTime());
        deps.log.warn(
          { device: device.id, limit: rate },
          rate === "device" ? "external device sends too fast; messages dropped" : "external devices send too fast",
        );
      }
      return;
    }
    const text = payload.toString("utf8");
    if (retained) {
      deps.writer.touch(device.id, text, null);
      return;
    }
    deps.writer.touch(device.id, text, at);
    const { doc, bad } = parseExtPayload(text);
    if (bad) {
      counts.bad++;
      deps.writer.bad(device.id, EXT_MESSAGES.notJson, at);
      return;
    }
    for (const m of device.mappings) {
      if (!m.targetType || !m.targetId) continue;
      const found = evalExtPath(doc, m.segments);
      const label = EXT_METRIC_INFO[m.metric].label;
      if (!found.found) {
        counts.bad++;
        deps.writer.bad(device.id, `${label}: ${EXT_MESSAGES.noValue(m.path)}`, at);
        continue;
      }
      const v = extValue(found.value, m.metric, {
        scale: m.scale,
        offset: m.offset,
        onWords: device.onWords,
        offWords: device.offWords,
      });
      if (!v.ok) {
        counts.bad++;
        deps.writer.bad(device.id, `${label}: ${v.error}`, at);
        continue;
      }
      deps.throttle.push({
        mappingId: m.id,
        deviceId: device.id,
        targetType: m.targetType,
        targetId: m.targetId,
        metric: m.metric,
        value: v.value,
        at,
      });
    }
  };
  return { handle, counts };
}

export type ExternalIngest = {
  /** The devices listened to, the counts since start and whether the broker connection is up. */
  status(): { connected: boolean; topics: number } & ExtCounts;
  /** Reads the devices again and (un)subscribes the difference. */
  reload(): Promise<void>;
  /** Stores everything held and buffered (tests, shutdown). */
  flush(): Promise<void>;
  stop(): Promise<void>;
  topics(): string[];
  /**
   * Keeps `topic` subscribed while a peek listens (the test view); the returned function lets it go, and the topic
   * is unsubscribed unless a device has it by then.
   */
  hold(topic: string): Promise<() => Promise<void>>;
  /** The newest message seen on a subscribed topic since start (retained ones too), for the test view. */
  lastMessage(topic: string): LastMessage | undefined;
  /**
   * A short-lived connection beside this one, with the server's login (the topic browser): its messages never reach
   * the device ingest, so a wide subscription can't store values twice. No reconnect; the caller ends it.
   */
  aside(name: string): Promise<MqttClient>;
  client: MqttClient;
};

export type LastMessage = { payload: Buffer; at: Date; retained: boolean };

export type ExternalIngestOptions = {
  rate?: ExtRateOptions;
  throttle?: ThrottleOptions;
  writer?: ExtWriterOptions;
};

const BATCH = 50;

/**
 * The second MQTT connection (MQ): the server's own login, its own client id (`<server id>-ext`), subscribed to
 * each enabled device's exact topic at QoS 0. Kept apart from the node client on purpose: nothing here reaches the
 * node ingest, the safety rules or the rules engine (06 WS-DET-10); values only become `ext_sample` rows.
 */
export async function startExternalIngest(deps: {
  db: Db;
  url: string;
  password: string;
  clientId: string;
  bus?: EventBus;
  log: ExtLog;
  opts?: ExternalIngestOptions;
}): Promise<ExternalIngest> {
  const { db, log, bus } = deps;
  const writer = new ExtSampleWriter(db, {
    ...deps.opts?.writer,
    onError: (err) => log.warn({ err: String(err) }, "storing external values failed"),
    onWritten: (rows) => {
      deps.opts?.writer?.onWritten?.(rows);
      for (const r of rows)
        bus?.emit({
          type: "ext_value",
          mappingId: r.mappingId,
          deviceId: r.deviceId,
          target: { type: r.targetType, id: r.targetId },
          metric: r.metric,
          value: r.value,
          at: r.at,
        });
    },
  });
  const throttle = new ExtThrottle((v) => writer.add(v), deps.opts?.throttle);
  const rate = new ExtRate(deps.opts?.rate);
  const onBadPath = (id: string) => log.warn({ mapping: id }, "external reading has a path that no longer parses");
  let map = await loadTopicMap(db, onBadPath);
  const handler = createExtHandler({ map: () => map, rate, throttle, writer, log });

  const client = await connectMqtt(deps.url, {
    clientId: deps.clientId,
    username: SERVER_USER,
    password: deps.password,
    reconnect: true,
    onError: (err) => log.warn({ err: String(err) }, "MQTT connection (external devices)"),
  });
  const last = new Map<string, LastMessage>();
  client.on("message", (topic, payload, packet) => {
    handler.handle(topic, payload, packet.retain);
    if (map.get(topic) && payload.length <= EXT_PAYLOAD_MAX_BYTES)
      last.set(topic, { payload, at: clockNow(), retained: packet.retain });
  });

  let subscribed = new Set<string>();
  /** Topics a peek listens to, with how many peeks hold each. */
  const held = new Map<string, number>();
  const inBatches = async (topics: string[], fn: (t: string[]) => Promise<unknown>) => {
    for (let i = 0; i < topics.length; i += BATCH) await fn(topics.slice(i, i + BATCH));
  };
  const subscribe = async (topics: string[]) => {
    await inBatches(topics, async (t) => {
      const granted = await client.subscribeAsync(t, { qos: 0 });
      for (const g of granted)
        if (g.qos === 128) log.warn({ topic: g.topic }, "the broker refused an external device's topic");
    });
  };
  /** Makes the subscriptions match the map. `all`: after a (re)connect, everything again (a clean session). */
  const sync = async (all: boolean) => {
    const want = new Set(map.topics());
    for (const t of last.keys()) if (!want.has(t)) last.delete(t);
    const add = all
      ? [...want, ...[...held.keys()].filter((t) => !want.has(t))]
      : [...want].filter((t) => !subscribed.has(t));
    const drop = all ? [] : [...subscribed].filter((t) => !want.has(t) && !held.has(t));
    if (drop.length) await inBatches(drop, (t) => client.unsubscribeAsync(t));
    if (add.length) await subscribe(add);
    subscribed = want;
  };

  // Reloads one at a time; a reload asked for during one runs once after it.
  let running: Promise<void> | null = null;
  let again = false;
  const reload = async (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          map = await loadTopicMap(db, onBadPath);
          rate.keepOnly(new Set(map.topics().map((t) => map.get(t)!.id)));
          if (client.connected) await sync(false);
        } catch (err) {
          log.warn({ err: String(err) }, "reloading external devices failed");
        }
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  };

  await sync(true);
  client.on("connect", () => {
    void sync(true).catch((err) => log.warn({ err: String(err) }, "subscribing external devices failed"));
  });
  const off = bus?.on((e) => {
    if (e.type === "external_device") void reload();
  });

  let stopped = false;
  return {
    status: () => ({ connected: client.connected, topics: subscribed.size, ...handler.counts }),
    reload,
    async flush() {
      throttle.flush();
      await writer.flush();
      await writer.flushDevices(true);
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      off?.();
      await client.endAsync().catch(() => {});
      await running;
      throttle.stop();
      await writer.close();
    },
    topics: () => [...subscribed],
    lastMessage: (topic) => last.get(topic),
    aside: (name) =>
      connectMqtt(deps.url, {
        clientId: `${deps.clientId}-${name}`,
        username: SERVER_USER,
        password: deps.password,
        onError: (err) => log.warn({ err: String(err) }, `MQTT connection (external ${name})`),
      }),
    async hold(topic) {
      held.set(topic, (held.get(topic) ?? 0) + 1);
      if (!subscribed.has(topic) && client.connected) await client.subscribeAsync(topic, { qos: 0 }).catch(() => {});
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        const n = (held.get(topic) ?? 1) - 1;
        if (n > 0) return void held.set(topic, n);
        held.delete(topic);
        if (!subscribed.has(topic) && client.connected) await client.unsubscribeAsync(topic).catch(() => {});
      };
    },
    client,
  };
}
