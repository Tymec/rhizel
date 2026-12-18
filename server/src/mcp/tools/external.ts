import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  EXT_BROWSE_TOPICS_MAX,
  EXT_MESSAGES,
  EXT_METRICS,
  EXT_STALE_RANGE_S,
  ExtDeviceInputSchema,
  type ExtDevicePatch,
  ExtDevicePatchSchema,
  ExtReadingInputSchema,
  type ExtReadingView,
  validateExtPrefix,
  validateExtTopic,
} from "@rhizel/shared";
import { z } from "zod";
import { HttpError } from "../../errors.js";
import { browse } from "../../external/browse.js";
import { peek, preview } from "../../external/peek.js";
import {
  createDevice,
  deleteDevice,
  deviceViews,
  getDevice,
  readingsRemovedBy,
  updateDevice,
} from "../../external/service.js";
import type { McpDeps } from "../server.js";
import { confirmWithGrower, type Extra, NO_FORMS, NOT_CONFIRMED } from "./confirmed.js";
import { refuse, run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
/** Removing readings asks first: marked destructive so clients treat it with care. */
const CONFIRMED = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;
const NOTE =
  " The grower is asked to confirm in a form from Rhizel; you can't confirm for them. Clients without forms can't do this: the grower does it in the app.";
/** How long test_external_topic waits for a message. */
const TEST_WAIT_S = 10;

const STALE_MIN: readonly [number, number] = [EXT_STALE_RANGE_S[0] / 60, EXT_STALE_RANGE_S[1] / 60];
const staleMin = z.number().int().min(STALE_MIN[0]).max(STALE_MIN[1]);
const readings = z.array(ExtReadingInputSchema).max(20);

const READINGS_TEXT =
  "readings: what the device's messages give, each { path (where the value is in the message: dots and [n], empty for a bare value), metric (lux, air_c, rh: on an area, system, vessel or plant; probe_c, watts, on: on equipment; soil_moisture, 0-100 %: on a soil pot or a plant potted in one, where a fresh value decides when the pot is watered at the plant's dry level, as a pot node's probe does), target_type + target_id (where it counts; both or neither: unplaced readings are kept but count nowhere), scale and offset (value × scale + offset), alert_min and alert_max (a warning outside them; not for on) }";

function assertTopic(topic: string): void {
  const e = validateExtTopic(topic);
  if (e) throw new HttpError(400, "invalid_input", EXT_MESSAGES.topic[e]);
}

function assertPrefix(prefix: string): void {
  const e = validateExtPrefix(prefix);
  if (e) throw new HttpError(400, "invalid_input", EXT_MESSAGES.topic[e]);
}

/** “lux on Windowsill, watts (not placed)”: what a list of readings feeds. */
function readingsText(list: Pick<ExtReadingView, "metric" | "target_name">[]): string {
  return list.map((r) => `${r.metric} ${r.target_name ? `on ${r.target_name}` : "(not placed)"}`).join(", ");
}

/**
 * External devices (MQ): read-only sensors and plugs on the grower's own broker. Their values inform (charts, light,
 * costs, warnings) and never reach a safety decision. Broker logins stay in the app, like keys.
 */
export function registerExternalTools(server: McpServer, { db, bus, external }: McpDeps): void {
  server.registerTool(
    "list_external_devices",
    {
      title: "List external devices",
      description:
        "External devices: sensors and smart plugs that publish to the grower's MQTT broker (Zigbee2MQTT, Tasmota, Shelly, ESPHome). Each has its topic, status (fresh, stale: quiet past stale_after_s, never: nothing heard yet, off), the last message time, message errors (bad_count, last_error), and its readings: metric, unit, where it counts (target_type, target_id, target_name; null when not placed), scale and offset, warning limits, its newest value and whether it is fresh. Their values never feed water safety; a soil pot's soil moisture only decides when its watering is due.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(async () => ({ devices: await deviceViews(db) })),
  );

  server.registerTool(
    "browse_external_topics",
    {
      title: "Browse external topics",
      description: `Which MQTT topics publish under a prefix (like zigbee2mqtt), to find a device's topic before adding it: listens for wait_s seconds (1-30, default 10; retained messages come at once) and lists each topic heard with its newest message's time, size and values (paths and values, with a suggested metric), and the device already reading it, if any. At most ${EXT_BROWSE_TOPICS_MAX} topics (truncated says when there were more). The prefix is not a wildcard and never starts with $ or rhizel/ (Rhizel's own). Reads only; stores and creates nothing.`,
      inputSchema: {
        prefix: z.string().min(1),
        wait_s: z.number().int().min(1).max(30).optional(),
      },
      annotations: READ,
    },
    ({ prefix, wait_s }) =>
      run(async () => {
        assertPrefix(prefix);
        return browse(db, external?.() ?? null, { prefix, wait_s: wait_s ?? 10 });
      }),
  );

  server.registerTool(
    "test_external_topic",
    {
      title: "Test external topic",
      description: `What an MQTT topic sends, before a device is added: the newest message (waits up to ${TEST_WAIT_S} s; a retained message comes at once), with the values found in it and their paths. With path and metric (and optional scale and offset), also the value a reading would take from it. The topic is an exact one: no wildcards (+, #), nothing starting with $ or rhizel/ (Rhizel's own). Reads only; changes nothing.`,
      inputSchema: {
        topic: z.string().min(1),
        path: z.string().max(200).optional(),
        metric: z.enum(EXT_METRICS).optional(),
        scale: z.number().finite().optional(),
        offset: z.number().finite().optional(),
      },
      annotations: READ,
    },
    ({ topic, path, metric, scale, offset }) =>
      run(async () => {
        assertTopic(topic);
        if (path !== undefined && metric === undefined)
          throw new HttpError(400, "invalid_input", "Give the metric with a path, so the value can be read as one.");
        const seen = await peek(db, external?.() ?? null, topic, TEST_WAIT_S);
        if (!seen.message || metric === undefined) return seen;
        // The whole message when the view kept all of it; else the newest one known on the topic.
        const whole = seen.message.size === Buffer.byteLength(seen.message.text);
        const value = await preview(db, external?.() ?? null, {
          ...(whole ? { payload: seen.message.text } : { topic }),
          path: path ?? "",
          metric,
          scale: scale ?? 1,
          offset: offset ?? 0,
        });
        return { ...seen, reading: value };
      }),
  );

  server.registerTool(
    "add_external_device",
    {
      title: "Add external device",
      description: `Add a device that publishes to the grower's broker on one exact topic (test it first with test_external_topic). name, topic, optional aliases, stale_after_min (quiet this long and its values show as stale; ${STALE_MIN[0]}-${STALE_MIN[1]}, default 120), enabled (default true), and ${READINGS_TEXT}. A topic another device has is refused. Its values never feed water safety; soil moisture only decides when a soil pot is due for water.`,
      inputSchema: {
        name: z.string().min(1).max(80),
        topic: z.string().min(1),
        aliases: z.array(z.string().min(1).max(80)).optional(),
        stale_after_min: staleMin.optional(),
        enabled: z.boolean().optional(),
        readings: readings.optional(),
      },
      annotations: WRITE,
    },
    ({ stale_after_min, ...input }) =>
      run(async () => {
        assertTopic(input.topic);
        const parsed = ExtDeviceInputSchema.parse({
          ...input,
          ...(stale_after_min !== undefined && { stale_after_s: stale_after_min * 60 }),
        });
        return createDevice(db, parsed, bus);
      }),
  );

  server.registerTool(
    "update_external_device",
    {
      title: "Update external device",
      description: `Change a device (device_id from find or list_external_devices): name, topic, aliases (the whole list), stale_after_min, enabled (false stops reading it), or readings as the WHOLE list: a reading with its id keeps it (and changes what is sent), one without an id is added, and one left out is removed (its past values stay on their place). ${READINGS_TEXT}. Fields left out stay as they are. Removing a reading asks the grower first.${NOTE}`,
      inputSchema: {
        device_id: z.uuid(),
        name: z.string().min(1).max(80).optional(),
        topic: z.string().min(1).optional(),
        aliases: z.array(z.string().min(1).max(80)).optional(),
        stale_after_min: staleMin.optional(),
        enabled: z.boolean().optional(),
        readings: readings.optional(),
      },
      annotations: CONFIRMED,
    },
    ({ device_id, stale_after_min, ...rest }, extra: Extra) =>
      run(async () => {
        if (rest.topic !== undefined) assertTopic(rest.topic);
        const patch: ExtDevicePatch = ExtDevicePatchSchema.parse({
          ...rest,
          ...(stale_after_min !== undefined && { stale_after_s: stale_after_min * 60 }),
        });
        const before = await getDevice(db, device_id);
        const removed = await readingsRemovedBy(db, device_id, patch);
        if (removed.length) {
          const gone = before.readings.filter((r) => removed.some((m) => m.id === r.id));
          const places = [...new Set(gone.map((r) => r.target_name).filter((n): n is string => !!n))];
          const message = `Remove ${gone.length === 1 ? "a reading" : `${gone.length} readings`} (${readingsText(gone)}) from “${before.name}”? ${places.length ? `Their past values stay on ${places.join(", ")}.` : "Their past values stay."}`;
          const ok = await confirmWithGrower(server, extra, message);
          if (ok === "no_forms") return refuse(NO_FORMS);
          if (!ok) return refuse(NOT_CONFIRMED);
        }
        return updateDevice(db, device_id, patch, bus);
      }),
  );

  server.registerTool(
    "delete_external_device",
    {
      title: "Delete external device",
      description: `Delete an external device: Rhizel stops reading its topic. Its past values stay on the places they were read for. The device itself (and any broker login) is untouched.${NOTE}`,
      inputSchema: { device_id: z.uuid() },
      annotations: CONFIRMED,
    },
    ({ device_id }, extra: Extra) =>
      run(async () => {
        const d = await getDevice(db, device_id);
        const feeds = d.readings.length ? ` It gives ${readingsText(d.readings)}; their past values stay.` : "";
        const ok = await confirmWithGrower(server, extra, `Delete the device “${d.name}” (${d.topic})?${feeds}`);
        if (ok === "no_forms") return refuse(NO_FORMS);
        if (!ok) return refuse(NOT_CONFIRMED);
        return { deleted: await deleteDevice(db, device_id, bus) };
      }),
  );
}
