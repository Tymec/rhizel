/** `rz-<role>-<mac6>` (03 §1). */
export const NODE_ID_RE = /^rz-[a-z]+-[0-9a-f]{6}$/;
export const ENTITY_ID_RE = /^[a-z0-9_]{1,32}$/;
/** Checked before parsing, so a huge message costs nothing. */
export const MAX_PAYLOAD_BYTES = 16_384;
export const MAX_ENTITIES = 64;

/** The kinds 03 §3 lists. Others are accepted and shown generically. */
export const ENTITY_KINDS = [
  "sensor",
  "binary_sensor",
  "switch",
  "dimmer",
  "pump",
  "dosing_channel",
  "button",
] as const;
/** Classes the app knows (icons, binding, labels). Others are accepted and shown generically. */
export const KNOWN_CLASSES = [
  "ph",
  "ec",
  "tds",
  "temperature",
  "humidity",
  "illuminance",
  "moisture",
  "battery",
  "water_level",
  "tank_level",
  "leak",
  "flow",
  "water_mover",
] as const;
export type KnownClass = (typeof KNOWN_CLASSES)[number];
export const QUALITIES = ["ok", "warming_up", "uncalibrated", "stale", "out_of_range", "fault", "test"] as const;
export type Quality = (typeof QUALITIES)[number];
