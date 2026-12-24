import { StatusLightColorsSchema } from "@rhizel/protocol";
import { z } from "zod";
import { CAMERA_STORAGE_ACTIONS, CAMERA_STORAGE_DEFAULT_MB, CAMERA_STORAGE_LIMITS } from "./cameras.js";
import { isCurrency } from "./currencies.js";
import { TDS_FACTOR_DEFAULT, TDS_FACTOR_MAX, TDS_FACTOR_MIN } from "./nodes.js";
import { HHMM, QuietHoursSchema } from "./notify.js";

export const StatusLightQuietSchema = z.object({
  enabled: z.boolean(),
  from: HHMM,
  to: HHMM,
});
export type StatusLightQuiet = z.infer<typeof StatusLightQuietSchema>;

/** True for any IANA zone this runtime knows (UTC included). */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Parts of the app that can be switched off (Settings, Extras). Hiding never deletes data. */
export const EXTRAS = ["costs", "supplies", "nodes", "assistants"] as const;
export type Extra = (typeof EXTRAS)[number];
export const ExtrasSchema = z.object({
  costs: z.boolean(),
  supplies: z.boolean(),
  nodes: z.boolean(),
  assistants: z.boolean(),
});
export type Extras = z.infer<typeof ExtrasSchema>;

/** Which light measure the app shows (display only; readings are kept as lux). */
export const LIGHT_DISPLAYS = ["lux", "dli", "both"] as const;
export type LightDisplay = (typeof LIGHT_DISPLAYS)[number];

export const SettingsSchema = z.object({
  timezone: z.string().refine(isValidTimeZone, { message: "Unknown timezone" }),
  /** Daily digest time; null = off. */
  digest_time: HHMM.nullable(),
  quiet_hours: QuietHoursSchema.nullable(),
  /** Days late before a task makes the digest a warning; null = never. */
  escalate_after_days: z.number().int().min(1).max(30).nullable(),
  /** Ask GitHub once a day for a newer release. Off until the repo is public (design: versioning). */
  release_check: z.boolean(),
  /** Daily backup time; null = off (design: backup & restore). */
  backup_time: HHMM.nullable(),
  /** How many of the app's backups the folder keeps. */
  backup_keep: z.number().int().min(1).max(90),
  /** Simulated nodes, test systems and the `dev` key scope (M2). */
  developer_mode: z.boolean(),
  /** Alerts and sensor tasks of test systems send notifications too (developer setting, off by default). */
  notify_test_systems: z.boolean(),
  /** ISO 4217 code for money display; null until the web fills it from the browser locale. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  /** Global status-light quiet hours sent to nodes (M5b). */
  status_light_quiet: StatusLightQuietSchema,
  /** Global status-light colour map sent as #rrggbb hex strings to nodes (M5b). */
  status_light_colors: StatusLightColorsSchema,
  /** Default TDS factor (EC mS/cm -> ppm) sent to unit nodes (M5b). */
  tds_factor: z.number().min(TDS_FACTOR_MIN).max(TDS_FACTOR_MAX),
  /** Which optional parts of the app show. New installs start with all off (the data migration writes the row). */
  extras: ExtrasSchema,
  /** Display only: lux, DLI or both. */
  light_display: z.enum(LIGHT_DISPLAYS),
  /** Suggest a plant's dry level from how dry the pot read when it was watered. */
  suggest_dry_levels: z.boolean(),
  /** The most all cameras' timelapses take together, in MB of 1024 x 1024 bytes. */
  camera_storage_mb: z.number().int().min(CAMERA_STORAGE_LIMITS.min).max(CAMERA_STORAGE_LIMITS.max),
  /** What happens at that limit. */
  camera_storage_full: z.enum(CAMERA_STORAGE_ACTIONS),
  /** Away mode: care reminders pause through `until`, both days in the app's time zone. Set on /api/away only. */
  away: z.object({ from: z.iso.date(), until: z.iso.date() }).nullable(),
});
export type Settings = z.infer<typeof SettingsSchema>;
/**
 * A change: like the settings, but a new currency has to be one the app offers (CURRENCIES). Reading stays
 * lenient so a code saved before the list existed keeps working.
 */
export const SettingsPatchSchema = SettingsSchema.omit({ away: true })
  .partial()
  .extend({
    /** A partial change: one switch is one PATCH, the others keep their value. */
    extras: ExtrasSchema.partial().optional(),
    currency: SettingsSchema.shape.currency
      .refine((c) => c === null || isCurrency(c), "Pick a currency from the list")
      .optional(),
  });

export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

export const SETTINGS_DEFAULTS: Omit<Settings, "timezone"> = {
  digest_time: "08:00",
  quiet_hours: { from: "22:00", to: "07:00" },
  escalate_after_days: 3,
  release_check: false,
  backup_time: "03:30",
  backup_keep: 14,
  developer_mode: false,
  notify_test_systems: false,
  currency: null,
  status_light_quiet: { enabled: true, from: "22:00", to: "07:00" },
  status_light_colors: {
    ok: "#000000",
    attention: "#3b82f6",
    warn: "#f59e0b",
    critical: "#ef4444",
  },
  tds_factor: TDS_FACTOR_DEFAULT,
  // A missing row shows everything: never hide data by accident. The data migration writes the real values.
  extras: { costs: true, supplies: true, nodes: true, assistants: true },
  light_display: "lux",
  suggest_dry_levels: true,
  camera_storage_mb: CAMERA_STORAGE_DEFAULT_MB,
  camera_storage_full: "stop",
  away: null,
};
