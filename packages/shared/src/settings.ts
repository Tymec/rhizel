import { z } from "zod";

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
});
export type Settings = z.infer<typeof SettingsSchema>;
export const SettingsPatchSchema = SettingsSchema.partial();
