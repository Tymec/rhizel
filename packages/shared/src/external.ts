import { z } from "zod";
import { ALIAS_MAX } from "./aliases.js";

/**
 * External devices (MQ): a device is one MQTT topic of the grower's own (a Zigbee sensor through Zigbee2MQTT, a
 * Tasmota or Shelly plug, a Home Assistant statestream entity) with one or more readings taken out of its messages.
 * External readings are never a safety input (06 WS-DET-10): no metric here is one the water safety rules use.
 */
export const EXT_TARGET_TYPES = ["area", "system", "vessel", "plant", "equipment"] as const;
export type ExtTargetType = (typeof EXT_TARGET_TYPES)[number];

const SPACES = ["area", "system", "vessel", "plant"] as const satisfies readonly ExtTargetType[];
/** Soil moisture goes on a soil pot (a system of type `soil_pot`) or on a plant, read where the plant is potted. */
const SOIL = ["system", "plant"] as const satisfies readonly ExtTargetType[];

export type ExtMetricInfo = {
  label: string;
  unit: string;
  /** After scale and offset. */
  range: readonly [number, number];
  targets: readonly ExtTargetType[];
  /** "Tell me when it's outside" limits apply. */
  limits: boolean;
};

export const EXT_METRIC_INFO = {
  lux: { label: "Light", unit: "lx", range: [0, 200_000], targets: SPACES, limits: false },
  air_c: { label: "Air temperature", unit: "°C", range: [-40, 80], targets: SPACES, limits: true },
  rh: { label: "Humidity", unit: "%", range: [0, 100], targets: SPACES, limits: true },
  probe_c: { label: "Heater probe", unit: "°C", range: [-10, 60], targets: ["equipment"], limits: true },
  watts: { label: "Watts", unit: "W", range: [0, 20_000], targets: ["equipment"], limits: true },
  on: { label: "On/off", unit: "", range: [0, 1], targets: ["equipment"], limits: false },
  /**
   * A soil pot's moisture, percent (the grower's scale and offset make it 0–100: external devices have no
   * calibration). A fresh value may make the pot's Water task due at the plant's dry level, as a pot node's probe
   * does; never a safety input. No limits: the dry level is its threshold.
   */
  soil_moisture: { label: "Soil moisture", unit: "%", range: [0, 100], targets: SOIL, limits: false },
} as const satisfies Record<string, ExtMetricInfo>;
export const EXT_METRICS = ["lux", "air_c", "rh", "probe_c", "watts", "on", "soil_moisture"] as const;
export type ExtMetric = (typeof EXT_METRICS)[number];
export const EXT_LIMIT_METRICS = EXT_METRICS.filter((m) => EXT_METRIC_INFO[m].limits);

export const EXT_TOPIC_MAX_BYTES = 200;
export const EXT_PREFIX_MAX_BYTES = 100;
export const EXT_PREFIXES_MAX = 4;
export const EXT_PATH_MAX_CHARS = 200;
export const EXT_PATH_MAX_SEGMENTS = 10;
export const EXT_STALE_DEFAULT_S = 7200;
export const EXT_STALE_RANGE_S = [300, 604_800] as const;
export const EXT_ON_WORDS = ["on", "true", "1", "open"] as const;
export const EXT_OFF_WORDS = ["off", "false", "0", "closed"] as const;
/** A message bigger than this is dropped before parsing. */
export const EXT_PAYLOAD_MAX_BYTES = 16 * 1024;
/** What is kept of the newest message for the test view. */
export const EXT_PAYLOAD_KEEP_BYTES = 2 * 1024;

export type ExtTopicError = "empty" | "too_long" | "wildcard" | "nul" | "system" | "leading_slash" | "rhizel";
export type ExtPrefixError = ExtTopicError | "percent" | "trailing_slash";

/** UTF-8 length, without TextEncoder (the shared build has no DOM or Node types). */
const bytes = (s: string) => {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
};

/** null when `topic` may be mapped: an exact topic, never a wildcard, `$…` or one of Rhizel's own (`rhizel/…`). */
export function validateExtTopic(topic: string, maxBytes = EXT_TOPIC_MAX_BYTES): ExtTopicError | null {
  if (topic.length === 0) return "empty";
  if (bytes(topic) > maxBytes) return "too_long";
  if (topic.includes("\u0000")) return "nul";
  if (topic.includes("+") || topic.includes("#")) return "wildcard";
  if (topic.startsWith("$")) return "system";
  if (topic.startsWith("/")) return "leading_slash";
  if (topic.split("/")[0]!.toLowerCase() === "rhizel") return "rhizel";
  return null;
}

/** null when `prefix` may be given to an external broker login (the server appends `/#`). */
export function validateExtPrefix(prefix: string): ExtPrefixError | null {
  const e = validateExtTopic(prefix, EXT_PREFIX_MAX_BYTES);
  if (e) return e;
  // The broker substitutes %u / %c in ACL patterns.
  if (prefix.includes("%")) return "percent";
  if (prefix.endsWith("/")) return "trailing_slash";
  return null;
}

export const EXT_MESSAGES = {
  topic: {
    empty: "Give the device's topic",
    too_long: "A topic is at most 200 bytes",
    wildcard: "Use the device's exact topic, without + or #",
    nul: "A topic can't hold a NUL character",
    system: "Topics starting with $ belong to the broker",
    leading_slash: "A topic doesn't start with /",
    rhizel: "Topics under rhizel/ belong to Rhizel's own nodes; pick the device's own topic.",
    percent: "A prefix can't hold %",
    trailing_slash: "A prefix doesn't end with /",
  } satisfies Record<ExtPrefixError, string>,
  path: 'Use a path like ENERGY.Power, switch[0] or ["switch:0"].apower',
  pairing: (metric: ExtMetric) =>
    metric === "soil_moisture"
      ? "Soil moisture is read on a soil pot or a plant"
      : (EXT_METRIC_INFO[metric].targets as readonly string[]).includes("equipment")
        ? `${EXT_METRIC_INFO[metric].label} is read on equipment`
        : `${EXT_METRIC_INFO[metric].label} is read on an area, system, vessel or plant`,
  notSoilPot: "Soil moisture is read on a soil pot, or on a plant potted in one",
  noLimits: (metric: ExtMetric) => `${EXT_METRIC_INFO[metric].label} has no limits`,
  limitOrder: "The lower limit has to be below the upper one",
  noValue: (path: string) => (path ? `No value at ${path}` : "The message is empty"),
  notNumber: (raw: string) => `'${raw}' isn't a number`,
  notOnOff: (raw: string) => `'${raw}' isn't on or off`,
  outOfRange: (metric: ExtMetric, value: number) => {
    const { range, unit } = EXT_METRIC_INFO[metric];
    const u = unit ? ` ${unit}` : "";
    const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
    return value > range[1]
      ? `${n(value)}${u} is more than ${n(range[1])}`
      : `${n(value)}${u} is less than ${n(range[0])}`;
  },
  tooBig: "Message too big",
  notJson: "Message isn't JSON",
} as const;

export type ExtPathSegment = { key: string } | { index: number };

/**
 * Parses a reading's path: `''` is the whole payload; otherwise a first bare key, then `.key`, `["key"]` (any
 * characters but `"` and `\`, for Shelly's `switch:0`) or `[n]` (0–999). At most 10 segments and 200 characters.
 * null when it isn't one. No wildcards, filters or expressions.
 */
export function parseExtPath(path: string): ExtPathSegment[] | null {
  if (path.length > EXT_PATH_MAX_CHARS) return null;
  const out: ExtPathSegment[] = [];
  let i = 0;
  // One alternative per segment form; only one group matches.
  const segment = /^(?:\[(\d{1,3})\]|\["([^"\\]+)"\]|\.([^.[\]"\\\s]+)|([^.[\]"\\\s]+))/;
  while (i < path.length) {
    const m = segment.exec(path.slice(i));
    if (!m) return null;
    const [whole, index, quoted, dotted, bare] = m;
    // A dotted key never starts a path; a bare key only starts one.
    if ((dotted !== undefined && i === 0) || (bare !== undefined && i !== 0)) return null;
    out.push(index !== undefined ? { index: Number(index) } : { key: (quoted ?? dotted ?? bare)! });
    i += whole.length;
    if (out.length > EXT_PATH_MAX_SEGMENTS) return null;
  }
  return out;
}

/** Walks own properties only (`__proto__`, `constructor` and an array's `length` give no value). */
export function evalExtPath(
  root: unknown,
  segments: readonly ExtPathSegment[],
):
  | { found: true; value: unknown }
  | {
      found: false;
    } {
  let cur: unknown = root;
  for (const s of segments) {
    if ("index" in s) {
      if (!Array.isArray(cur) || s.index >= cur.length) return { found: false };
      cur = cur[s.index];
    } else {
      if (typeof cur !== "object" || cur === null || Array.isArray(cur) || !Object.hasOwn(cur, s.key))
        return { found: false };
      cur = (cur as Record<string, unknown>)[s.key];
    }
  }
  return cur === undefined ? { found: false } : { found: true, value: cur };
}

const NUMERIC = /^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$/;

export type ExtValueResult = { ok: true; value: number } | { ok: false; error: string };

/** The value a reading takes out of `raw`: scaled and checked against the metric's range; `on` as 1 or 0. */
export function extValue(
  raw: unknown,
  metric: ExtMetric,
  opts: { scale?: number; offset?: number; onWords?: readonly string[]; offWords?: readonly string[] } = {},
): ExtValueResult {
  const shown = typeof raw === "string" ? raw : (JSON.stringify(raw) ?? String(raw));
  if (metric === "on") {
    if (raw === true) return { ok: true, value: 1 };
    if (raw === false) return { ok: true, value: 0 };
    if (typeof raw !== "string" && typeof raw !== "number") return { ok: false, error: EXT_MESSAGES.notOnOff(shown) };
    const w = String(raw).trim().toLowerCase();
    const lower = (l: readonly string[]) => l.map((x) => x.trim().toLowerCase());
    if (lower(opts.onWords ?? EXT_ON_WORDS).includes(w)) return { ok: true, value: 1 };
    if (lower(opts.offWords ?? EXT_OFF_WORDS).includes(w)) return { ok: true, value: 0 };
    return { ok: false, error: EXT_MESSAGES.notOnOff(shown) };
  }
  let n: number;
  if (typeof raw === "number") n = raw;
  else if (typeof raw === "string" && NUMERIC.test(raw)) n = Number(raw);
  else return { ok: false, error: EXT_MESSAGES.notNumber(shown.slice(0, 40)) };
  if (!Number.isFinite(n)) return { ok: false, error: EXT_MESSAGES.notNumber(shown.slice(0, 40)) };
  const value = n * (opts.scale ?? 1) + (opts.offset ?? 0);
  const [lo, hi] = EXT_METRIC_INFO[metric].range;
  if (!Number.isFinite(value) || value < lo || value > hi)
    return { ok: false, error: EXT_MESSAGES.outOfRange(metric, value) };
  return { ok: true, value };
}

export type ExtLeaf = { path: string; value: number | boolean | string; metric: ExtMetric | null };

const SHORT_STRING = 40;
const HINTS: [RegExp, ExtMetric][] = [
  [/^(illuminance|illuminance_lux|lux)$/i, "lux"],
  [/^temperature$/i, "air_c"],
  [/^humidity$/i, "rh"],
  [/^(soil_moisture|moisture)$/i, "soil_moisture"],
  [/^(power|apower)$/i, "watts"],
  [/^(state|output|power)$/, "on"],
];

/** The metric a key's name suggests (`illuminance` → lux, `POWER` → on/off), or null. */
export function extMetricHint(key: string, value: unknown): ExtMetric | null {
  // Tasmota's POWER is the relay ("ON"); its ENERGY.Power is watts.
  if (key === "POWER") return "on";
  for (const [re, m] of HINTS) {
    if (!re.test(key)) continue;
    if (m === "on" ? typeof value === "number" : typeof value === "boolean") continue;
    return m;
  }
  return null;
}

const pathKey = (key: string, first: boolean): string | null => {
  if (/^[A-Za-z_$][A-Za-z0-9_$-]*$/.test(key)) return first ? key : `.${key}`;
  if (/^[^"\\]+$/.test(key)) return `["${key}"]`;
  return null;
};

/**
 * The leaves of a message as ready-made paths (numbers, booleans and short strings): the grower taps one instead
 * of typing a path. Bounded: depth 6, 100 leaves.
 */
export function listExtLeaves(root: unknown, opts: { maxDepth?: number; max?: number } = {}): ExtLeaf[] {
  const maxDepth = opts.maxDepth ?? 6;
  const max = opts.max ?? 100;
  const out: ExtLeaf[] = [];
  const visit = (v: unknown, path: string, key: string | null, depth: number) => {
    if (out.length >= max) return;
    if (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= SHORT_STRING)) {
      if (typeof v === "number" && !Number.isFinite(v)) return;
      out.push({ path, value: v, metric: key === null ? null : extMetricHint(key, v) });
      return;
    }
    if (depth >= maxDepth || typeof v !== "object" || v === null) return;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length && i < 1000 && out.length < max; i++) visit(v[i], `${path}[${i}]`, key, depth + 1);
      return;
    }
    for (const k of Object.keys(v)) {
      if (out.length >= max) return;
      const seg = pathKey(k, path === "");
      if (seg !== null) visit((v as Record<string, unknown>)[k], path + seg, k, depth + 1);
    }
  };
  visit(root, "", null, 0);
  return out;
}

// --- Input shapes (the API and MCP of slice 2 use them; checked here so every write path refuses the same things).

const topicField = z.string().superRefine((t, ctx) => {
  const e = validateExtTopic(t);
  if (e) ctx.addIssue({ code: "custom", message: EXT_MESSAGES.topic[e] });
});

const words = z.array(z.string().trim().min(1).max(20)).min(1).max(10);

export const ExtReadingInputSchema = z
  .object({
    id: z.uuid().optional(),
    path: z
      .string()
      .max(EXT_PATH_MAX_CHARS)
      .refine((p) => parseExtPath(p) !== null, EXT_MESSAGES.path)
      .default(""),
    metric: z.enum(EXT_METRICS),
    target_type: z.enum(EXT_TARGET_TYPES).nullable().default(null),
    target_id: z.uuid().nullable().default(null),
    scale: z.number().finite().default(1),
    offset: z.number().finite().default(0),
    alert_min: z.number().finite().nullable().default(null),
    alert_max: z.number().finite().nullable().default(null),
  })
  .superRefine((r, ctx) => {
    if ((r.target_type === null) !== (r.target_id === null))
      ctx.addIssue({ code: "custom", path: ["target_id"], message: "Give both the place's type and id, or neither" });
    const info = EXT_METRIC_INFO[r.metric];
    if (r.target_type !== null && !(info.targets as readonly string[]).includes(r.target_type))
      ctx.addIssue({ code: "custom", path: ["target_type"], message: EXT_MESSAGES.pairing(r.metric) });
    if (!info.limits && (r.alert_min !== null || r.alert_max !== null))
      ctx.addIssue({ code: "custom", path: ["alert_min"], message: EXT_MESSAGES.noLimits(r.metric) });
    if (r.alert_min !== null && r.alert_max !== null && r.alert_min >= r.alert_max)
      ctx.addIssue({ code: "custom", path: ["alert_max"], message: EXT_MESSAGES.limitOrder });
  });
export type ExtReadingInput = z.input<typeof ExtReadingInputSchema>;

export const ExtDeviceInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  aliases: z.array(z.string().trim().min(1).max(80)).max(ALIAS_MAX).default([]),
  topic: topicField,
  enabled: z.boolean().default(true),
  stale_after_s: z.number().int().min(EXT_STALE_RANGE_S[0]).max(EXT_STALE_RANGE_S[1]).default(EXT_STALE_DEFAULT_S),
  on_words: words.default([...EXT_ON_WORDS]),
  off_words: words.default([...EXT_OFF_WORDS]),
  readings: z.array(ExtReadingInputSchema).max(20).default([]),
});
export type ExtDeviceInput = z.input<typeof ExtDeviceInputSchema>;

/** A device's state as the list shows it: heard lately, quiet past its stale time, never heard, or turned off. */
export type ExtDeviceStatus = "fresh" | "stale" | "never" | "off";

/** Where a value came from: typed in by hand, or a device's reading (MQ). */
export type EnvSource = "hand" | "device";

/**
 * A message as a reading reads it: JSON when it looks like JSON (an object, an array or a bare scalar such as
 * `21.5`, `"ON"`, `true`), else the plain text (Home Assistant's statestream sends `on`). `bad`: it starts like a
 * JSON object or array but doesn't parse.
 */
export function parseExtPayload(text: string): { doc: unknown; bad: boolean } {
  const head = text.trimStart()[0];
  if (head === "{" || head === "[") {
    try {
      return { doc: JSON.parse(text), bad: false };
    } catch {
      return { doc: text, bad: true };
    }
  }
  if (head !== undefined && /^(-?\d|"|true$|false$|null$)/.test(text.trim())) {
    try {
      return { doc: JSON.parse(text), bad: false };
    } catch {
      return { doc: text, bad: false };
    }
  }
  return { doc: text, bad: false };
}

/** The devices' API and MCP: a patch carries any of the device's fields; `readings` is the whole list when given. */
export const ExtDevicePatchSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    aliases: z.array(z.string().trim().min(1).max(80)).max(ALIAS_MAX),
    topic: topicField,
    enabled: z.boolean(),
    stale_after_s: z.number().int().min(EXT_STALE_RANGE_S[0]).max(EXT_STALE_RANGE_S[1]),
    on_words: words,
    off_words: words,
    readings: z.array(ExtReadingInputSchema).max(20),
  })
  .partial();
export type ExtDevicePatch = z.input<typeof ExtDevicePatchSchema>;

const prefixField = z.string().superRefine((t, ctx) => {
  const e = validateExtPrefix(t);
  if (e) ctx.addIssue({ code: "custom", message: EXT_MESSAGES.topic[e] });
});
const prefixes = z
  .array(prefixField)
  .min(1)
  .max(EXT_PREFIXES_MAX)
  .refine((l) => new Set(l).size === l.length, "Give each prefix once");

/** A broker login for an external publisher (app only, like keys). */
export const ExtLoginInputSchema = z.object({ name: z.string().trim().min(1).max(60), prefixes });
export const ExtLoginPatchSchema = ExtLoginInputSchema.partial();
export type ExtLoginInput = z.input<typeof ExtLoginInputSchema>;
export type ExtLoginPatch = z.input<typeof ExtLoginPatchSchema>;
/**
 * POST /api/external/logins/:id/password. `take_over`: the grower said yes to taking over a login another Rhizel on
 * the same broker holds (`held_elsewhere`); without it such a login answers 409 `held_elsewhere`.
 */
export const ExtLoginPasswordInputSchema = z.object({ take_over: z.boolean().default(false) });
export type ExtLoginPasswordInput = z.input<typeof ExtLoginPasswordInputSchema>;

export const ExtPeekInputSchema = z.object({ topic: topicField, wait_s: z.number().int().min(1).max(30).default(10) });

/** Topic browser bounds: distinct topics kept per prefix, and values listed per topic. */
export const EXT_BROWSE_TOPICS_MAX = 200;
export const EXT_BROWSE_VALUES_MAX = 30;

/**
 * The topic browser: listens under a login's prefixes, or one prefix, for `wait_s` and lists the topics heard. The
 * prefix is checked like a login's (never `$…`, `rhizel/…` or a wildcard).
 */
export const ExtBrowseInputSchema = z
  .object({
    login_id: z.uuid().optional(),
    prefix: prefixField.optional(),
    wait_s: z.number().int().min(1).max(30).default(10),
  })
  .refine((b) => (b.login_id === undefined) !== (b.prefix === undefined), "Give a login or a prefix");
export type ExtBrowseInput = z.input<typeof ExtBrowseInputSchema>;
export const ExtPreviewInputSchema = z
  .object({
    topic: topicField.optional(),
    payload: z.string().max(EXT_PAYLOAD_MAX_BYTES).optional(),
    path: z
      .string()
      .max(EXT_PATH_MAX_CHARS)
      .refine((p) => parseExtPath(p) !== null, EXT_MESSAGES.path)
      .default(""),
    metric: z.enum(EXT_METRICS),
    scale: z.number().finite().default(1),
    offset: z.number().finite().default(0),
    on_words: words.optional(),
    off_words: words.optional(),
  })
  .refine((p) => (p.topic === undefined) !== (p.payload === undefined), "Give a topic or a payload");

/** The newest message on a topic, for the test view. Shown as text only, never as HTML. */
export type ExtMessageView = {
  received_at: string | null;
  retained: boolean;
  size: number;
  /** The first 2 KiB. */
  text: string;
  json: boolean;
  values: ExtLeaf[];
};
export type ExtPeekView = { topic: string; message: ExtMessageView | null };
/**
 * One topic the browser heard: its newest message's time, size and values (at most 30; none when it isn't JSON or
 * is over 16 KiB). `device_id`/`device_name`: the device already reading this topic, if any.
 */
export type ExtBrowseTopicView = {
  topic: string;
  last_at: string;
  retained: boolean;
  size: number;
  json: boolean;
  values: ExtLeaf[];
  device_id: string | null;
  device_name: string | null;
};
/** What a browse heard, by topic. `truncated`: a prefix had more than 200 topics; the rest were not listed. */
export type ExtBrowseView = { prefixes: string[]; topics: ExtBrowseTopicView[]; truncated: boolean };
export type ExtPreviewView = { raw: string | null; value: number | null; unit: string; error: string | null };

export type ExtReadingView = {
  id: string;
  path: string;
  metric: ExtMetric;
  unit: string;
  target_type: ExtTargetType | null;
  target_id: string | null;
  /** The place's or equipment's name; null when not placed (or gone). */
  target_name: string | null;
  scale: number;
  offset: number;
  alert_min: number | null;
  alert_max: number | null;
  last_value: number | null;
  last_at: string | null;
  fresh: boolean;
};

export type ExtDeviceView = {
  id: string;
  name: string;
  aliases: string[];
  topic: string;
  enabled: boolean;
  stale_after_s: number;
  on_words: string[];
  off_words: string[];
  status: ExtDeviceStatus;
  last_at: string | null;
  bad_count: number;
  last_error: string | null;
  last_error_at: string | null;
  /** A broker login here may publish its topic (one of the logins' prefixes covers it). */
  under_login: boolean;
  readings: ExtReadingView[];
  created_at: string;
  updated_at: string;
};

export type ExtLoginView = {
  id: string;
  name: string;
  username: string;
  prefixes: string[];
  created_at: string;
  password_set_at: string | null;
  /** The broker has no login for it (a restore onto a new broker): it works again with a new password. */
  needs_password: boolean;
  /**
   * The broker holds this username for another Rhizel sharing the broker (a restore onto a new Rhizel): a new
   * password with `take_over: true` makes it this one's. Implies `needs_password`.
   */
  held_elsewhere: boolean;
};
/** Made or given a new password: the password is in this answer only. Rhizel keeps no copy. */
export type ExtLoginMadeView = { login: ExtLoginView; password: string };

export type ExternalView = {
  broker: { configured: boolean; connected: boolean; host: string | null; port: number | null };
  devices: ExtDeviceView[];
  logins: ExtLoginView[];
};

/**
 * A plug's newest values on a piece of equipment (MQ): watts and on/off. Time, staleness and device are the newest
 * reading's; time is null when no value has come yet.
 */
export type PlugView = {
  watts: number | null;
  on: boolean | null;
  time: string | null;
  stale: boolean;
  device: string | null;
};

/** `topic` sits under one of `prefixes` (a login may publish `prefix` and `prefix/…`). */
export const underPrefix = (topic: string, prefixes: readonly string[]) =>
  prefixes.some((p) => topic === p || topic.startsWith(`${p}/`));
