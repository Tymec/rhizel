import { z } from "zod";
import { isCurrency } from "./currencies.js";
import { HHMM, QuietHoursSchema } from "./notify.js";

/** True for any IANA zone this runtime knows (UTC included). */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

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
});
export type Settings = z.infer<typeof SettingsSchema>;
/**
 * A change: like the settings, but a new currency has to be one the app offers (CURRENCIES). Reading stays
 * lenient so a code saved before the list existed keeps working.
 */
export const SettingsPatchSchema = SettingsSchema.partial().extend({
  currency: SettingsSchema.shape.currency
    .refine((c) => c === null || isCurrency(c), "Pick a currency from the list")
    .optional(),
});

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
};
