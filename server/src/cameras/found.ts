import { isIP } from "node:net";
import {
  CAMERAS_FOUND_MAX,
  type CameraFound,
  CameraUrlSchema,
  EXT_PAYLOAD_MAX_BYTES,
  validateExtTopic,
} from "@rhizel/shared";
import { and, eq } from "drizzle-orm";
import type { Executor } from "../db/client.js";
import { camera, equipment } from "../db/schema.js";
import type { ExternalIngest } from "../external/ingest.js";

/**
 * Cameras that announce themselves: retained Home Assistant MQTT discovery messages for `image` entities with a
 * `url_topic`, and the address retained there. Listened for only while the grower has the Add camera form open, on a
 * connection of its own; nothing is stored. Anyone who can publish to the broker can send these, so all of it is
 * untrusted: no found address is opened, resolved or pinged here (that waits for Test picture), and no login is ever
 * read from MQTT.
 */

const DISCOVERY = ["homeassistant/image/+/config", "homeassistant/image/+/+/config"];
const CONFIG_TOPIC = /^homeassistant\/image\/(?:[^/]+\/)?([^/]+)\/config$/;
/** Entities followed to their address topic, more than are listed: some turn out to have none that can be used. */
const ENTITIES_MAX = 100;
const NAME_MAX = 80;
/** How long to hear the retained messages, and the whole answer's limit. */
const LISTEN_MS = 1000;
const TOTAL_MS = 2500;

type Log = { debug(obj: object, msg: string): void };
type Entity = { name: string; urlTopic: string };
type Client = Awaited<ReturnType<ExternalIngest["aside"]>>;

const object = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** A name fit to show: no control or direction characters, no longer than an equipment's. */
function cleanName(raw: string): string {
  const printable = raw.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "").trim();
  // Never half of a character outside the basic plane.
  return printable
    .slice(0, NAME_MAX)
    .replace(/[\ud800-\udbff]$/, "")
    .trim();
}

/** What one discovery config says, or null when Rhizel can't use it. Short keys and `~` are Home Assistant's. */
function entityOf(configTopic: string, payload: Buffer): Entity | null {
  const id = CONFIG_TOPIC.exec(configTopic)?.[1];
  if (!id || payload.length > EXT_PAYLOAD_MAX_BYTES) return null;
  let doc: Record<string, unknown> | null;
  try {
    doc = object(JSON.parse(payload.toString("utf8")));
  } catch {
    return null;
  }
  // A template would have to be run to get the address.
  if (!doc || doc.url_template !== undefined || doc.url_tpl !== undefined) return null;
  let urlTopic = doc.url_topic ?? doc.url_t;
  if (typeof urlTopic !== "string") return null;
  const base = doc["~"];
  if (typeof base === "string") {
    if (urlTopic.startsWith("~")) urlTopic = base + (urlTopic as string).slice(1);
    else if (urlTopic.endsWith("~")) urlTopic = (urlTopic as string).slice(0, -1) + base;
  }
  const topic = urlTopic as string;
  if (validateExtTopic(topic) !== null) return null;
  // The broker hangs up on a topic with one of these, which would lose every camera's address.
  if (/[\p{Cc}\p{Noncharacter_Code_Point}]/u.test(topic)) return null;
  const device = object(doc.device ?? doc.dev);
  const name = [doc.name, device?.name, id].map((n) => (typeof n === "string" ? cleanName(n) : "")).find(Boolean);
  return name ? { name, urlTopic: topic } : null;
}

/** The address as it would be saved, or null: not an address, one with a login, or an IP outside the home network. */
function addressOf(payload: Buffer, allowed: (ip: string) => boolean): string | null {
  if (payload.length > EXT_PAYLOAD_MAX_BYTES) return null;
  const parsed = CameraUrlSchema.safeParse(payload.toString("utf8"));
  if (!parsed.success) return null;
  // A host name is listed as it is, never looked up: Test picture checks where it leads.
  const host = new URL(parsed.data).hostname.replace(/^\[|\]$/g, "");
  return isIP(host) && !allowed(host) ? null : parsed.data;
}

const until = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

async function listen(ingest: ExternalIngest, allowed: (ip: string) => boolean): Promise<CameraFound[]> {
  const deadline = Date.now() + TOTAL_MS;
  const left = () => deadline - Date.now();
  const connecting = ingest.aside("cameras");
  const client = await Promise.race([connecting, until(left()).then(() => null)]);
  if (!client) {
    // Too late to listen, but it must not stay open.
    void connecting.then(
      (c: Client) => c.endAsync(true),
      () => {},
    );
    return [];
  }
  /** By config topic, so a newer message replaces or removes an entity. */
  const entities = new Map<string, Entity>();
  /** By address topic; null until one that can be used arrives. */
  const addresses = new Map<string, string | null>();
  const heard = new Set<string>();
  let allHeard: (() => void) | null = null;
  try {
    client.on("message", (topic, payload) => {
      if (addresses.has(topic)) {
        addresses.set(topic, addressOf(payload, allowed));
        heard.add(topic);
        if (heard.size === addresses.size) allHeard?.();
        return;
      }
      if (!CONFIG_TOPIC.test(topic)) return;
      const entity = entityOf(topic, payload);
      if (!entity) entities.delete(topic);
      else if (entities.has(topic) || entities.size < ENTITIES_MAX) entities.set(topic, entity);
    });
    await Promise.race([client.subscribeAsync(DISCOVERY, { qos: 0 }), until(left())]);
    await until(Math.min(LISTEN_MS, left()));
    for (const e of entities.values()) addresses.set(e.urlTopic, null);
    if (addresses.size && left() > 0) {
      const all = new Promise<void>((r) => {
        allHeard = r;
      });
      await Promise.race([client.subscribeAsync([...addresses.keys()], { qos: 0 }), until(left())]);
      await Promise.race([all, until(Math.min(LISTEN_MS, left()))]);
    }
  } finally {
    client.removeAllListeners("message");
    await client.endAsync(true).catch(() => {});
  }

  const byUrl = new Map<string, string>();
  const found = [...entities.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  for (const e of found) {
    const url = addresses.get(e.urlTopic);
    if (url && !byUrl.has(url)) byUrl.set(url, e.name);
  }
  return [...byUrl].map(([url, name]) => ({ name, url }));
}

/** One listen at a time: whoever asks meanwhile gets the same answer. */
const listening = new WeakMap<ExternalIngest, Promise<CameraFound[]>>();

/** The cameras heard that aren't connected yet. Never an error: typing the address always works. */
export async function foundCameras(
  db: Executor,
  ingest: ExternalIngest | null,
  allowed: (ip: string) => boolean,
  log: Log,
): Promise<CameraFound[]> {
  if (!ingest?.client.connected) return [];
  try {
    let running = listening.get(ingest);
    if (!running) {
      running = listen(ingest, allowed).finally(() => listening.delete(ingest));
      listening.set(ingest, running);
    }
    const found = await running;
    if (!found.length) return [];
    const connected = await db
      .select({ url: camera.url })
      .from(camera)
      .innerJoin(equipment, and(eq(equipment.id, camera.equipmentId), eq(equipment.status, "active")));
    const taken = new Set(connected.map((c) => c.url));
    return found.filter((c) => !taken.has(c.url)).slice(0, CAMERAS_FOUND_MAX);
  } catch (err) {
    log.debug({ err: String(err) }, "listening for cameras failed");
    return [];
  }
}
