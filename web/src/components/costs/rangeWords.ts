import type { RangePreset } from "@rhizel/shared";

const noonUtc = (day: string) => new Date(`${day}T12:00:00Z`);
const fmt = (day: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(noonUtc(day));
export const shortDay = (day: string) => fmt(day, { day: "numeric", month: "short" });
/** "1 Jan 2026" */
export const longDay = (day: string) => fmt(day, { day: "numeric", month: "short", year: "numeric" });
/** "November", "1–26 Nov", "Sep – Nov" style detail for the range pill; empty for All time. */
export function detailOf(preset: RangePreset, from: string | null, to: string): string {
  if (!from) return "";
  if (preset === "this_month") return fmt(from, { month: "long" });
  if (preset === "last_month") return fmt(from, { month: "long" });
  if (preset === "this_year") return fmt(from, { year: "numeric" });
  if (preset === "last_3_months") return `${fmt(from, { month: "short" })} – ${fmt(to, { month: "short" })}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${fmt(from, { day: "numeric" })}–${shortDay(to)}`;
  return `${shortDay(from)} – ${shortDay(to)}`;
}
