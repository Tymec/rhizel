import { type ExtMetric, type ExtPathSegment, parseExtPath, validateExtTopic } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { extDevice, extMapping } from "../db/schema.js";

/**
 * A topic no external device may have: under `rhizel/` (the nodes'), `$` (the broker's), with a wildcard or
 * otherwise not a valid device topic. Checked when the map is built and again on every message.
 */
export const isReservedTopic = (topic: string): boolean => validateExtTopic(topic) !== null;

export type ExtMappingEntry = {
  id: string;
  metric: ExtMetric;
  path: string;
  segments: ExtPathSegment[];
  targetType: string | null;
  targetId: string | null;
  scale: number;
  offset: number;
};

export type ExtDeviceEntry = {
  id: string;
  name: string;
  topic: string;
  onWords: string[];
  offWords: string[];
  mappings: ExtMappingEntry[];
};

/** Topic → enabled device, in memory. Never holds a reserved topic, whatever it is given. */
export class TopicMap {
  private readonly byTopic = new Map<string, ExtDeviceEntry>();

  constructor(devices: Iterable<ExtDeviceEntry> = []) {
    for (const d of devices) if (!isReservedTopic(d.topic)) this.byTopic.set(d.topic, d);
  }

  get(topic: string): ExtDeviceEntry | undefined {
    if (isReservedTopic(topic)) return undefined;
    return this.byTopic.get(topic);
  }

  topics(): string[] {
    return [...this.byTopic.keys()];
  }
}

/** The enabled devices and their readings. A reading whose path no longer parses is left out (and logged). */
export async function loadTopicMap(db: Executor, onBadPath: (mappingId: string) => void = () => {}): Promise<TopicMap> {
  const devices = await db.select().from(extDevice).where(eq(extDevice.enabled, true));
  const mappings = devices.length ? await db.select().from(extMapping) : [];
  const byDevice = new Map<string, ExtMappingEntry[]>();
  for (const m of mappings) {
    const segments = parseExtPath(m.path);
    if (!segments) {
      onBadPath(m.id);
      continue;
    }
    const list = byDevice.get(m.deviceId) ?? [];
    list.push({
      id: m.id,
      metric: m.metric as ExtMetric,
      path: m.path,
      segments,
      targetType: m.targetType,
      targetId: m.targetId,
      scale: m.scale,
      offset: m.offset,
    });
    byDevice.set(m.deviceId, list);
  }
  return new TopicMap(
    devices.map((d) => ({
      id: d.id,
      name: d.name,
      topic: d.topic,
      onWords: d.onWords,
      offWords: d.offWords,
      mappings: byDevice.get(d.id) ?? [],
    })),
  );
}
